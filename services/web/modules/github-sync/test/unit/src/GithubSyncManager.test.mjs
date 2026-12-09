import crypto from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const MODULE_PATH = '../../../app/src/GithubSyncManager.mjs'

function gitSha(buffer) {
  return crypto
    .createHash('sha1')
    .update(`blob ${buffer.length}\0`)
    .update(buffer)
    .digest('hex')
}

/**
 * In-memory GitHub: blobs, trees, commits and branches.
 */
class FakeGithub {
  constructor() {
    this.blobs = new Map()
    this.trees = new Map()
    this.commits = new Map()
    this.branches = new Map()
    this.counter = 0
  }

  _id(prefix) {
    return `${prefix}${++this.counter}`.padEnd(40, '0')
  }

  putBlob(content) {
    const buffer = Buffer.from(content)
    const sha = gitSha(buffer)
    this.blobs.set(sha, buffer)
    return sha
  }

  /**
   * files: { path: string | {mode, type, sha} }
   */
  commitFiles(branch, files, parents) {
    const entries = Object.entries(files).map(([path, value]) =>
      typeof value === 'string'
        ? {
            path,
            mode: '100644',
            type: 'blob',
            sha: this.putBlob(value),
          }
        : { path, ...value }
    )
    const treeSha = this._id('t')
    this.trees.set(treeSha, entries)
    const commitSha = this._id('c')
    const parentShas =
      parents ?? (this.branches.has(branch) ? [this.branches.get(branch)] : [])
    this.commits.set(commitSha, { tree: treeSha, parents: parentShas })
    this.branches.set(branch, commitSha)
    return commitSha
  }

  filesAt(branch) {
    const commit = this.commits.get(this.branches.get(branch))
    const result = {}
    for (const entry of this.trees.get(commit.tree)) {
      result[entry.path] =
        entry.type === 'blob' && entry.mode !== '120000'
          ? this.blobs.get(entry.sha).toString()
          : entry
    }
    return result
  }

  api() {
    const notFound = () =>
      Object.assign(new Error('not found'), { code: 'not_found' })
    return {
      webUrl: () => 'https://github.com',
      getBranchHead: async (token, owner, repo, branch) => {
        if (!this.branches.has(branch)) throw notFound()
        return this.branches.get(branch)
      },
      getCommit: async (token, owner, repo, sha) => {
        const commit = this.commits.get(sha)
        if (!commit) throw notFound()
        return { sha, tree: { sha: commit.tree }, parents: commit.parents }
      },
      getTreeRecursive: async (token, owner, repo, treeSha) => {
        const folders = new Set()
        const entries = this.trees.get(treeSha).map(e => {
          const parts = e.path.split('/')
          for (let i = 1; i < parts.length; i++) {
            folders.add(parts.slice(0, i).join('/'))
          }
          return {
            ...e,
            size: e.type === 'blob' ? this.blobs.get(e.sha)?.length : undefined,
          }
        })
        return [
          ...[...folders].map(path => ({
            path,
            mode: '040000',
            type: 'tree',
            sha: 'x',
          })),
          ...entries,
        ]
      },
      getBlobContent: async (token, owner, repo, sha) => this.blobs.get(sha),
      createBlob: async (token, owner, repo, buffer) => {
        const sha = gitSha(buffer)
        this.blobs.set(sha, Buffer.from(buffer))
        return sha
      },
      createTree: async (token, owner, repo, entries) => {
        for (const e of entries) {
          if (e.type === 'blob' && !this.blobs.has(e.sha)) {
            throw new Error(`unknown blob ${e.sha} for ${e.path}`)
          }
        }
        const sha = this._id('t')
        this.trees.set(sha, entries)
        return sha
      },
      createCommit: async (token, owner, repo, { tree, parents, message }) => {
        const sha = this._id('c')
        this.commits.set(sha, { tree, parents, message })
        return sha
      },
      updateBranchHead: async (token, owner, repo, branch, sha) => {
        const current = this.branches.get(branch)
        if (!this.commits.get(sha).parents.includes(current)) {
          throw Object.assign(new Error('non fast forward'), {
            code: 'remote_changed',
          })
        }
        this.branches.set(branch, sha)
      },
      compareCommits: async () => ({ status: 'ahead', commits: [] }),
      getRepository: async (token, owner, repo) => ({
        owner: { login: owner },
        name: repo,
        default_branch: 'main',
        html_url: `https://github.com/${owner}/${repo}`,
      }),
      createRepository: async (token, { name }) => {
        this.commitFiles('main', { 'README.md': `# ${name}\n` })
        return {
          owner: { login: 'octocat' },
          name,
          default_branch: 'main',
          html_url: `https://github.com/octocat/${name}`,
        }
      },
    }
  }
}

