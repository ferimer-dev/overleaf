import Path from 'node:path'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { fetchNothing, fetchStream } from '@overleaf/fetch-utils'
import UpdateMerger from '../../../../app/src/Features/ThirdPartyDataStore/UpdateMerger.mjs'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import SafePath from '../../../../app/src/Features/Project/SafePath.mjs'
import GitBridgeSnapshotManager from './GitBridgeSnapshotManager.mjs'

const SOURCE = 'git-bridge'
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000

/**
 * The push request contains urls pointing at the git-bridge (changed files
 * and postback). Only allow urls on the configured git-bridge origin, so that
 * this endpoint can't be abused to make web fetch arbitrary urls.
 */
function isGitBridgeUrl(url) {
  const gitBridgeUrl = Settings.apis?.gitBridge?.url
  if (!gitBridgeUrl) return false
  try {
    return new URL(url).origin === new URL(gitBridgeUrl).origin
  } catch {
    return false
  }
}

function _normalize(pathname) {
  return pathname.replace(/^\/+/, '')
}

function _validateFiles(files) {
  const errors = []
  for (const { name } of files) {
    const pathname = '/' + name
    const components = name.split('/')
    if (
      !name ||
      !SafePath.isCleanPath(pathname) ||
      components.some(c => c === '' || c === '.' || c === '..' || c === '.git')
    ) {
      errors.push({ file: name, state: 'error' })
    }
  }
  return errors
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
 * Removes folders that only contained files deleted by this push: git doesn't
 * know about empty folders, so deleting every file of a folder in git means
 * deleting the folder.
 */
async function _deleteEmptiedFolders(userId, projectId, deletedPaths) {
  const candidates = new Set()
  for (const pathname of deletedPaths) {
    for (const dir of _ancestors(pathname)) candidates.add(dir)
  }
  if (candidates.size === 0) return

  const { docs, files } =
    await ProjectEntityHandler.promises.getAllEntities(projectId)
  const remaining = [...docs, ...files].map(e => _normalize(e.path))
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

async function _applyPush(userId, projectId, files) {
  const errors = _validateFiles(files)
  if (errors.length > 0) {
    return { code: 'invalidFiles', errors }
  }
  if (files.length > Settings.maxEntitiesPerProject) {
    return {
      code: 'invalidProject',
      errors: [
        `This project would contain ${files.length} files, the limit is ${Settings.maxEntitiesPerProject}.`,
      ],
    }
  }

  const { docs, files: fileRefs } =
    await ProjectEntityHandler.promises.getAllEntities(projectId)
  const existing = [...docs, ...fileRefs].map(e => _normalize(e.path))
  const incoming = new Set(files.map(f => f.name))

  // Deletions first, so that a file can be replaced by a folder with the
  // same name (and vice versa).
  const deletedPaths = existing.filter(p => !incoming.has(p))
  for (const pathname of deletedPaths) {
    await UpdateMerger.promises.deleteUpdate(
      userId,
      projectId,
      '/' + pathname,
      SOURCE
    )
  }
  await _deleteEmptiedFolders(userId, projectId, deletedPaths)

  for (const { name, url } of files) {
    if (!url) continue // unchanged file
    const stream = await fetchStream(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    })
    await UpdateMerger.promises.mergeUpdate(
      userId,
      projectId,
      '/' + name,
      stream,
      SOURCE
    )
  }

  await GitBridgeSnapshotManager.flushProject(projectId)
  const { latestVerId } =
    await GitBridgeSnapshotManager.getLatestVersion(projectId)
  return { code: 'upToDate', latestVerId }
}

async function _postback(postbackUrl, body) {
  await fetchNothing(postbackUrl, {
    method: 'POST',
    json: body,
    signal: AbortSignal.timeout(60_000),
  })
}

/**
 * Applies a push asynchronously and reports the outcome to the git-bridge
 * through the postback url.
 */
function applyPushInBackground(userId, projectId, files, postbackUrl) {
  const run = async () => {
    let result
    try {
      result = await _applyPush(userId, projectId, files)
    } catch (err) {
      logger.error({ err, projectId, userId }, 'git-bridge: push failed')
      result = { code: 'error', message: 'Unexpected Error' }
    }
    try {
      await _postback(postbackUrl, result)
    } catch (err) {
      logger.error(
        { err, projectId, code: result.code },
        'git-bridge: postback failed'
      )
    }
  }
  run()
}

export default {
  isGitBridgeUrl,
  applyPushInBackground,
  // exported for tests
  _applyPush,
  _validateFiles,
}
