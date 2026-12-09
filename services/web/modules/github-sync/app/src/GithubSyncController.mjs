import crypto from 'node:crypto'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import UserAuditLogHandler from '../../../../app/src/Features/User/UserAuditLogHandler.mjs'
import GithubApi from './GithubApiClient.mjs'
import GithubSyncStore from './GithubSyncStore.mjs'
import GithubSyncManager from './GithubSyncManager.mjs'
import { GithubSyncError, statusForCode } from './GithubSyncErrors.mjs'

const SETTINGS_PATH = '/user/settings#project-sync'
const NAME_RX = /^[A-Za-z0-9._-]{1,100}$/
const OWNER_RX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

function _redirectUri() {
  return `${Settings.siteUrl.replace(/\/+$/, '')}/github-sync/callback`
}

function _safeRedirect(target) {
  // only local paths, to avoid open redirects
  if (typeof target === 'string' && /^\/(?!\/)/.test(target)) {
    return target
  }
  return SETTINGS_PATH
}

function _sendError(res, err, context) {
  if (err instanceof GithubSyncError) {
    const status = statusForCode(err.code)
    if (status >= 500) {
      logger.warn({ err, ...context }, 'github-sync: GitHub request failed')
    }
    return res.status(status).json({ error: err.code })
  }
  throw err
}

async function _handle(req, res, context, fn) {
  try {
    await fn()
  } catch (err) {
    _sendError(res, err, context)
  }
}

// Account linking -------------------------------------------------------------

async function getUserStatus(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const credentials = await GithubSyncStore.getUserCredentials(userId)
  res.json({
    enabled: true,
    linked: Boolean(credentials),
    login: credentials?.githubLogin || null,
    name: credentials?.githubName || null,
    profileUrl: credentials
      ? `${GithubApi.webUrl()}/${credentials.githubLogin}`
      : null,
  })
}

function beginAuth(req, res) {
  const state = crypto.randomBytes(24).toString('hex')
  req.session.githubSync = {
    state,
    redirect: _safeRedirect(req.query.redirect),
  }
  res.redirect(GithubApi.getAuthorizeUrl(state, _redirectUri()))
}

async function completeAuth(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const pending = req.session.githubSync
  delete req.session.githubSync
  const redirect = _safeRedirect(pending?.redirect)
  const fail = reason => {
    const url = new URL(redirect, Settings.siteUrl)
    url.searchParams.set('github-sync-error', reason)
    res.redirect(url.pathname + url.search + url.hash)
  }

  if (req.query.error) {
    return fail(req.query.error === 'access_denied' ? 'denied' : 'failed')
  }
  const { code, state } = req.query
  if (
    !pending?.state ||
    typeof state !== 'string' ||
    typeof code !== 'string' ||
    state.length !== pending.state.length ||
    !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(pending.state))
  ) {
    return fail('state')
  }

  try {
    const { accessToken, scope } = await GithubApi.exchangeCodeForToken(
      code,
      _redirectUri()
    )
    const githubUser = await GithubApi.getAuthenticatedUser(accessToken)
    await GithubSyncStore.saveUserCredentials(userId, {
      accessToken,
      scope,
      githubUser,
    })
    await UserAuditLogHandler.promises.addEntry(
      userId,
      'link-github',
      userId,
      req.ip,
      { githubLogin: githubUser.login, githubUserId: githubUser.id }
    )
  } catch (err) {
    logger.warn({ err, userId }, 'github-sync: failed to link account')
    return fail('failed')
  }
  const url = new URL(redirect, Settings.siteUrl)
  url.searchParams.set('github-sync-linked', 'true')
  res.redirect(url.pathname + url.search + url.hash)
}

async function unlinkAccount(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const deleted = await GithubSyncStore.deleteUserCredentials(userId)
  if (deleted) {
    await UserAuditLogHandler.promises.addEntry(
      userId,
      'unlink-github',
      userId,
      req.ip
    )
  }
  // the settings page unlinks with a plain form submission
  if (req.accepts(['html', 'json']) === 'html') {
    return res.redirect(SETTINGS_PATH)
  }
  res.sendStatus(204)
}

