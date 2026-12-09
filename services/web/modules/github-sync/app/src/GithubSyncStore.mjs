import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import AccessTokenEncryptor from '@overleaf/access-token-encryptor'
import { db, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'

// Persistence for github-sync:
//
// - githubSyncUserCredentials: one document per Overleaf user with a linked
//   GitHub account. The OAuth token is stored encrypted.
// - githubSyncProjectStates: one document per project linked to a GitHub
//   repository, with the commit the project was last synced with.

let _encryptor
function _getEncryptor() {
  if (!_encryptor) {
    _encryptor = new AccessTokenEncryptor(Settings.githubSync.tokenEncryptor)
  }
  return _encryptor
}

let _indexesPromise
function ensureIndexes() {
  if (!_indexesPromise) {
    _indexesPromise = Promise.all([
      db.githubSyncUserCredentials.createIndex({ userId: 1 }, { unique: true }),
      db.githubSyncProjectStates.createIndex(
        { projectId: 1 },
        { unique: true }
      ),
    ]).catch(err => {
      _indexesPromise = null
      logger.warn({ err }, 'github-sync: failed to create indexes')
    })
  }
  return _indexesPromise
}

function _id(id) {
  return new ObjectId(id.toString())
}

// User credentials ------------------------------------------------------------

async function saveUserCredentials(userId, { accessToken, scope, githubUser }) {
  await ensureIndexes()
  const encryptedAccessToken = await _getEncryptor().promises.encryptJson({
    accessToken,
  })
  await db.githubSyncUserCredentials.updateOne(
    { userId: _id(userId) },
    {
      $set: {
        encryptedAccessToken,
        scope: scope || '',
        githubUserId: githubUser.id,
        githubLogin: githubUser.login,
        githubName: githubUser.name || null,
        updatedAt: new Date(),
      },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true }
  )
}

async function getUserCredentials(userId) {
  return await db.githubSyncUserCredentials.findOne({ userId: _id(userId) })
}

async function getAccessToken(userId) {
  const credentials = await getUserCredentials(userId)
  if (!credentials) return null
  const { accessToken } = await _getEncryptor().promises.decryptToJson(
    credentials.encryptedAccessToken
  )
  return accessToken
}

async function deleteUserCredentials(userId) {
  const { deletedCount } = await db.githubSyncUserCredentials.deleteOne({
    userId: _id(userId),
  })
  return deletedCount > 0
}

// Project state ---------------------------------------------------------------

async function getProjectState(projectId) {
  return await db.githubSyncProjectStates.findOne({
    projectId: _id(projectId),
  })
}

async function createProjectState(
  projectId,
  { owner, repo, branch, htmlUrl, commitSha, userId }
) {
  await ensureIndexes()
  const now = new Date()
  await db.githubSyncProjectStates.insertOne({
    projectId: _id(projectId),
    owner,
    repo,
    branch,
    htmlUrl,
    lastSyncedCommitSha: commitSha,
    linkedBy: _id(userId),
    linkedAt: now,
    lastSyncedAt: now,
    lastSyncedBy: _id(userId),
  })
}

async function updateLastSynced(projectId, commitSha, userId) {
  await db.githubSyncProjectStates.updateOne(
    { projectId: _id(projectId) },
    {
      $set: {
        lastSyncedCommitSha: commitSha,
        lastSyncedAt: new Date(),
        lastSyncedBy: _id(userId),
      },
    }
  )
}

async function deleteProjectState(projectId) {
  const { deletedCount } = await db.githubSyncProjectStates.deleteOne({
    projectId: _id(projectId),
  })
  return deletedCount > 0
}

export default {
  ensureIndexes,
  saveUserCredentials,
  getUserCredentials,
  getAccessToken,
  deleteUserCredentials,
  getProjectState,
  createProjectState,
  updateLastSynced,
  deleteProjectState,
}
