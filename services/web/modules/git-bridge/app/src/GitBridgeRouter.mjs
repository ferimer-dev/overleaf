import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import AuthenticationController from '../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import GitBridgeApiController from './GitBridgeApiController.mjs'
import GitBridgeTokenController from './GitBridgeTokenController.mjs'

export default {
  apply(webRouter, privateApiRouter, publicApiRouter) {
    if (!Settings.enableGitBridge) {
      return
    }
    logger.debug({}, 'Init git-bridge router')

    // Used by services/git-bridge to validate tokens
    publicApiRouter.get('/oauth/token/info', GitBridgeApiController.tokenInfo)

    // Snapshot API used by services/git-bridge
    publicApiRouter.get(
      '/api/v0/docs/:project_id',
      GitBridgeApiController.requireToken,
      GitBridgeApiController.getDoc
    )
    publicApiRouter.get(
      '/api/v0/docs/:project_id/saved_vers',
      GitBridgeApiController.requireToken,
      GitBridgeApiController.getSavedVers
    )
    publicApiRouter.get(
      '/api/v0/docs/:project_id/snapshots/:version',
      GitBridgeApiController.requireToken,
      GitBridgeApiController.getSnapshot
    )
    publicApiRouter.post(
      '/api/v0/docs/:project_id/snapshots',
      GitBridgeApiController.requireToken,
      GitBridgeApiController.postSnapshot
    )
    // Authenticated with a signed token in the query string
    publicApiRouter.get(
      '/api/v0/docs/:project_id/blobs/:hash',
      GitBridgeApiController.getBlob
    )

    // Token management from the Account settings page
    webRouter.get(
      '/git-bridge/personal-access-tokens',
      AuthenticationController.requireLogin(),
      GitBridgeTokenController.listTokens
    )
    webRouter.post(
      '/git-bridge/personal-access-tokens',
      AuthenticationController.requireLogin(),
      GitBridgeTokenController.createToken
    )
    webRouter.delete(
      '/git-bridge/personal-access-tokens/:token_id',
      AuthenticationController.requireLogin(),
      GitBridgeTokenController.deleteToken
    )
  },
}
