import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import AuthenticationController from '../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import AuthorizationMiddleware from '../../../../app/src/Features/Authorization/AuthorizationMiddleware.mjs'
import { RateLimiter } from '../../../../app/src/infrastructure/RateLimiter.mjs'
import RateLimiterMiddleware from '../../../../app/src/Features/Security/RateLimiterMiddleware.mjs'
import AiAssistController from './AiAssistController.mjs'

export default {
  apply(webRouter) {
    if (!Settings.enableAiAssist) {
      return
    }
    logger.debug({}, 'Init ai-assist router')
    const requireLogin = AuthenticationController.requireLogin()
    const runRateLimiter = new RateLimiter('ai-assist-run', {
      points: Settings.aiAssist.requestsPerMinute,
      duration: 60,
    })

    webRouter.get(
      '/ai-assist/status',
      requireLogin,
      AiAssistController.getStatus
    )
    webRouter.get(
      '/ai-assist/health',
      AuthorizationMiddleware.ensureUserIsSiteAdmin,
      AiAssistController.getHealth
    )
    webRouter.post(
      '/project/:Project_id/ai-assist/run',
      requireLogin,
      AuthorizationMiddleware.ensureUserCanWriteProjectContent,
      RateLimiterMiddleware.rateLimit(runRateLimiter),
      AiAssistController.run
    )
  },
}