// Repositories ----------------------------------------------------------------

async function listRepositories(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  await _handle(req, res, { userId }, async () => {
    const token = await GithubSyncManager.getAccessTokenOrFail(userId)
    const repos = await GithubApi.listRepositories(token)
    res.json(
      repos.map(repo => ({
        owner: repo.owner.login,
        name: repo.name,
        fullName: repo.full_name,
        description: repo.description,
        private: repo.private,
        defaultBranch: repo.default_branch,
        updatedAt: repo.pushed_at || repo.updated_at,
        htmlUrl: repo.html_url,
      }))
    )
  })
}

async function listOrganizations(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  await _handle(req, res, { userId }, async () => {
    const token = await GithubSyncManager.getAccessTokenOrFail(userId)
    const [user, orgs] = await Promise.all([
      GithubApi.getAuthenticatedUser(token),
      GithubApi.listOrganizations(token),
    ])
    res.json({ user: user.login, orgs: orgs.map(org => org.login) })
  })
}

async function importRepository(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const { owner, repo, projectName } = req.body || {}
  await _handle(req, res, { userId, owner, repo }, async () => {
    if (
      typeof owner !== 'string' ||
      !OWNER_RX.test(owner) ||
      typeof repo !== 'string' ||
      !NAME_RX.test(repo) ||
      (projectName != null && typeof projectName !== 'string')
    ) {
      throw new GithubSyncError('invalid_request', 'invalid parameters')
    }
    const result = await GithubSyncManager.importRepository(userId, {
      owner,
      repo,
      projectName,
    })
    res.json(result)
  })
}

// Projects --------------------------------------------------------------------

async function getProjectStatus(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const projectId = req.params.Project_id
  await _handle(req, res, { userId, projectId }, async () => {
    res.json(await GithubSyncManager.getProjectStatus(userId, projectId))
  })
}

async function exportProject(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const projectId = req.params.Project_id
  const { name, description, isPrivate, org } = req.body || {}
  await _handle(req, res, { userId, projectId }, async () => {
    if (
      typeof name !== 'string' ||
      !NAME_RX.test(name) ||
      name === '.' ||
      name === '..' ||
      (description != null && typeof description !== 'string') ||
      (org != null && (typeof org !== 'string' || !OWNER_RX.test(org)))
    ) {
      throw new GithubSyncError('invalid_repository_name', 'invalid name')
    }
    const result = await GithubSyncManager.exportProject(userId, projectId, {
      name,
      description: description?.slice(0, 350),
      isPrivate: isPrivate !== false,
      org: org || null,
    })
    res.json(result)
  })
}

async function pullProject(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const projectId = req.params.Project_id
  await _handle(req, res, { userId, projectId }, async () => {
    res.json(await GithubSyncManager.pullProject(userId, projectId))
  })
}

async function syncProject(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const projectId = req.params.Project_id
  const message = req.body?.message
  await _handle(req, res, { userId, projectId }, async () => {
    if (message != null && typeof message !== 'string') {
      throw new GithubSyncError('invalid_request', 'invalid message')
    }
    res.json(
      await GithubSyncManager.syncProject(
        userId,
        projectId,
        message?.trim().slice(0, 10000)
      )
    )
  })
}

async function unlinkProject(req, res) {
  const projectId = req.params.Project_id
  await GithubSyncManager.unlinkProject(projectId)
  res.sendStatus(204)
}

export default {
  getUserStatus: expressify(getUserStatus),
  beginAuth,
  completeAuth: expressify(completeAuth),
  unlinkAccount: expressify(unlinkAccount),
  listRepositories: expressify(listRepositories),
  listOrganizations: expressify(listOrganizations),
  importRepository: expressify(importRepository),
  getProjectStatus: expressify(getProjectStatus),
  exportProject: expressify(exportProject),
  pullProject: expressify(pullProject),
  syncProject: expressify(syncProject),
  unlinkProject: expressify(unlinkProject),
}
