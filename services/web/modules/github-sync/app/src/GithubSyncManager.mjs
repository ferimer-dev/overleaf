import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import Path from 'node:path'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { promiseMapWithLimit } from '@overleaf/promise-utils'
import { Snapshot } from 'overleaf-editor-core'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import HistoryManager from '../../../../app/src/Features/History/HistoryManager.mjs'
import UpdateMerger from '../../../../app/src/Features/ThirdPartyDataStore/UpdateMerger.mjs'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import ProjectCreationHandler from '../../../../app/src/Features/Project/ProjectCreationHandler.mjs'
import ProjectDetailsHandler from '../../../../app/src/Features/Project/ProjectDetailsHandler.mjs'
import ProjectRootDocManager from '../../../../app/src/Features/Project/ProjectRootDocManager.mjs'
import ProjectDeleter from '../../../../app/src/Features/Project/ProjectDeleter.mjs'
import SafePath from '../../../../app/src/Features/Project/SafePath.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'
import LockManager from '../../../../app/src/infrastructure/LockManager.mjs'
import GithubApi from './GithubApiClient.mjs'
import GithubSyncStore from './GithubSyncStore.mjs'
import { GithubSyncError } from './GithubSyncErrors.mjs'

// Synchronisation between an Overleaf project and a branch of a GitHub
// repository.
//
// The project state stores the commit the project was last synced with (the
// "base"). Files are compared by their git blob sha: history-v1 hashes files
// exactly like git does, so binary files never need to be downloaded to know
// whether they changed.
//
// - pull: files changed in GitHub since the base and not changed in Overleaf
//   are applied to the project. When a file changed on both sides the
//   Overleaf version is kept (and reported as a conflict); it will overwrite
//   the GitHub version on the next push, which stays in the git history.
// - push: pulls first, then commits the current project contents on top of
//   the branch head and moves the branch.
//
// Entries that can't be represented in Overleaf (submodules, symlinks, files
// larger than the upload limit or with invalid names) are never imported and
// are carried over unchanged on push.

const SOURCE = 'github'
const LOCK_NAMESPACE = 'github-sync'
const syncLockManager = LockManager.withTimeout(30 * 60)

function _limits() {
  return {
    maxFiles: Settings.maxEntitiesPerProject || 2000,
    maxFileSize: Settings.maxUploadSize || 50 * 1024 * 1024,
  }
}

function gitBlobSha(buffer) {
  return crypto
    .createHash('sha1')
    .update(`blob ${buffer.length}\0`)
    .update(buffer)
    .digest('hex')
}

function _isValidPath(pathname) {
  const components = pathname.split('/')
  return (
    SafePath.isCleanPath('/' + pathname) &&
    !components.some(c => c === '' || c === '.' || c === '..' || c === '.git')
  )
}

function _isSyncableEntry(entry) {
  return (
    entry.type === 'blob' &&
    (entry.mode === '100644' || entry.mode === '100755') &&
    (entry.size == null || entry.size <= _limits().maxFileSize) &&
    _isValidPath(entry.path)
  )
}

async function _withProjectLock(projectId, fn) {
  try {
    return await syncLockManager.promises.runWithLock(
      LOCK_NAMESPACE,
      projectId.toString(),
      fn
    )
  } catch (err) {
    if (err.message === 'Timeout') {
      throw new GithubSyncError('sync_in_progress', 'sync already running', {
        projectId,
      })
    }
    throw err
  }
}

async function getAccessTokenOrFail(userId) {
  const token = await GithubSyncStore.getAccessToken(userId)
  if (!token) {
    throw new GithubSyncError('not_linked', 'GitHub account not linked', {
      userId,
    })
  }
  return token
}

// Overleaf side ---------------------------------------------------------------

/**
 * Current contents of the project, keyed by path (without leading slash).
 * Text files carry their contents, binary files only their hash.
 */
