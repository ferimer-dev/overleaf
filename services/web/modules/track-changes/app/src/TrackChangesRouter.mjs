import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import AuthenticationController from '../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import AuthorizationMiddleware from '../../../../app/src/Features/Authorization/AuthorizationMiddleware.mjs'
import { RateLimiter } from '../../../../app/src/infrastructure/RateLimiter.mjs'
import RateLimiterMiddleware from '../../../../app/src/Features/Security/RateLimiterMiddleware.mjs'
import TrackChangesController from './TrackChangesController.mjs'

const rateLimiters = {
  comment: new RateLimiter('track-changes-comment', {
    points: 60,
    duration: 60,
  }),
}

export default {
  apply(webRouter) {
    if (Settings.trackChanges?.enabled === false) {
      return
    }
    logger.debug({}, 'Init track-changes router')

    const {
      blockRestrictedUserFromProject: blockRestricted,
      ensureUserCanReadProject: canRead,
      ensureUserCanWriteProjectContent: canWrite,
      ensureUserCanWriteOrReviewProjectContent: canReview,
      ensureUserCanDeleteOrResolveThread: canResolve,
    } = AuthorizationMiddleware
    const requireLogin = AuthenticationController.requireLogin()
    const commentRateLimit = RateLimiterMiddleware.rateLimit(
      rateLimiters.comment
    )

    // review panel data
    webRouter.get(
      '/project/:project_id/threads',
      blockRestricted,
      canRead,
      TrackChangesController.getThreads
    )
    webRouter.get(
      '/project/:project_id/ranges',
      blockRestricted,
      canRead,
      TrackChangesController.getRanges
    )
    webRouter.get(
      '/project/:project_id/changes/users',
      blockRestricted,
      canRead,
      TrackChangesController.getChangesUsers
    )

    // track changes
    webRouter.post(
      '/project/:project_id/track_changes',
      requireLogin,
      canWrite,
      TrackChangesController.setTrackChanges
    )
    webRouter.post(
      '/project/:project_id/doc/:doc_id/changes/accept',
      requireLogin,
      canWrite,
      TrackChangesController.acceptChanges
    )

    // comments
    webRouter.post(
      '/project/:project_id/thread/:thread_id/messages',
      requireLogin,
      canReview,
      commentRateLimit,
      TrackChangesController.sendComment
    )
    webRouter.post(
      '/project/:project_id/thread/:thread_id/messages/:message_id/edit',
      requireLogin,
      canReview,
      commentRateLimit,
      TrackChangesController.editMessage
    )
    webRouter.delete(
      '/project/:project_id/thread/:thread_id/messages/:message_id',
      requireLogin,
      canWrite,
      TrackChangesController.deleteMessage
    )
    webRouter.delete(
      '/project/:project_id/thread/:thread_id/own-messages/:message_id',
      requireLogin,
      canReview,
      TrackChangesController.deleteOwnMessage
    )
    webRouter.post(
      '/project/:project_id/doc/:doc_id/thread/:thread_id/resolve',
      requireLogin,
      canResolve,
      TrackChangesController.resolveThread
    )
    webRouter.post(
      '/project/:project_id/doc/:doc_id/thread/:thread_id/reopen',
      requireLogin,
      canReview,
      TrackChangesController.reopenThread
    )
    webRouter.delete(
      '/project/:project_id/doc/:doc_id/thread/:thread_id',
      requireLogin,
      canResolve,
      TrackChangesController.deleteThread
    )
  },
}
