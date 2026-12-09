import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import AuthenticationController from '../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import { RateLimiter } from '../../../../app/src/infrastructure/RateLimiter.mjs'
import RateLimiterMiddleware from '../../../../app/src/Features/Security/RateLimiterMiddleware.mjs'
import ZoteroController from './ZoteroController.mjs'

const rateLimiters = {
  link: new RateLimiter('zotero-link', { points: 10, duration: 60 }),
}

export default {
  apply(webRouter) {
    if (!Settings.enableZotero) {
      return
    }
    logger.debug({}, 'Init zotero router')
    const requireLogin = AuthenticationController.requireLogin()

    webRouter.get('/zotero/status', requireLogin, ZoteroController.getStatus)
    webRouter.post(
      '/zotero/link-api-key',
      requireLogin,
      RateLimiterMiddleware.rateLimit(rateLimiters.link),
      ZoteroController.linkApiKey
    )
    webRouter.get(
      '/zotero/oauth/begin',
      requireLogin,
      RateLimiterMiddleware.rateLimit(rateLimiters.link),
      ZoteroController.beginOAuth
    )
    webRouter.get(
      '/zotero/oauth/callback',
      requireLogin,
      ZoteroController.completeOAuth
    )
    webRouter.post('/zotero/unlink', requireLogin, ZoteroController.unlink)
    webRouter.get('/zotero/groups', requireLogin, ZoteroController.listGroups)
  },
}
