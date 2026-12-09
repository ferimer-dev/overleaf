import OError from '@overleaf/o-error'

// Errors raised by the Zotero module. `code` is sent to the browser, which
// maps it to a translated message.
export class ZoteroError extends OError {
  constructor(code, message, info) {
    super(message || code, info)
    this.code = code
  }
}

const STATUS = {
  invalid_request: 400,
  invalid_api_key: 400,
  not_linked: 403,
  forbidden: 403,
  oauth_not_configured: 404,
  not_found: 404,
  library_changing: 409,
  too_many_items: 422,
  rate_limited: 429,
  zotero_unavailable: 502,
  zotero_error: 502,
}

export function statusForCode(code) {
  return STATUS[code] || 500
}
