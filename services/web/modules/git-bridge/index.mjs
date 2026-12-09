import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { fetchNothing } from '@overleaf/fetch-utils'
import GitBridgeRouter from './app/src/GitBridgeRouter.mjs'
import GitBridgeTokenManager, {
  TOKEN_TYPE,
} from './app/src/GitBridgeTokenManager.mjs'

/**
 * Git integration for Overleaf Community Edition.
 *
 * Provides the web side of services/git-bridge: the snapshot API, git
 * authentication tokens and their management endpoints.
 *
 * @import { WebModule } from "../../types/web-module"
 */

/** @type {WebModule} */
const GitBridgeModule = {
  router: GitBridgeRouter,
  hooks: {
    promises: {
      async cleanupPersonalAccessTokens(userId, types) {
        if (!types || types.includes(TOKEN_TYPE)) {
          await GitBridgeTokenManager.deleteAllTokensForUser(userId)
        }
      },
      async projectExpired(projectId) {
        const url = Settings.apis?.gitBridge?.url
        if (!Settings.enableGitBridge || !url) return
        try {
          await fetchNothing(`${url}/api/projects/${projectId}`, {
            method: 'DELETE',
            signal: AbortSignal.timeout(30_000),
          })
        } catch (err) {
          logger.warn(
            { err, projectId },
            'git-bridge: failed to delete project repository'
          )
        }
      },
    },
  },
}

export default GitBridgeModule
