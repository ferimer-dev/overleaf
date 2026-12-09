import OError from '@overleaf/o-error'

// Errors raised by the AI assist module. `code` is sent to the browser, which
// maps it to a translated message.
export class AiAssistError extends OError {
  constructor(code, message, info) {
    super(message || code, info)
    this.code = code
  }
}

const STATUS = {
  invalid_request: 400,
  too_long: 413,
  rate_limited: 429,
  model_not_found: 502,
  ollama_error: 502,
  ollama_unavailable: 503,
  ollama_timeout: 504,
}

export function statusForCode(code) {
  return STATUS[code] || 500
}
