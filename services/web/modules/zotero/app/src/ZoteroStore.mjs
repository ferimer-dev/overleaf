import Settings from '@overleaf/settings'
import AccessTokenEncryptor from '@overleaf/access-token-encryptor'
import { db, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'

// The linked Zotero account is kept in the user document, under
// `refProviders.zotero` (the slot the User model reserves for it), so that
// the existing `refProviders` flags sent to the frontend reflect it.
// The API key is stored encrypted.

let _encryptor
function _getEncryptor() {
  if (!_encryptor) {
    _encryptor = new AccessTokenEncryptor(Settings.zotero.tokenEncryptor)
  }
  return _encryptor
}

function _id(id) {
  return new ObjectId(id.toString())
}

async function saveCredentials(
  userId,
  { apiKey, zoteroUserId, username, via }
) {
  const encryptedApiKey = await _getEncryptor().promises.encryptJson({
    apiKey,
  })
  await db.users.updateOne(
    { _id: _id(userId) },
    {
      $set: {
        'refProviders.zotero': {
          encryptedApiKey,
          zoteroUserId: String(zoteroUserId),
          username: username || null,
          via,
          linkedAt: new Date(),
        },
      },
    }
  )
}

/**
 * The stored account, without the key: { zoteroUserId, username, via, linkedAt }
 */
async function getAccount(userId) {
  const user = await db.users.findOne(
    { _id: _id(userId) },
    { projection: { 'refProviders.zotero': 1 } }
  )
  const account = user?.refProviders?.zotero
  if (!account?.encryptedApiKey) {
    return null
  }
  return account
}

/**
 * The stored account including the decrypted API key, or null.
 */
async function getCredentials(userId) {
  const account = await getAccount(userId)
  if (!account) return null
  const { apiKey } = await _getEncryptor().promises.decryptToJson(
    account.encryptedApiKey
  )
  return {
    apiKey,
    zoteroUserId: account.zoteroUserId,
    username: account.username,
  }
}

async function deleteCredentials(userId) {
  const { modifiedCount } = await db.users.updateOne(
    { _id: _id(userId), 'refProviders.zotero': { $exists: true } },
    { $unset: { 'refProviders.zotero': true } }
  )
  return modifiedCount > 0
}

export default {
  saveCredentials,
  getAccount,
  getCredentials,
  deleteCredentials,
}