async function getProjectFiles(projectId) {
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  await HistoryManager.promises.flushProject(projectId)
  const raw = await HistoryManager.promises.getCurrentContent(projectId)
  const snapshot = Snapshot.fromRaw(raw)
  const files = new Map()
  for (const pathname of snapshot.getFilePathnames()) {
    const file = snapshot.getFile(pathname)
    const content = file.getContent({ filterTrackedDeletes: true })
    if (content != null) {
      const buffer = Buffer.from(content, 'utf8')
      files.set(pathname, { sha: gitBlobSha(buffer), buffer })
      continue
    }
    const hash = file.getHash()
    if (!hash) {
      logger.warn(
        { projectId, pathname },
        'github-sync: file without content nor hash, skipping'
      )
      continue
    }
    files.set(pathname, { sha: hash, hash })
  }
  return files
}

async function _readProjectFile(projectId, file) {
  if (file.buffer) return file.buffer
  const { stream } = await HistoryManager.promises.requestBlobWithProjectId(
    projectId,
    file.hash
  )
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return Buffer.concat(chunks)
}

function _ancestors(pathname) {
  const result = []
  let dir = Path.posix.dirname(pathname)
  while (dir && dir !== '.' && dir !== '/') {
    result.push(dir)
    dir = Path.posix.dirname(dir)
  }
  return result
}

/**
 * git doesn't know about folders: remove folders left empty by files deleted
 * in GitHub.
 */
async function _deleteEmptiedFolders(userId, projectId, deletedPaths) {
  const candidates = new Set()
  for (const pathname of deletedPaths) {
    for (const dir of _ancestors(pathname)) candidates.add(dir)
  }
  if (candidates.size === 0) return
  const { docs, files } =
    await ProjectEntityHandler.promises.getAllEntities(projectId)
  const remaining = [...docs, ...files].map(e => e.path.replace(/^\/+/, ''))
  const sorted = [...candidates].sort(
    (a, b) => a.split('/').length - b.split('/').length
  )
  const deleted = []
  for (const dir of sorted) {
    if (deleted.some(d => dir.startsWith(d + '/'))) continue
    if (remaining.some(p => p.startsWith(dir + '/'))) continue
    await UpdateMerger.promises.deleteUpdate(
      userId,
      projectId,
      '/' + dir,
      SOURCE
    )
    deleted.push(dir)
  }
}

async function _writeRemoteFile(token, repoRef, userId, projectId, entry) {
  const buffer = await GithubApi.getBlobContent(
    token,
    repoRef.owner,
    repoRef.repo,
    entry.sha
  )
  await UpdateMerger.promises.mergeUpdate(
    userId,
    projectId,
    '/' + entry.path,
    Readable.from([buffer]),
    SOURCE
  )
}

// GitHub side -----------------------------------------------------------------

async function _getTree(token, repoRef, commitSha) {
  const commit = await GithubApi.getCommit(
    token,
    repoRef.owner,
    repoRef.repo,
    commitSha
  )
  const entries = await GithubApi.getTreeRecursive(
    token,
    repoRef.owner,
    repoRef.repo,
    commit.tree.sha
  )
  const syncable = new Map()
  const other = []
  for (const entry of entries) {
    if (entry.type === 'tree') continue
    if (_isSyncableEntry(entry)) {
      syncable.set(entry.path, entry)
    } else {
      other.push(entry)
    }
  }
  return { commit, syncable, other }
}

async function _getBaseTree(token, state) {
  try {
    return await _getTree(token, state, state.lastSyncedCommitSha)
  } catch (err) {
    if (err.code === 'not_found') {
      throw new GithubSyncError(
        'base_commit_missing',
        'last synced commit not found',
        { projectId: state.projectId, sha: state.lastSyncedCommitSha }
      )
    }
    throw err
  }
}

async function _getBranchHead(token, state) {
  try {
    return await GithubApi.getBranchHead(
      token,
      state.owner,
      state.repo,
      state.branch
    )
  } catch (err) {
    if (err.code === 'not_found') {
      // either the repository or the branch is gone (or no longer
      // accessible with these credentials)
      throw new GithubSyncError('not_found', 'repository or branch not found', {
        owner: state.owner,
        repo: state.repo,
        branch: state.branch,
      })
    }
    throw err
  }
}

function _differs(localFiles, remoteSyncable) {
  if (localFiles.size !== remoteSyncable.size) return true
  for (const [pathname, file] of localFiles) {
    if (remoteSyncable.get(pathname)?.sha !== file.sha) return true
  }
  return false
}