/**
 * In-memory Overleaf project: path -> { text } | { binary }
 */
class FakeProject {
  constructor(files = {}) {
    this.files = new Map()
    this.folders = new Set()
    for (const [path, content] of Object.entries(files)) this.set(path, content)
  }

  set(path, content) {
    const binary = path.endsWith('.png')
    this.files.set(
      path,
      binary ? { binary: Buffer.from(content) } : { text: content }
    )
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      this.folders.add(parts.slice(0, i).join('/'))
    }
  }

  delete(path) {
    if (this.files.delete(path)) return
    if (this.folders.delete(path)) {
      for (const p of [...this.files.keys()]) {
        if (p.startsWith(path + '/')) this.files.delete(p)
      }
    }
  }

  contents() {
    const result = {}
    for (const [path, file] of this.files) {
      result[path] = file.text ?? file.binary.toString()
    }
    return result
  }

  snapshot() {
    return {
      getFilePathnames: () => [...this.files.keys()],
      getFile: path => {
        const file = this.files.get(path)
        return {
          getContent: () => file.text ?? null,
          getHash: () => (file.binary ? gitSha(file.binary) : null),
        }
      },
    }
  }
}

describe('GithubSyncManager', function () {
  let github, project, states, manager, userId, projectId

  beforeEach(async function () {
    vi.resetModules()
    github = new FakeGithub()
    project = new FakeProject()
    states = new Map()
    userId = '507f1f77bcf86cd799439011'
    projectId = '507f1f77bcf86cd799439022'

    vi.doMock('@overleaf/settings', () => ({
      default: {
        appName: 'Overleaf',
        maxEntitiesPerProject: 100,
        maxUploadSize: 1024 * 1024,
      },
    }))
    vi.doMock('overleaf-editor-core', () => ({
      Snapshot: { fromRaw: () => project.snapshot() },
    }))
    vi.doMock(
      '../../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs',
      () => ({ default: { promises: { flushProjectToMongo: async () => {} } } })
    )
    vi.doMock(
      '../../../../../app/src/Features/History/HistoryManager.mjs',
      () => ({
        default: {
          promises: {
            flushProject: async () => {},
            getCurrentContent: async () => ({}),
            requestBlobWithProjectId: async (id, hash) => {
              for (const file of project.files.values()) {
                if (file.binary && gitSha(file.binary) === hash) {
                  return { stream: [file.binary] }
                }
              }
              throw new Error('blob not found')
            },
          },
        },
      })
    )
    vi.doMock(
      '../../../../../app/src/Features/ThirdPartyDataStore/UpdateMerger.mjs',
      () => ({
        default: {
          promises: {
            mergeUpdate: async (uid, pid, path, stream) => {
              const chunks = []
              for await (const chunk of stream) chunks.push(chunk)
              project.set(path.slice(1), Buffer.concat(chunks).toString())
            },
            deleteUpdate: async (uid, pid, path) => {
              project.delete(path.slice(1))
            },
          },
        },
      })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectEntityHandler.mjs',
      () => ({
        default: {
          promises: {
            getAllEntities: async () => ({
              docs: [...project.files.keys()].map(p => ({ path: '/' + p })),
              files: [],
            }),
          },
        },
      })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectCreationHandler.mjs',
      () => ({
        default: {
          promises: {
            createBlankProject: async () => ({ _id: projectId }),
          },
        },
      })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectDetailsHandler.mjs',
      () => ({
        default: {
          fixProjectName: name => name,
          promises: { generateUniqueName: async (uid, name) => name },
        },
      })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectRootDocManager.mjs',
      () => ({
        default: { promises: { setRootDocAutomatically: async () => {} } },
      })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectDeleter.mjs',
      () => ({
        default: { promises: { deleteProject: vi.fn(async () => {}) } },
      })
    )
    vi.doMock('../../../../../app/src/Features/Project/SafePath.mjs', () => ({
      default: { isCleanPath: () => true },
    }))
    vi.doMock('../../../../../app/src/Features/User/UserGetter.mjs', () => ({
      default: {
        promises: {
          getUser: async () => ({
            email: 'ada@example.com',
            first_name: 'Ada',
            last_name: 'Lovelace',
          }),
        },
      },
    }))
    vi.doMock('../../../../../app/src/infrastructure/LockManager.mjs', () => ({
      default: {
        withTimeout: () => ({
          promises: { runWithLock: async (ns, id, fn) => await fn() },
        }),
      },
    }))
    vi.doMock('../../../app/src/GithubApiClient.mjs', () => ({
      default: github.api(),
    }))
    vi.doMock('../../../app/src/GithubSyncStore.mjs', () => ({
      default: {
        getAccessToken: async () => 'token',
        getProjectState: async pid => states.get(pid.toString()) || null,
        createProjectState: async (pid, { commitSha, ...rest }) => {
          states.set(pid.toString(), {
            projectId: pid,
            ...rest,
            lastSyncedCommitSha: commitSha,
          })
        },
        updateLastSynced: async (pid, sha) => {
          states.get(pid.toString()).lastSyncedCommitSha = sha
        },
        deleteProjectState: async pid => states.delete(pid.toString()),
      },
    }))

    manager = (await import(MODULE_PATH)).default
  })

  function linkToRepo(files) {
    const sha = github.commitFiles('main', files)
    states.set(projectId, {
      projectId,
      owner: 'octocat',
      repo: 'paper',
      branch: 'main',
      lastSyncedCommitSha: sha,
    })
    return sha
  }

  it('computes git blob hashes', function () {
    expect(manager.gitBlobSha(Buffer.from('hello\n'))).toBe(
      'ce013625030ba8dba906f756967f9e9ca394464a'
    )
  })

  it('exports a project to a new repository', async function () {
    project = new FakeProject({
      'main.tex': '\\documentclass{article}\n',
      'figs/plot.png': 'PNGDATA',
    })
    const result = await manager.exportProject(userId, projectId, {
      name: 'paper',
      isPrivate: true,
    })
    expect(result.pushed).toBe(true)
    expect(github.filesAt('main')).toEqual({
      'main.tex': '\\documentclass{article}\n',
      'figs/plot.png': 'PNGDATA',
    })
    expect(states.get(projectId).lastSyncedCommitSha).toBe(
      github.branches.get('main')
    )
  })

  it('refuses to export a project that is already linked', async function () {
    linkToRepo({ 'main.tex': 'a' })
    let error
    try {
      await manager.exportProject(userId, projectId, { name: 'x' })
    } catch (err) {
      error = err
    }
    expect(error?.code).toBe('project_already_linked')
  })

  it('pulls changes made in GitHub', async function () {
    project = new FakeProject({ 'main.tex': 'v1', 'old/a.tex': 'a' })
    linkToRepo({ 'main.tex': 'v1', 'old/a.tex': 'a' })
    github.commitFiles('main', { 'main.tex': 'v2', 'new.tex': 'n' })

    const result = await manager.pullProject(userId, projectId)

    expect(project.contents()).toEqual({ 'main.tex': 'v2', 'new.tex': 'n' })
    expect(project.folders.has('old')).toBe(false)
    expect(result.conflicts).toEqual([])
    expect(states.get(projectId).lastSyncedCommitSha).toBe(
      github.branches.get('main')
    )
  })

  it('merges changes from both sides when syncing', async function () {
    project = new FakeProject({ 'main.tex': 'v1', 'refs.bib': 'b1' })
    const base = linkToRepo({ 'main.tex': 'v1', 'refs.bib': 'b1' })
    const remoteHead = github.commitFiles('main', {
      'main.tex': 'v1',
      'refs.bib': 'b2',
    })
    project.set('main.tex', 'v1 edited in overleaf')

    const result = await manager.syncProject(userId, projectId, 'my message')

    expect(result.applied).toEqual(['refs.bib'])
    expect(result.pushed).toBe(true)
    expect(project.contents()).toEqual({
      'main.tex': 'v1 edited in overleaf',
      'refs.bib': 'b2',
    })
    expect(github.filesAt('main')).toEqual(project.contents())
    const head = github.commits.get(github.branches.get('main'))
    expect(head.parents).toEqual([remoteHead])
    expect(head.message).toBe('my message')
    expect(base).not.toBe(remoteHead)
  })

  it('keeps the Overleaf version on conflicts', async function () {
    project = new FakeProject({ 'main.tex': 'v1' })
    linkToRepo({ 'main.tex': 'v1' })
    github.commitFiles('main', { 'main.tex': 'github' })
    project.set('main.tex', 'overleaf')

    const result = await manager.syncProject(userId, projectId)

    expect(result.conflicts).toEqual(['main.tex'])
    expect(project.contents()).toEqual({ 'main.tex': 'overleaf' })
    expect(github.filesAt('main')).toEqual({ 'main.tex': 'overleaf' })
  })

  it('restores files deleted in Overleaf but modified in GitHub', async function () {
    project = new FakeProject({ 'main.tex': 'v1' })
    linkToRepo({ 'main.tex': 'v1', 'ch1.tex': 'c1' })
    github.commitFiles('main', { 'main.tex': 'v1', 'ch1.tex': 'c2' })

    await manager.pullProject(userId, projectId)

    expect(project.contents()).toEqual({ 'main.tex': 'v1', 'ch1.tex': 'c2' })
  })

  it('pushes deletions made in Overleaf', async function () {
    project = new FakeProject({ 'main.tex': 'v1' })
    linkToRepo({ 'main.tex': 'v1', 'unused.tex': 'u' })

    const result = await manager.syncProject(userId, projectId)

    expect(result.changedFiles).toBe(1)
    expect(github.filesAt('main')).toEqual({ 'main.tex': 'v1' })
  })

  it('does not create a commit when nothing changed', async function () {
    project = new FakeProject({ 'main.tex': 'v1', 'img.png': 'P' })
    const sha = linkToRepo({ 'main.tex': 'v1', 'img.png': 'P' })

    const result = await manager.syncProject(userId, projectId)

    expect(result.pushed).toBe(false)
    expect(github.branches.get('main')).toBe(sha)
  })

  it('keeps entries that cannot be synced', async function () {
    const submodule = { mode: '160000', type: 'commit', sha: 'a'.repeat(40) }
    const symlink = {
      mode: '120000',
      type: 'blob',
      sha: github.putBlob('main.tex'),
    }
    project = new FakeProject({ 'main.tex': 'v1' })
    linkToRepo({ 'main.tex': 'v1', 'lib/sub': submodule, link: symlink })
    project.set('main.tex', 'v2')

    await manager.syncProject(userId, projectId)

    const files = github.filesAt('main')
    expect(files['main.tex']).toBe('v2')
    expect(files['lib/sub']).toMatchObject(submodule)
    expect(files.link).toMatchObject(symlink)
    expect(project.contents()).toEqual({ 'main.tex': 'v2' })
  })

  it('imports a repository as a new project', async function () {
    github.commitFiles('main', {
      'main.tex': 'hello',
      'figs/a.png': 'PNG',
      link: { mode: '120000', type: 'blob', sha: github.putBlob('x') },
    })

    const result = await manager.importRepository(userId, {
      owner: 'octocat',
      repo: 'paper',
    })

    expect(result).toEqual({ projectId, skipped: ['link'] })
    expect(project.contents()).toEqual({
      'figs/a.png': 'PNG',
      'main.tex': 'hello',
    })
    expect(states.get(projectId)).toMatchObject({
      owner: 'octocat',
      repo: 'paper',
      branch: 'main',
      lastSyncedCommitSha: github.branches.get('main'),
    })
  })

  it('reports the project status', async function () {
    project = new FakeProject({ 'main.tex': 'v1' })
    linkToRepo({ 'main.tex': 'v1' })
    let status = await manager.getProjectStatus(userId, projectId)
    expect(status).toMatchObject({
      linked: true,
      userLinked: true,
      hasLocalChanges: false,
      remoteCommits: [],
    })

    project.set('main.tex', 'v2')
    status = await manager.getProjectStatus(userId, projectId)
    expect(status.hasLocalChanges).toBe(true)
  })
})
