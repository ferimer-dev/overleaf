import AiAssistRouter from './app/src/AiAssistRouter.mjs'

/**
 * AI writing assistant for Overleaf Community Edition, backed by a local
 * Ollama server.
 *
 * @import { WebModule } from "../../types/web-module"
 */

/** @type {WebModule} */
const AiAssistModule = {
  router: AiAssistRouter,
}

export default AiAssistModule