async function _commitAuthor(userId) {
  const user = await UserGetter.promises.getUser(userId, {
    email: 1,
    first_name: 1,
    last_name: 1,
  })
  if (!user) return undefined
  const name =
    [user.first_name, user.last_name].filter(Boolean).join(' ').trim() ||
    user.email
  return { name, email: user.email, date: new Date().toISOString() }
}

// Sync operations ---------------------------------------------------------------

/**
 * Applies the changes made in GitHub since the last sync to the project.
 * Must run with the project lock held.
 */
async function _pull(token, state, userId, projectId) {
  const headSha = await _getBranchHead(token, state)
  if (headSha === state.lastSyncedCommitSha) {
    return { headSha, applied: [], deleted: [], conflicts: [] }
  }
  const base = await _getBaseTree(token, state)
  const head = await _getTree(token, state, headSha)
  const local = await getProjectFiles(projectId)

  const paths = new Set([...base.syncable.keys(), ...head.syncable.keys()])
  const toWrite = []
  const toDelete = []
  const conflicts = []
  for (const pathname of paths) {
    const baseSha = base.syncable.get(pathname)?.sha
    const headEntry = head.syncable.get(pathname)
    const remoteSha = headEntry?.sha
    if (baseSha === remoteSha) continue // unchanged in GitHub
    const localSha = local.get(pathname)?.sha
    if (localSha === remoteSha) continue // same change on both sides
    const changedInOverleaf = localSha !== baseSha
    if (!changedInOverleaf) {
      if (headEntry) toWrite.push(headEntry)
      else toDelete.push(pathname)
    } else if (!localSha && headEntry) {
      // deleted in Overleaf but modified in GitHub: keep the modified file
      toWrite.push(headEntry)
    } else {
      conflicts.push(pathname)
    }
  }

  const newFiles = toWrite.filter(e => !local.has(e.path)).length
  if (local.size + newFiles - toDelete.length > _limits().maxFiles) {
    throw new GithubSyncError('too_many_files', 'too many files', {
      projectId,
    })
  }

  // Deletions first, so that a file can be replaced by a folder with the
  // same name (and vice versa).
  for (const pathname of toDelete) {
    await UpdateMerger.promises.deleteUpdate(
      userId,
      projectId,
      '/' + pathname,
      SOURCE
    )
  }
  await _deleteEmptiedFolders(userId, projectId, toDelete)
  for (const entry of toWrite) {
    await _writeRemoteFile(token, state, userId, projectId, entry)
  }

  if (conflicts.length > 0) {
    logger.info(
      { projectId, conflicts },
      'github-sync: files changed on both sides, keeping Overleaf version'
    )
  }
  return {
    headSha,
    applied: toWrite.map(e => e.path),
    deleted: toDelete,
    conflicts,
  }
}

/**
 * Commits the project contents on top of `parentSha` and moves the branch.
 * Must run with the project lock held.
 */
async function _push(token, repoRef, userId, projectId, parentSha, message) {
  const parent = await _getTree(token, repoRef, parentSha)
  const local = await getProjectFiles(projectId)
  if (!_differs(local, parent.syncable)) {
    return { commitSha: parentSha, pushed: false, changedFiles: 0 }
  }
  if (local.size > _limits().maxFiles) {
    throw new GithubSyncError('too_many_files', 'too many files', {
      projectId,
    })
  }

  const knownShas = new Set(
    [...parent.syncable.values(), ...parent.other].map(e => e.sha)
  )
  const changedFiles =
    [...local].filter(([p, f]) => parent.syncable.get(p)?.sha !== f.sha)
      .length + [...parent.syncable.keys()].filter(p => !local.has(p)).length

  const entries = await promiseMapWithLimit(4, [...local], async ([p, f]) => {
    let sha = f.sha
    if (!knownShas.has(sha)) {
      const buffer = await _readProjectFile(projectId, f)
      sha = await GithubApi.createBlob(
        token,
        repoRef.owner,
        repoRef.repo,
        buffer
      )
    }
    return {
      path: p,
      mode: parent.syncable.get(p)?.mode || '100644',
      type: 'blob',
      sha,
    }
  })
  for (const entry of parent.other) {
    if (local.has(entry.path)) continue
    entries.push({
      path: entry.path,
      mode: entry.mode,
      type: entry.type,
      sha: entry.sha,
    })
  }

  const treeSha = await GithubApi.createTree(
    token,
    repoRef.owner,
    repoRef.repo,
    entries
  )
  const commitSha = await GithubApi.createCommit(
    token,
    repoRef.owner,
    repoRef.repo,
    {
      message,
      tree: treeSha,
      parents: [parentSha],
      author: await _commitAuthor(userId),
    }
  )
  await GithubApi.updateBranchHead(
    token,
    repoRef.owner,
    repoRef.repo,
    repoRef.branch,
    commitSha
  )
  return { commitSha, pushed: true, changedFiles }
}

