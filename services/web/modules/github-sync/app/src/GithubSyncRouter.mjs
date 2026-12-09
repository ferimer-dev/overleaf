import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import AuthenticationController from '../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import AuthorizationMiddleware from '../../../../app/src/Features/Authorization/AuthorizationMiddleware.mjs'
import GithubSyncController from './GithubSyncController.mjs'

export default {
  apply(webRouter) {
    if (!Settings.enableGithubSync) {
      return
    }
    logger.debug({}, 'Init github-sync router')
    const requireLogin = AuthenticationController.requireLogin()

    // Linking the user's GitHub account (OAuth)
    webRouter.get(
      '/github-sync/status',
      requireLogin,
      GithubSyncController.getUserStatus
    )
    webRouter.get(
      '/github-sync/begin-auth',
      requireLogin,
      GithubSyncController.beginAuth
    )
    webRouter.get(
      '/github-sync/callback',
      requireLogin,
      GithubSyncController.completeAuth
    )
    webRouter.post(
      '/github-sync/unlink',
      requireLogin,
      GithubSyncController.unlinkAccount
    )

    // Repositories of the linked account
    webRouter.get(
      '/github-sync/repos',
      requireLogin,
      GithubSyncController.listRepositories
    )
    webRouter.get(
      '/github-sync/orgs',
      requireLogin,
      GithubSyncController.listOrganizations
    )
    webRouter.post(
      '/github-sync/import',
      requireLogin,
      GithubSyncController.importRepository
    )

    // Project <-> repository
    webRouter.get(
      '/project/:Project_id/github-sync/status',
      requireLogin,
      AuthorizationMiddleware.ensureUserCanReadProject,
      GithubSyncController.getProjectStatus
    )
    webRouter.post(
      '/project/:Project_id/github-sync/export',
      requireLogin,
      AuthorizationMiddleware.ensureUserCanAdminProject,
      GithubSyncController.exportProject
    )
    webRouter.post(
      '/project/:Project_id/github-sync/pull',
      requireLogin,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,
      GithubSyncController.pullProject
    )
    webRouter.post(
      '/project/:Project_id/github-sync/sync',
      requireLogin,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,
      GithubSyncController.syncProject
    )
    webRouter.post(
      '/project/:Project_id/github-sync/unlink',
      requireLogin,
      AuthorizationMiddleware.ensureUserCanAdminProject,
      GithubSyncController.unlinkProject
    )
  },
}
