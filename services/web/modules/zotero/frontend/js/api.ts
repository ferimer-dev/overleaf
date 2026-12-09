import { getJSON, postJSON, FetchError } from '@/infrastructure/fetch-json'

export type ZoteroStatus = {
  enabled: boolean
  oauth: boolean
  linked: boolean
  username: string | null
  profileUrl: string | null
}

export type ZoteroGroup = {
  id: string
  name: string
}

export type ZoteroFormat = 'bibtex' | 'biblatex'

export type ZoteroLinkedFileData = {
  provider: 'zotero'
  format?: ZoteroFormat
  group_id?: string | null
  importer_id?: string
  importedAt?: string
}

export const SETTINGS_PATH = '/user/settings#references'
export const OAUTH_PATH = '/zotero/oauth/begin'
export const UNLINK_PATH = '/zotero/unlink'
export const API_KEYS_URL = 'https://www.zotero.org/settings/keys/new'
export const HELP_URL = 'https://www.zotero.org/'

export function getStatus() {
  return getJSON<ZoteroStatus>('/zotero/status')
}

export function linkApiKey(apiKey: string) {
  return postJSON<{ linked: boolean; username: string | null }>(
    '/zotero/link-api-key',
    { body: { apiKey } }
  )
}

export function listGroups() {
  return getJSON<{ groups: ZoteroGroup[] }>('/zotero/groups')
}

/**
 * Error code sent by the backend (see ZoteroErrors.mjs)
 */
export function errorCode(error: unknown): string {
  if (error instanceof FetchError) {
    return error.data?.error || 'unknown'
  }
  return 'unknown'
}