async function _getLinkedState(projectId) {
  const state = await GithubSyncStore.getProjectState(projectId)
  if (!state) {
    throw new GithubSyncError('project_not_linked', 'project not linked', {
      projectId,
    })
  }
  return state
}

async function pullProject(userId, projectId) {
  const token = await getAccessTokenOrFail(userId)
  return await _withProjectLock(projectId, async () => {
    const state = await _getLinkedState(projectId)
    const result = await _pull(token, state, userId, projectId)
    if (result.headSha !== state.lastSyncedCommitSha) {
      await GithubSyncStore.updateLastSynced(projectId, result.headSha, userId)
    }
    return { ...result, pushed: false }
  })
}

/**
 * Merges the GitHub changes into the project and pushes the project to
 * GitHub.
 */
async function syncProject(userId, projectId, message) {
  const token = await getAccessTokenOrFail(userId)
  return await _withProjectLock(projectId, async () => {
    const state = await _getLinkedState(projectId)
    const pulled = await _pull(token, state, userId, projectId)
    const pushed = await _push(
      token,
      state,
      userId,
      projectId,
      pulled.headSha,
      message || `Update from ${Settings.appName || 'Overleaf'}`
    )
    await GithubSyncStore.updateLastSynced(projectId, pushed.commitSha, userId)
    return { ...pulled, ...pushed }
  })
}

// Linking ---------------------------------------------------------------------

