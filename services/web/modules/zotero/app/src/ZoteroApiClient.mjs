import crypto from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import Settings from '@overleaf/settings'
import { ZoteroError } from './ZoteroErrors.mjs'

// Minimal client for the Zotero Web API v3 (https://www.zotero.org/support/dev/web_api/v3)
// and the zotero.org OAuth 1.0a endpoints.

const PAGE_SIZE = 100
const MAX_RETRY_WAIT_MS = 10_000

function _config() {
  return Settings.zotero || {}
}

function apiUrl() {
  return (_config().apiUrl || 'https://api.zotero.org').replace(/\/+$/, '')
}

function webUrl() {
  return (_config().webUrl || 'https://www.zotero.org').replace(/\/+$/, '')
}

function oauthConfigured() {
  return Boolean(_config().clientKey && _config().clientSecret)
}

function _timeout() {
  return _config().requestTimeoutMs || 60_000
}

// Web API ---------------------------------------------------------------------

function _retryDelayMs(response) {
  const header =
    response.headers.get('retry-after') || response.headers.get('backoff')
  const seconds = parseInt(header, 10)
  return Number.isFinite(seconds) ? seconds * 1000 : 1000
}

/**
 * Sends a request to the Zotero Web API.
 * Resolves to the fetch Response; HTTP errors become a ZoteroError.
 */
async function request(path, { apiKey, query, accept } = {}) {
  const url = new URL(apiUrl() + path)
  for (const [key, value] of Object.entries(query || {})) {
    if (value != null) url.searchParams.set(key, String(value))
  }
  const headers = {
    'Zotero-API-Version': '3',
    'User-Agent': 'Overleaf',
  }
  if (apiKey) headers['Zotero-API-Key'] = apiKey
  if (accept) headers.Accept = accept

  for (let attempt = 0; ; attempt++) {
    let response
    try {
      response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(_timeout()),
      })
    } catch (err) {
      throw new ZoteroError('zotero_unavailable', 'Zotero request failed', {
        path,
      }).withCause(err)
    }

    if (response.ok) {
      return response
    }

    const status = response.status
    // Zotero asks clients to slow down with 429 and 503 + Retry-After
    if ((status === 429 || status === 503) && attempt < 2) {
      const delay = _retryDelayMs(response)
      if (delay <= MAX_RETRY_WAIT_MS) {
        await response.body?.cancel()
        await sleep(delay)
        continue
      }
    }

    const body = await response.text().catch(() => '')
    const info = { path, status, body: body.slice(0, 200) }
    if (status === 403) {
      throw new ZoteroError('forbidden', 'Zotero denied access', info)
    }
    if (status === 404) {
      throw new ZoteroError('not_found', 'Zotero library not found', info)
    }
    if (status === 429) {
      throw new ZoteroError('rate_limited', 'Zotero rate limit', info)
    }
    if (status >= 500) {
      throw new ZoteroError('zotero_unavailable', 'Zotero is unavailable', info)
    }
    throw new ZoteroError('zotero_error', 'Zotero request failed', info)
  }
}

/**
 * Details of an API key: { key, userID, username, access }.
 * An unknown or revoked key is reported as invalid_api_key.
 */
async function getKeyInfo(apiKey) {
  try {
    const response = await request('/keys/current', { apiKey })
    return await response.json()
  } catch (err) {
    if (
      err instanceof ZoteroError &&
      ['forbidden', 'not_found', 'zotero_error'].includes(err.code)
    ) {
      throw new ZoteroError('invalid_api_key', 'invalid Zotero API key', {
        reason: err.code,
      })
    }
    throw err
  }
}

/**
 * The groups the user is a member of, as [{ id, name }].
 */
async function listGroups(apiKey, zoteroUserId) {
  const groups = []
  for (let start = 0; ; start += PAGE_SIZE) {
    const response = await request(`/users/${zoteroUserId}/groups`, {
      apiKey,
      query: { format: 'json', limit: PAGE_SIZE, start },
    })
    const page = await response.json()
    for (const group of page) {
      groups.push({
        id: String(group.id),
        name: group.data?.name || String(group.id),
      })
    }
    const total = parseInt(response.headers.get('total-results'), 10)
    if (page.length < PAGE_SIZE || !(groups.length < total)) {
      break
    }
  }
  groups.sort((a, b) => a.name.localeCompare(b.name))
  return groups
}

function _libraryPrefix({ groupId, zoteroUserId }) {
  return groupId ? `/groups/${groupId}` : `/users/${zoteroUserId}`
}

