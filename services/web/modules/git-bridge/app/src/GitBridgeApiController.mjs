import { pipeline } from 'node:stream/promises'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'
import AuthorizationManager from '../../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import ProjectGetter from '../../../../app/src/Features/Project/ProjectGetter.mjs'
import HistoryManager from '../../../../app/src/Features/History/HistoryManager.mjs'
import { NotFoundError } from '../../../../app/src/Features/Errors/Errors.js'
import GitBridgeTokenManager from './GitBridgeTokenManager.mjs'
import GitBridgeSnapshotManager from './GitBridgeSnapshotManager.mjs'
import GitBridgePushManager from './GitBridgePushManager.mjs'

// Implements the "snapshot API" (/api/v0/docs/...) consumed by
// services/git-bridge, plus the token introspection endpoint it uses to
// validate credentials (/oauth/token/info).

const PROJECT_ID_RX = /^[0-9a-f]{24}$/
const HASH_RX = /^[0-9a-f]{40}$/

function _unauthorized(res, errorCode) {
  res.status(401).json({
    error: 'invalid_token',
    error_description: 'Invalid token: access token is invalid or expired',
    error_code: errorCode,
  })
}

/**
 * Middleware: authenticates the request with a git authentication token
 * passed as a bearer token.
 */
async function requireToken(req, res, next) {
  const { status, user, token } = await GitBridgeTokenManager.checkToken(
    req.token
  )
  if (status === 'expired') {
    return _unauthorized(res, 'token_expired')
  }
  if (status !== 'valid') {
    return _unauthorized(res, 'token_invalid')
  }
  req.gitBridgeUser = user
  req.gitBridgeToken = token
  next()
}

async function tokenInfo(req, res) {
  const { status, user, token } = await GitBridgeTokenManager.checkToken(
    req.token
  )
  if (status === 'expired') {
    return _unauthorized(res, 'token_expired')
  }
  if (status !== 'valid') {
    return _unauthorized(res, 'token_invalid')
  }
  res.json({
    user_id: user._id.toString(),
    scope: token.scope,
    expires_at: token.expiresAt,
  })
}

/**
 * Returns the project id if the user can access the project, otherwise
 * sends an error response and returns null.
 */
async function _checkProjectAccess(req, res, { write = false } = {}) {
  const projectId = req.params.project_id
  if (!PROJECT_ID_RX.test(projectId)) {
    res.status(404).json({ status: 404, message: 'Not Found' })
    return null
  }
  const project = await ProjectGetter.promises.getProject(projectId, {
    _id: 1,
  })
  if (!project) {
    res.status(404).json({ status: 404, message: 'Not Found' })
    return null
  }
  const userId = req.gitBridgeUser._id.toString()
  const allowed = write
    ? await AuthorizationManager.promises.canUserWriteProjectContent(
        userId,
        projectId,
        null
      )
    : await AuthorizationManager.promises.canUserReadProject(
        userId,
        projectId,
        null
      )
  if (!allowed) {
    res.status(403).json({ status: 403, message: 'Forbidden' })
    return null
  }
  return projectId
}

async function getDoc(req, res) {
  const projectId = await _checkProjectAccess(req, res)
  if (!projectId) return
  res.json(await GitBridgeSnapshotManager.getLatestVersion(projectId))
}

async function getSavedVers(req, res) {
  const projectId = await _checkProjectAccess(req, res)
  if (!projectId) return
  res.json(await GitBridgeSnapshotManager.getSavedVersions(projectId))
}

function _blobBaseUrl(req) {
  return (
    Settings.gitBridge?.webUrlForGitBridge ||
    `${req.protocol}://${req.get('host')}`
  ).replace(/\/+$/, '')
}

async function getSnapshot(req, res) {
  const projectId = await _checkProjectAccess(req, res)
  if (!projectId) return
  const version = parseInt(req.params.version, 10)
  if (!Number.isInteger(version) || version < 0) {
    return res.status(404).json({ status: 404, message: 'Not Found' })
  }
  res.json(
    await GitBridgeSnapshotManager.getSnapshot(
      projectId,
      version,
      _blobBaseUrl(req)
    )
  )
}

function _parsePushBody(body) {
  if (!body || typeof body !== 'object') return null
  const { latestVerId, files, postbackUrl } = body
  if (!Number.isInteger(latestVerId) || !Array.isArray(files)) return null
  if (typeof postbackUrl !== 'string') return null
  if (!GitBridgePushManager.isGitBridgeUrl(postbackUrl)) return null
  const parsed = []
  for (const file of files) {
    if (!file || typeof file.name !== 'string') return null
    if (file.url != null) {
      if (typeof file.url !== 'string') return null
      if (!GitBridgePushManager.isGitBridgeUrl(file.url)) return null
    }
    parsed.push({ name: file.name, url: file.url || null })
  }
  return { latestVerId, files: parsed, postbackUrl }
}

async function postSnapshot(req, res) {
  const projectId = await _checkProjectAccess(req, res, { write: true })
  if (!projectId) return
  const push = _parsePushBody(req.body)
  if (!push) {
    logger.warn({ projectId }, 'git-bridge: invalid push request')
    return res.status(400).json({ code: 'error', message: 'invalid request' })
  }
  const { latestVerId } =
    await GitBridgeSnapshotManager.getLatestVersion(projectId)
  if (latestVerId !== push.latestVerId) {
    return res.json({ code: 'outOfDate', message: 'Out of Date' })
  }
  GitBridgePushManager.applyPushInBackground(
    req.gitBridgeUser._id.toString(),
    projectId,
    push.files,
    push.postbackUrl
  )
  res.status(202).json({ code: 'accepted', message: 'Accepted' })
}

async function getBlob(req, res) {
  const { project_id: projectId, hash } = req.params
  if (!PROJECT_ID_RX.test(projectId) || !HASH_RX.test(hash)) {
    return res.sendStatus(404)
  }
  if (
    !GitBridgeSnapshotManager.verifyBlobToken(projectId, hash, req.query.token)
  ) {
    return res.sendStatus(403)
  }
  let blob
  try {
    blob = await HistoryManager.promises.requestBlobWithProjectId(
      projectId,
      hash
    )
  } catch (err) {
    if (err instanceof NotFoundError) {
      return res.sendStatus(404)
    }
    throw err
  }
  res.setHeader('Content-Type', 'application/octet-stream')
  if (Number.isFinite(blob.contentLength)) {
    res.setHeader('Content-Length', blob.contentLength)
  }
  await pipeline(blob.stream, res)
}

export default {
  requireToken: expressify(requireToken),
  tokenInfo: expressify(tokenInfo),
  getDoc: expressify(getDoc),
  getSavedVers: expressify(getSavedVers),
  getSnapshot: expressify(getSnapshot),
  postSnapshot: expressify(postSnapshot),
  getBlob: expressify(getBlob),
}
