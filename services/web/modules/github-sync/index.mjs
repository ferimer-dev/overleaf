import logger from '@overleaf/logger'
import GithubSyncRouter from './app/src/GithubSyncRouter.mjs'
import GithubSyncStore from './app/src/GithubSyncStore.mjs'

/**
 * GitHub synchronisation for Overleaf Community Edition.
 *
 * Users link their GitHub account (OAuth App), then they can export a
 * project to a new repository, import a repository as a new project, and
 * sync linked projects in both directions.
 *
 * @import { WebModule } from "../../types/web-module"
 */

async function _removeCredentials(userId) {
  try {
    await GithubSyncStore.deleteUserCredentials(userId)
  } catch (err) {
    logger.warn({ err, userId }, 'github-sync: failed to remove credentials')
  }
}

/** @type {WebModule} */
const GithubSyncModule = {
  router: GithubSyncRouter,
  hooks: {
    promises: {
      // the user lost the github feature
      async removeGithub(userId) {
        await _removeCredentials(userId)
      },
      async deleteUser(userId) {
        await _removeCredentials(userId)
      },
      async projectExpired(projectId) {
        try {
          await GithubSyncStore.deleteProjectState(projectId)
        } catch (err) {
          logger.warn(
            { err, projectId },
            'github-sync: failed to remove project state'
          )
        }
      },
    },
  },
}

export default GithubSyncModule
