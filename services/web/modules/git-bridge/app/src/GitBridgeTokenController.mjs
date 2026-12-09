import { expressify } from '@overleaf/promise-utils'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import GitBridgeTokenManager, {
  TokenLimitReachedError,
} from './GitBridgeTokenManager.mjs'

// Endpoints used by the Account settings page to manage git tokens.

async function listTokens(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  res.json(await GitBridgeTokenManager.listTokens(userId))
}

async function createToken(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  try {
    const { accessToken, token } =
      await GitBridgeTokenManager.createToken(userId)
    res.json({ accessToken, token })
  } catch (err) {
    if (err instanceof TokenLimitReachedError) {
      return res.status(409).json({ error: 'token_limit_reached' })
    }
    throw err
  }
}

async function deleteToken(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const deleted = await GitBridgeTokenManager.deleteToken(
    userId,
    req.params.token_id
  )
  res.sendStatus(deleted ? 204 : 404)
}

export default {
  listTokens: expressify(listTokens),
  createToken: expressify(createToken),
  deleteToken: expressify(deleteToken),
}
