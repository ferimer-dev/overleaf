import crypto from 'node:crypto'
import Settings from '@overleaf/settings'
import { db, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'

// Personal access tokens used to authenticate git operations against the
// git-bridge. They are stored in the `oauthAccessTokens` collection, like the
// Server Pro ones, but only the SHA-256 hash of the token is persisted.

export const TOKEN_TYPE = 'git_bridge'
const TOKEN_PREFIX = 'olp_'
const TOKEN_RANDOM_LENGTH = 36
const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

function _config() {
  const config = Settings.gitBridge || {}
  return {
    maxTokensPerUser: config.maxTokensPerUser ?? 10,
    tokenLifetimeDays: config.tokenLifetimeDays ?? 365,
  }
}

export class TokenLimitReachedError extends Error {}

function _hash(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}

function _generateToken() {
  const bytes = crypto.randomBytes(TOKEN_RANDOM_LENGTH)
  let random = ''
  for (const byte of bytes) {
    random += ALPHABET[byte % ALPHABET.length]
  }
  return TOKEN_PREFIX + random
}

function _view(token) {
  return {
    _id: token._id.toString(),
    accessTokenPartial: token.accessTokenPartial,
    createdAt: token.createdAt,
    expiresAt: token.expiresAt,
    lastUsedAt: token.lastUsedAt,
  }
}

async function listTokens(userId) {
  const tokens = await db.oauthAccessTokens
    .find(
      { user_id: new ObjectId(userId), type: TOKEN_TYPE },
      {
        projection: {
          accessTokenPartial: 1,
          createdAt: 1,
          expiresAt: 1,
          lastUsedAt: 1,
        },
      }
    )
    .sort({ createdAt: -1 })
    .toArray()
  return tokens.map(_view)
}

/**
 * Creates a new token. The plain text token is only returned here, it can't
 * be retrieved later on.
 */
async function createToken(userId) {
  const { maxTokensPerUser, tokenLifetimeDays } = _config()
  const count = await db.oauthAccessTokens.countDocuments({
    user_id: new ObjectId(userId),
    type: TOKEN_TYPE,
  })
  if (count >= maxTokensPerUser) {
    throw new TokenLimitReachedError()
  }
  const accessToken = _generateToken()
  const now = new Date()
  const expiresAt = new Date(
    now.getTime() + tokenLifetimeDays * 24 * 60 * 60 * 1000
  )
  const doc = {
    accessToken: _hash(accessToken),
    accessTokenPartial: accessToken.slice(0, TOKEN_PREFIX.length + 4),
    type: TOKEN_TYPE,
    scope: 'git_bridge',
    user_id: new ObjectId(userId),
    createdAt: now,
    accessTokenExpiresAt: expiresAt,
    expiresAt,
  }
  const { insertedId } = await db.oauthAccessTokens.insertOne(doc)
  return { accessToken, token: _view({ ...doc, _id: insertedId }) }
}

async function deleteToken(userId, tokenId) {
  if (!ObjectId.isValid(tokenId)) {
    return false
  }
  const { deletedCount } = await db.oauthAccessTokens.deleteOne({
    _id: new ObjectId(tokenId),
    user_id: new ObjectId(userId),
    type: TOKEN_TYPE,
  })
  return deletedCount > 0
}

async function deleteAllTokensForUser(userId) {
  await db.oauthAccessTokens.deleteMany({
    user_id: new ObjectId(userId),
    type: TOKEN_TYPE,
  })
}

/**
 * Looks up the user owning a token.
 *
 * @returns {Promise<{status: 'valid', user: object, token: object} | {status: 'invalid' | 'expired'}>}
 */
async function checkToken(accessToken) {
  if (typeof accessToken !== 'string' || !accessToken) {
    return { status: 'invalid' }
  }
  const token = await db.oauthAccessTokens.findOne({
    accessToken: _hash(accessToken),
    type: TOKEN_TYPE,
  })
  if (!token) {
    return { status: 'invalid' }
  }
  if (token.expiresAt && token.expiresAt < new Date()) {
    return { status: 'expired' }
  }
  const user = await UserGetter.promises.getUser(token.user_id, {
    _id: 1,
    email: 1,
    first_name: 1,
    last_name: 1,
    suspended: 1,
  })
  if (!user || user.suspended) {
    return { status: 'invalid' }
  }
  // Fire and forget: keep track of the last time the token was used.
  db.oauthAccessTokens
    .updateOne({ _id: token._id }, { $set: { lastUsedAt: new Date() } })
    .catch(() => {})
  return { status: 'valid', user, token }
}

export default {
  listTokens,
  createToken,
  deleteToken,
  deleteAllTokensForUser,
  checkToken,
}