async function _waitForBranchHead(token, owner, repo, branch) {
  // a freshly created repository may take a moment to get its first commit
  for (let attempt = 0; ; attempt++) {
    try {
      return await GithubApi.getBranchHead(token, owner, repo, branch)
    } catch (err) {
      if (
        attempt >= 9 ||
        (err.code !== 'not_found' && err.code !== 'empty_repository')
      ) {
        throw err
      }
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }
}

/**
 * Creates a new repository in GitHub and pushes the project to it.
 */
async function exportProject(
  userId,
  projectId,
  { org, name, description, isPrivate }
) {
  const token = await getAccessTokenOrFail(userId)
  return await _withProjectLock(projectId, async () => {
    if (await GithubSyncStore.getProjectState(projectId)) {
      throw new GithubSyncError(
        'project_already_linked',
        'project already linked',
        { projectId }
      )
    }
    const repo = await GithubApi.createRepository(token, {
      org,
      name,
      description,
      isPrivate,
    })
    const repoRef = {
      owner: repo.owner.login,
      repo: repo.name,
      branch: repo.default_branch || 'main',
    }
    const initialSha = await _waitForBranchHead(
      token,
      repoRef.owner,
      repoRef.repo,
      repoRef.branch
    )
    await GithubSyncStore.createProjectState(projectId, {
      ...repoRef,
      htmlUrl: repo.html_url,
      commitSha: initialSha,
      userId,
    })
    const pushed = await _push(
      token,
      repoRef,
      userId,
      projectId,
      initialSha,
      `Initial commit from ${Settings.appName || 'Overleaf'}`
    )
    await GithubSyncStore.updateLastSynced(projectId, pushed.commitSha, userId)
    return { ...repoRef, htmlUrl: repo.html_url, ...pushed }
  })
}

/**
 * Creates a new project from the default branch of a GitHub repository and
 * links them.
 */
async function importRepository(userId, { owner, repo, projectName }) {
  const token = await getAccessTokenOrFail(userId)
  const repoInfo = await GithubApi.getRepository(token, owner, repo)
  const repoRef = {
    owner: repoInfo.owner.login,
    repo: repoInfo.name,
    branch: repoInfo.default_branch,
  }
  let headSha
  try {
    headSha = await GithubApi.getBranchHead(
      token,
      repoRef.owner,
      repoRef.repo,
      repoRef.branch
    )
  } catch (err) {
    if (err.code === 'not_found' || err.code === 'empty_repository') {
      throw new GithubSyncError('empty_repository', 'empty repository', {
        owner,
        repo,
      })
    }
    throw err
  }
  const tree = await _getTree(token, repoRef, headSha)
  if (tree.syncable.size > _limits().maxFiles) {
    throw new GithubSyncError('too_many_files', 'too many files', {
      owner,
      repo,
    })
  }

  const name = await ProjectDetailsHandler.promises.generateUniqueName(
    userId,
    ProjectDetailsHandler.fixProjectName(projectName || repoInfo.name)
  )
  const project = await ProjectCreationHandler.promises.createBlankProject(
    userId,
    name
  )
  const projectId = project._id.toString()
  try {
    // sorted so that folders are created in a predictable order
    const entries = [...tree.syncable.values()].sort((a, b) =>
      a.path.localeCompare(b.path)
    )
    for (const entry of entries) {
      await _writeRemoteFile(token, repoRef, userId, projectId, entry)
    }
    await ProjectRootDocManager.promises.setRootDocAutomatically(projectId)
    await GithubSyncStore.createProjectState(projectId, {
      ...repoRef,
      htmlUrl: repoInfo.html_url,
      commitSha: headSha,
      userId,
    })
  } catch (err) {
    logger.warn(
      { err, projectId, owner, repo },
      'github-sync: import failed, deleting project'
    )
    try {
      await ProjectDeleter.promises.deleteProject(projectId, {
        deleterUser: { _id: userId },
        ipAddress: null,
      })
    } catch (deleteErr) {
      logger.error(
        { err: deleteErr, projectId },
        'github-sync: failed to delete project after failed import'
      )
    }
    throw err
  }
  return {
    projectId,
    skipped: tree.other.map(e => e.path),
  }
}

async function unlinkProject(projectId) {
  return await GithubSyncStore.deleteProjectState(projectId)
}

// Status ----------------------------------------------------------------------

function _formatCommit(commit) {
  return {
    sha: commit.sha,
    message: commit.commit?.message || '',
    author: commit.commit?.author?.name || commit.author?.login || null,
    date: commit.commit?.author?.date || null,
    htmlUrl: commit.html_url,
  }
}

async function getProjectStatus(userId, projectId) {
  const state = await GithubSyncStore.getProjectState(projectId)
  if (!state) {
    return { linked: false }
  }
  const status = {
    linked: true,
    repo: {
      owner: state.owner,
      name: state.repo,
      fullName: `${state.owner}/${state.repo}`,
      branch: state.branch,
      htmlUrl:
        state.htmlUrl || `${GithubApi.webUrl()}/${state.owner}/${state.repo}`,
    },
    lastSyncedAt: state.lastSyncedAt,
    lastSyncedCommitSha: state.lastSyncedCommitSha,
  }
  const token = await GithubSyncStore.getAccessToken(userId)
  if (!token) {
    return { ...status, userLinked: false }
  }
  status.userLinked = true
  try {
    const headSha = await _getBranchHead(token, state)
    status.remoteCommits = []
    if (headSha !== state.lastSyncedCommitSha) {
      const compare = await GithubApi.compareCommits(
        token,
        state.owner,
        state.repo,
        state.lastSyncedCommitSha,
        headSha
      )
      status.diverged = compare.status === 'diverged'
      status.remoteCommits = (compare.commits || [])
        .slice(-20)
        .reverse()
        .map(_formatCommit)
    }
    const base = await _getBaseTree(token, state)
    const local = await getProjectFiles(projectId)
    status.hasLocalChanges = _differs(local, base.syncable)
  } catch (err) {
    if (!(err instanceof GithubSyncError)) throw err
    logger.info(
      { err, projectId },
      'github-sync: failed to get repository status'
    )
    status.error = err.code
  }
  return status
}

export default {
  gitBlobSha,
  getProjectFiles,
  pullProject,
  syncProject,
  exportProject,
  importRepository,
  unlinkProject,
  getProjectStatus,
  getAccessTokenOrFail,
  // exported for tests
  _isSyncableEntry,
  _differs,
}