async function _exportOnce(apiKey, library, format, maxItems) {
  const prefix = _libraryPrefix(library)
  const chunks = []
  let version = null
  let fetched = 0
  for (let start = 0; ; start += PAGE_SIZE) {
    const response = await request(`${prefix}/items/top`, {
      apiKey,
      query: {
        format,
        limit: PAGE_SIZE,
        start,
        sort: 'dateAdded',
        direction: 'asc',
      },
    })
    const pageVersion = response.headers.get('last-modified-version')
    if (version == null) {
      version = pageVersion
    } else if (pageVersion != null && pageVersion !== version) {
      // the library changed while paging through it
      return { changed: true }
    }
    const total = parseInt(response.headers.get('total-results'), 10)
    if (Number.isFinite(total) && total > maxItems) {
      throw new ZoteroError('too_many_items', 'Zotero library too large', {
        total,
        maxItems,
      })
    }
    const text = (await response.text()).trim()
    if (text) chunks.push(text)
    fetched += PAGE_SIZE
    if (Number.isFinite(total)) {
      if (fetched >= total) break
    } else {
      // no Total-Results header: stop at the first page that is not full
      const entries = text.match(/^\s*@\w+\s*\{/gm)?.length || 0
      if (entries < PAGE_SIZE) break
      if (fetched >= maxItems) {
        throw new ZoteroError('too_many_items', 'Zotero library too large', {
          maxItems,
        })
      }
    }
  }
  return { changed: false, content: chunks.join('\n\n') + '\n', version }
}

/**
 * Exports every top-level item of a library (the personal library or a
 * group) as BibTeX or BibLaTeX.
 */
async function exportLibrary(apiKey, library, format) {
  const maxItems = _config().maxItems || 20_000
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await _exportOnce(apiKey, library, format, maxItems)
    if (!result.changed) {
      return result
    }
  }
  throw new ZoteroError('library_changing', 'Zotero library keeps changing')
}

// OAuth 1.0a ------------------------------------------------------------------

function _percentEncode(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    c => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  )
}

function _signedAuthorizationHeader(method, url, params, tokenSecret = '') {
  const { clientKey, clientSecret } = _config()
  const oauthParams = {
    oauth_consumer_key: clientKey,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_version: '1.0',
    ...params,
  }
  const normalized = Object.entries(oauthParams)
    .map(([k, v]) => [_percentEncode(k), _percentEncode(v)])
    .sort(([ak, av], [bk, bv]) =>
      ak === bk ? (av < bv ? -1 : 1) : ak < bk ? -1 : 1
    )
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const baseString = [
    method.toUpperCase(),
    _percentEncode(url),
    _percentEncode(normalized),
  ].join('&')
  const signingKey = `${_percentEncode(clientSecret)}&${_percentEncode(tokenSecret)}`
  oauthParams.oauth_signature = crypto
    .createHmac('sha1', signingKey)
    .update(baseString)
    .digest('base64')
  return (
    'OAuth ' +
    Object.entries(oauthParams)
      .map(([k, v]) => `${_percentEncode(k)}="${_percentEncode(v)}"`)
      .join(', ')
  )
}

async function _oauthPost(url, params, tokenSecret) {
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: _signedAuthorizationHeader(
          'POST',
          url,
          params,
          tokenSecret
        ),
        'User-Agent': 'Overleaf',
      },
      signal: AbortSignal.timeout(_timeout()),
    })
  } catch (err) {
    throw new ZoteroError(
      'zotero_unavailable',
      'Zotero OAuth failed'
    ).withCause(err)
  }
  const body = await response.text()
  if (!response.ok) {
    throw new ZoteroError('zotero_error', 'Zotero OAuth request failed', {
      status: response.status,
      body: body.slice(0, 200),
    })
  }
  return Object.fromEntries(new URLSearchParams(body))
}

/**
 * First leg: a temporary token, and the URL the user has to visit.
 */
async function getRequestToken(callbackUrl) {
  if (!oauthConfigured()) {
    throw new ZoteroError('oauth_not_configured')
  }
  const result = await _oauthPost(`${webUrl()}/oauth/request`, {
    oauth_callback: callbackUrl,
  })
  if (!result.oauth_token || !result.oauth_token_secret) {
    throw new ZoteroError('zotero_error', 'invalid request token response')
  }
  const authorizeUrl = new URL(`${webUrl()}/oauth/authorize`)
  authorizeUrl.searchParams.set('oauth_token', result.oauth_token)
  // read-only access to the personal library and every group
  authorizeUrl.searchParams.set('library_access', '1')
  authorizeUrl.searchParams.set('notes_access', '0')
  authorizeUrl.searchParams.set('write_access', '0')
  authorizeUrl.searchParams.set('all_groups', 'read')
  if (Settings.appName) {
    authorizeUrl.searchParams.set('name', Settings.appName)
  }
  return {
    token: result.oauth_token,
    tokenSecret: result.oauth_token_secret,
    authorizeUrl: authorizeUrl.toString(),
  }
}

/**
 * Last leg: exchanges the authorized token for an API key.
 */
async function getAccessToken(token, tokenSecret, verifier) {
  const result = await _oauthPost(
    `${webUrl()}/oauth/access`,
    { oauth_token: token, oauth_verifier: verifier },
    tokenSecret
  )
  // Zotero returns the new API key as the token secret
  const apiKey = result.oauth_token_secret || result.oauth_token
  if (!apiKey) {
    throw new ZoteroError('zotero_error', 'invalid access token response')
  }
  return { apiKey, zoteroUserId: result.userID, username: result.username }
}

export default {
  apiUrl,
  webUrl,
  oauthConfigured,
  request,
  getKeyInfo,
  listGroups,
  exportLibrary,
  getRequestToken,
  getAccessToken,
  _signedAuthorizationHeader,
}
