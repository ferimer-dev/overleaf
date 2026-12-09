import OError from '@overleaf/o-error'

/**
 * Error with a stable `code` that is sent to the frontend, which shows a
 * translated message for it.
 */
export class GithubSyncError extends OError {
  constructor(code, message, info = {}) {
    super(message || code, info)
    this.code = code
  }
}

const STATUS_BY_CODE = {
  not_enabled: 404,
  not_linked: 403,
  credentials_expired: 403,
  workflow_files: 403,
  oauth_failed: 400,
  invalid_request: 400,
  invalid_repository_name: 400,
  repository_exists: 409,
  project_already_linked: 409,
  project_not_linked: 409,
  remote_changed: 409,
  base_commit_missing: 409,
  sync_in_progress: 409,
  not_found: 404,
  empty_repository: 422,
  too_many_files: 422,
  rate_limited: 429,
  github_unavailable: 502,
  github_error: 502,
}

export function statusForCode(code) {
  return STATUS_BY_CODE[code] || 500
}
