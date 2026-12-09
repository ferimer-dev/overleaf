import crypto from 'node:crypto'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { fetchJson } from '@overleaf/fetch-utils'
import { Snapshot } from 'overleaf-editor-core'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import HistoryManager from '../../../../app/src/Features/History/HistoryManager.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'

// Builds the "snapshot API" responses consumed by services/git-bridge from
// the project history (history-v1). Versions exposed to git are history-v1
// versions.

const BLOB_TOKEN_TTL_MS = 6 * 60 * 60 * 1000

function _blobTokenSecret() {
  const secret =
    Settings.gitBridge?.blobTokenSecret || Settings.security?.sessionSecret
  if (!secret) {
    throw new Error('missing secret for git-bridge blob tokens')
  }
  return secret
}

function _sign(projectId, hash, expires) {
  return crypto
    .createHmac('sha256', _blobTokenSecret())
    .update(`git-bridge-blob:${projectId}:${hash}:${expires}`)
    .digest('base64url')
}

/**
 * The git-bridge downloads binary files without credentials, so the URLs we
 * hand out carry a short lived signed token.
 */
function generateBlobToken(projectId, hash) {
  const expires = Date.now() + BLOB_TOKEN_TTL_MS
  return `${expires}.${_sign(projectId, hash, expires)}`
}

function verifyBlobToken(projectId, hash, token) {
  if (typeof token !== 'string') return false
  const [expiresRaw, signature] = token.split('.')
  const expires = parseInt(expiresRaw, 10)
  if (!signature || !Number.isFinite(expires) || expires < Date.now()) {
    return false
  }
  const expected = Buffer.from(_sign(projectId, hash, expires))
  const actual = Buffer.from(signature)
  return (
    expected.length === actual.length &&
    crypto.timingSafeEqual(expected, actual)
  )
}

async function flushProject(projectId) {
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  await HistoryManager.promises.flushProject(projectId)
}

const _userCache = new Map()

async function _getUserDetails(userId) {
  if (!userId) return null
  const key = userId.toString()
  if (_userCache.has(key)) return _userCache.get(key)
  let details = null
  try {
    const user = await UserGetter.promises.getUser(key, {
      email: 1,
      first_name: 1,
      last_name: 1,
    })
    if (user) {
      const name =
        [user.first_name, user.last_name].filter(Boolean).join(' ').trim() ||
        user.email
      details = { name, email: user.email }
    }
  } catch (err) {
    logger.warn({ err, userId }, 'git-bridge: failed to look up user')
  }
  if (_userCache.size > 1000) _userCache.clear()
  _userCache.set(key, details)
  return details
}

/**
 * Response for GET /api/v0/docs/:project_id
 */
async function getLatestVersion(projectId) {
  await flushProject(projectId)
  const { chunk } = await HistoryManager.promises.getLatestHistory(projectId)
  const changes = chunk.history.changes || []
  const latestVerId = chunk.startVersion + changes.length
  const lastChange = changes[changes.length - 1]
  const result = { latestVerId, latestVerBy: null }
  if (lastChange) {
    result.latestVerAt = lastChange.timestamp
    const authorId = (lastChange.v2Authors || [])[0]
    result.latestVerBy = await _getUserDetails(authorId)
  }
  return result
}

/**
 * Response for GET /api/v0/docs/:project_id/saved_vers
 *
 * Project history labels are exposed as saved versions, so that each label
 * becomes its own commit in git.
 */
async function getSavedVersions(projectId) {
  let labels
  try {
    labels = await fetchJson(
      `${Settings.apis.project_history.url}/project/${projectId}/labels`
    )
  } catch (err) {
    logger.warn({ err, projectId }, 'git-bridge: failed to load labels')
    return []
  }
  const savedVers = []
  for (const label of labels || []) {
    const user = await _getUserDetails(label.user_id)
    savedVers.push({
      versionId: label.version,
      comment: label.comment,
      user: user || { name: 'Anonymous', email: 'anonymous@overleaf' },
      createdAt: label.created_at,
    })
  }
  return savedVers
}

/**
 * Response for GET /api/v0/docs/:project_id/snapshots/:version
 *
 * @param {string} projectId
 * @param {number} version
 * @param {string} blobBaseUrl absolute url used to build attachment urls
 */
async function getSnapshot(projectId, version, blobBaseUrl) {
  const raw = await HistoryManager.promises.getContentAtVersion(
    projectId,
    version
  )
  const snapshot = Snapshot.fromRaw(raw)
  const srcs = []
  const atts = []
  for (const pathname of snapshot.getFilePathnames()) {
    const file = snapshot.getFile(pathname)
    const content = file.getContent({ filterTrackedDeletes: true })
    if (content != null) {
      srcs.push([content, pathname])
      continue
    }
    const hash = file.getHash()
    if (!hash) {
      logger.warn(
        { projectId, version, pathname },
        'git-bridge: file without content nor hash, skipping'
      )
      continue
    }
    const url = new URL(
      `${blobBaseUrl}/api/v0/docs/${projectId}/blobs/${hash}`
    )
    url.searchParams.set('token', generateBlobToken(projectId, hash))
    url.searchParams.set('_path', pathname)
    atts.push([url.toString(), pathname])
  }
  return { srcs, atts }
}

export default {
  flushProject,
  getLatestVersion,
  getSavedVersions,
  getSnapshot,
  generateBlobToken,
  verifyBlobToken,
}
