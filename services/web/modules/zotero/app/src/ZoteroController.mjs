import crypto from 'node:crypto'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import UserAuditLogHandler from '../../../../app/src/Features/User/UserAuditLogHandler.mjs'
import ZoteroApi from './ZoteroApiClient.mjs'
import ZoteroStore from './ZoteroStore.mjs'
import { ZoteroError, statusForCode } from './ZoteroErrors.mjs'

const SETTINGS_PATH = '/user/settings#references'
const API_KEY_RX = /^[A-Za-z0-9]{10,64}$/

function _callbackUrl() {
  return `${Settings.siteUrl.replace(/\/+$/, '')}/zotero/oauth/callback`
}

function _safeRedirect(target) {
  // only local paths, to avoid open redirects
  if (typeof target === 'string' && /^\/(?!\/)/.test(target)) {
    return target
  }
  return SETTINGS_PATH
}

function _redirectWith(res, target, param, value) {
  const url = new URL(target, Settings.siteUrl)
  url.searchParams.set(param, value)
  res.redirect(url.pathname + url.search + url.hash)
}

function _sendError(res, err, context) {
  if (err instanceof ZoteroError) {
    const status = statusForCode(err.code)
    if (status >= 500) {
      logger.warn({ err, ...context }, 'zotero: request failed')
    }
    return res.status(status).json({ error: err.code })
  }
  throw err
}

async function _link(req, userId, { apiKey, via }) {
  const keyInfo = await ZoteroApi.getKeyInfo(apiKey)
  if (!keyInfo?.userID) {
    throw new ZoteroError('invalid_api_key', 'key without user')
  }
  if (!keyInfo.access?.user?.library) {
    // the key cannot read the personal library
    throw new ZoteroError('invalid_api_key', 'key without library access')
  }
  await ZoteroStore.saveCredentials(userId, {
    apiKey,
    zoteroUserId: keyInfo.userID,
    username: keyInfo.username,
    via,
  })
  await UserAuditLogHandler.promises.addEntry(
    userId,
    'integration-account-linked',
    userId,
    req.ip,
    { integration: 'zotero', zoteroUserId: String(keyInfo.userID), via }
  )
  return keyInfo
}

// Account ---------------------------------------------------------------------

async function getStatus(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const account = await ZoteroStore.getAccount(userId)
  res.json({
    enabled: true,
    oauth: ZoteroApi.oauthConfigured(),
    linked: Boolean(account),
    username: account?.username || null,
    profileUrl: account?.username
      ? `${ZoteroApi.webUrl()}/${encodeURIComponent(account.username)}`
      : null,
  })
}

async function linkApiKey(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : ''
  try {
    if (!API_KEY_RX.test(apiKey.trim())) {
      throw new ZoteroError('invalid_api_key', 'malformed key')
    }
    const keyInfo = await _link(req, userId, {
      apiKey: apiKey.trim(),
      via: 'api-key',
    })
    res.json({ linked: true, username: keyInfo.username || null })
  } catch (err) {
    _sendError(res, err, { userId })
  }
}

async function beginOAuth(req, res) {
  const redirect = _safeRedirect(req.query.redirect)
  if (!ZoteroApi.oauthConfigured()) {
    return res.sendStatus(404)
  }
  try {
    const { token, tokenSecret, authorizeUrl } =
      await ZoteroApi.getRequestToken(_callbackUrl())
    req.session.zoteroOAuth = { token, tokenSecret, redirect }
    res.redirect(authorizeUrl)
  } catch (err) {
    logger.warn({ err }, 'zotero: failed to start OAuth')
    _redirectWith(res, redirect, 'zotero-error', 'failed')
  }
}

async function completeOAuth(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const pending = req.session.zoteroOAuth
  delete req.session.zoteroOAuth
  const redirect = _safeRedirect(pending?.redirect)
  const token = req.query.oauth_token
  const verifier = req.query.oauth_verifier

  if (
    !pending?.token ||
    typeof token !== 'string' ||
    typeof verifier !== 'string' ||
    token.length !== pending.token.length ||
    !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(pending.token))
  ) {
    // also what happens when the user rejects the request
    return _redirectWith(res, redirect, 'zotero-error', 'denied')
  }

  try {
    const { apiKey } = await ZoteroApi.getAccessToken(
      pending.token,
      pending.tokenSecret,
      verifier
    )
    await _link(req, userId, { apiKey, via: 'oauth' })
  } catch (err) {
    logger.warn({ err, userId }, 'zotero: failed to link account')
    return _redirectWith(res, redirect, 'zotero-error', 'failed')
  }
  _redirectWith(res, redirect, 'zotero-linked', 'true')
}

async function unlink(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const deleted = await ZoteroStore.deleteCredentials(userId)
  if (deleted) {
    await UserAuditLogHandler.promises.addEntry(
      userId,
      'integration-account-unlinked',
      userId,
      req.ip,
      { integration: 'zotero' }
    )
  }
  // the settings page unlinks with a plain form submission
  if (req.accepts(['html', 'json']) === 'html') {
    return res.redirect(SETTINGS_PATH)
  }
  res.sendStatus(204)
}

// Libraries -------------------------------------------------------------------

async function listGroups(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  try {
    const credentials = await ZoteroStore.getCredentials(userId)
    if (!credentials) {
      throw new ZoteroError('not_linked')
    }
    const groups = await ZoteroApi.listGroups(
      credentials.apiKey,
      credentials.zoteroUserId
    )
    res.json({ groups })
  } catch (err) {
    _sendError(res, err, { userId })
  }
}

export default {
  getStatus,
  linkApiKey,
  beginOAuth,
  completeOAuth,
  unlink,
  listGroups,
}
