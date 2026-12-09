import Settings from '@overleaf/settings'
import { GithubSyncError } from './GithubSyncErrors.mjs'

// Thin client for the GitHub REST API (and the OAuth endpoints of the GitHub
// web site). Only the calls used by github-sync are implemented. Repository
// contents are read and written through the low level "Git Data" API (blobs,
// trees, commits and refs), so no local git checkout is needed.

const API_VERSION = '2022-11-28'
const REQUEST_TIMEOUT_MS = 60 * 1000
const BLOB_TIMEOUT_MS = 10 * 60 * 1000
const MAX_REPO_PAGES = 10

function _config() {
  return Settings.githubSync || {}
}

function apiUrl() {
  return (_config().apiUrl || 'https://api.github.com').replace(/\/+$/, '')
}

function webUrl() {
  return (_config().webUrl || 'https://github.com').replace(/\/+$/, '')
}

function _userAgent() {
  return `${Settings.appName || 'Overleaf'} github-sync`.replace(
    /[^\x20-\x7e]/g,
    ''
  )
}

function _repoPath(owner, repo) {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
}

function _refPath(branch) {
  return branch.split('/').map(encodeURIComponent).join('/')
}

async function _readError(response) {
  try {
    const body = await response.json()
    return body || {}
  } catch {
    return {}
  }
}

/**
 * Performs an API request and returns the parsed JSON body.
 *
 * Errors are turned into GithubSyncError so that the controller can map them
 * to responses the frontend understands.
 */
async function request(token, method, path, { body, accept, raw } = {}) {
  const url = path.startsWith('http') ? path : `${apiUrl()}${path}`
  let response
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: accept || 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': _userAgent(),
        'X-GitHub-Api-Version': API_VERSION,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(raw ? BLOB_TIMEOUT_MS : REQUEST_TIMEOUT_MS),
    })
  } catch (err) {
    throw new GithubSyncError('github_unavailable', 'GitHub request failed', {
      method,
      path,
      cause: err.message,
    })
  }

  if (!response.ok) {
    const details = await _readError(response)
    const info = {
      method,
      path,
      status: response.status,
      message: details.message,
      errors: details.errors,
    }
    if (response.status === 401) {
      throw new GithubSyncError(
        'credentials_expired',
        'GitHub credentials rejected',
        info
      )
    }
    if (
      response.status === 403 &&
      response.headers.get('x-ratelimit-remaining') === '0'
    ) {
      throw new GithubSyncError('rate_limited', 'GitHub rate limit', info)
    }
    if (response.status === 404) {
      throw new GithubSyncError('not_found', 'GitHub resource not found', info)
    }
    if (response.status === 409 && /empty/i.test(details.message || '')) {
      throw new GithubSyncError('empty_repository', 'empty repository', info)
    }
    if (/workflow/i.test(details.message || '')) {
      throw new GithubSyncError('workflow_files', 'workflow scope', info)
    }
    throw new GithubSyncError('github_error', 'GitHub request failed', info)
  }

  if (raw) {
    return Buffer.from(await response.arrayBuffer())
  }
  if (response.status === 204) {
    return null
  }
  return await response.json()
}

// OAuth ----------------------------------------------------------------------

function getAuthorizeUrl(state, redirectUri) {
  const { clientId, scopes } = _config()
  const url = new URL(`${webUrl()}/login/oauth/authorize`)
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('scope', scopes || 'repo read:org')
  url.searchParams.set('state', state)
  url.searchParams.set('allow_signup', 'false')
  return url.toString()
}

async function exchangeCodeForToken(code, redirectUri) {
  const { clientId, clientSecret } = _config()
  let response
  try {
    response = await fetch(`${webUrl()}/login/oauth/access_token`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': _userAgent(),
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (err) {
    throw new GithubSyncError('github_unavailable', 'GitHub request failed', {
      cause: err.message,
    })
  }
  const body = await _readError(response)
  if (!response.ok || !body.access_token) {
    throw new GithubSyncError('oauth_failed', 'GitHub OAuth exchange failed', {
      status: response.status,
      error: body.error,
      description: body.error_description,
    })
  }
  return { accessToken: body.access_token, scope: body.scope }
}

// Users, organisations and repositories ---------------------------------------

async function getAuthenticatedUser(token) {
  return await request(token, 'GET', '/user')
}

async function listOrganizations(token) {
  return await request(token, 'GET', '/user/orgs?per_page=100')
}

async function listRepositories(token) {
  const repos = []
  for (let page = 1; page <= MAX_REPO_PAGES; page++) {
    const batch = await request(
      token,
      'GET',
      `/user/repos?per_page=100&sort=updated&page=${page}` +
        '&affiliation=owner,collaborator,organization_member'
    )
    repos.push(...batch)
    if (batch.length < 100) break
  }
  return repos
}

async function getRepository(token, owner, repo) {
  return await request(token, 'GET', _repoPath(owner, repo))
}

async function createRepository(token, { org, name, description, isPrivate }) {
  const path = org ? `/orgs/${encodeURIComponent(org)}/repos` : '/user/repos'
  try {
    return await request(token, 'POST', path, {
      body: {
        name,
        description: description || undefined,
        private: Boolean(isPrivate),
        // the Git Data API does not work on empty repositories
        auto_init: true,
      },
    })
  } catch (err) {
    if (
      err.info?.status === 422 &&
      (err.info.errors || []).some(e => /already exists/i.test(e.message))
    ) {
      throw new GithubSyncError('repository_exists', 'repository exists', {
        org,
        name,
      })
    }
    if (err.info?.status === 422) {
      throw new GithubSyncError('invalid_repository_name', 'invalid name', {
        org,
        name,
        errors: err.info.errors,
      })
    }
    throw err
  }
}

// Git data -------------------------------------------------------------------

async function getBranchHead(token, owner, repo, branch) {
  const ref = await request(
    token,
    'GET',
    `${_repoPath(owner, repo)}/git/ref/heads/${_refPath(branch)}`
  )
  return ref.object.sha
}

async function updateBranchHead(token, owner, repo, branch, sha) {
  try {
    await request(
      token,
      'PATCH',
      `${_repoPath(owner, repo)}/git/refs/heads/${_refPath(branch)}`,
      { body: { sha, force: false } }
    )
  } catch (err) {
    if (err.info?.status === 422 && !(err.code === 'workflow_files')) {
      throw new GithubSyncError(
        'remote_changed',
        'branch moved while syncing',
        err.info
      )
    }
    throw err
  }
}

async function getCommit(token, owner, repo, sha) {
  return await request(
    token,
    'GET',
    `${_repoPath(owner, repo)}/git/commits/${encodeURIComponent(sha)}`
  )
}

/**
 * Returns every entry of a tree, recursively.
 */
async function getTreeRecursive(token, owner, repo, treeSha) {
  const result = await request(
    token,
    'GET',
    `${_repoPath(owner, repo)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`
  )
  if (result.truncated) {
    throw new GithubSyncError('too_many_files', 'tree truncated', {
      owner,
      repo,
      treeSha,
    })
  }
  return result.tree
}

async function getBlobContent(token, owner, repo, sha) {
  return await request(
    token,
    'GET',
    `${_repoPath(owner, repo)}/git/blobs/${encodeURIComponent(sha)}`,
    { accept: 'application/vnd.github.raw+json', raw: true }
  )
}

async function createBlob(token, owner, repo, buffer) {
  const result = await request(
    token,
    'POST',
    `${_repoPath(owner, repo)}/git/blobs`,
    { body: { content: buffer.toString('base64'), encoding: 'base64' } }
  )
  return result.sha
}

async function createTree(token, owner, repo, entries) {
  const result = await request(
    token,
    'POST',
    `${_repoPath(owner, repo)}/git/trees`,
    { body: { tree: entries } }
  )
  return result.sha
}

async function createCommit(token, owner, repo, commit) {
  const result = await request(
    token,
    'POST',
    `${_repoPath(owner, repo)}/git/commits`,
    { body: commit }
  )
  return result.sha
}

/**
 * Commits reachable from head but not from base (at most 250, newest last).
 */
async function compareCommits(token, owner, repo, base, head) {
  return await request(
    token,
    'GET',
    `${_repoPath(owner, repo)}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}?per_page=100`
  )
}

async function listCommits(token, owner, repo, branch, perPage = 10) {
  return await request(
    token,
    'GET',
    `${_repoPath(owner, repo)}/commits?sha=${encodeURIComponent(branch)}&per_page=${perPage}`
  )
}

export default {
  apiUrl,
  webUrl,
  request,
  getAuthorizeUrl,
  exchangeCodeForToken,
  getAuthenticatedUser,
  listOrganizations,
  listRepositories,
  getRepository,
  createRepository,
  getBranchHead,
  updateBranchHead,
  getCommit,
  getTreeRecursive,
  getBlobContent,
  createBlob,
  createTree,
  createCommit,
  compareCommits,
  listCommits,
}
