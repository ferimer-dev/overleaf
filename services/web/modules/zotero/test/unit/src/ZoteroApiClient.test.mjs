import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const MODULE_PATH = '../../../app/src/ZoteroApiClient.mjs'

function entries(from, count) {
  return Array.from(
    { length: count },
    (_, i) => `@article{item${from + i},\n  title = {Item ${from + i}}\n}`
  ).join('\n\n')
}

// the unit test bootstrap installs chai-as-promised, which takes over
// expect(...).rejects
async function rejection(promise) {
  try {
    await promise
  } catch (err) {
    return err
  }
  throw new Error('expected a rejection')
}

function response(body, { status = 200, headers = {} } = {}) {
  return new Response(body, { status, headers })
}

describe('ZoteroApiClient', function () {
  let api, requests, handler

  beforeEach(async function () {
    vi.resetModules()
    requests = []
    vi.doMock('@overleaf/settings', () => ({
      default: {
        appName: 'Overleaf',
        zotero: {
          clientKey: 'client-key',
          clientSecret: 'client-secret',
          maxItems: 250,
        },
      },
    }))
    vi.stubGlobal('fetch', async (url, options) => {
      const request = { url: new URL(url), options }
      requests.push(request)
      return handler(request)
    })
    api = (await import(MODULE_PATH)).default
  })

  afterEach(function () {
    vi.unstubAllGlobals()
  })

  it('exports every page of a library', async function () {
    handler = ({ url }) => {
      const start = Number(url.searchParams.get('start'))
      const count = Math.min(100, 230 - start)
      return response(entries(start, count), {
        headers: { 'Total-Results': '230', 'Last-Modified-Version': '7' },
      })
    }
    const { content, version } = await api.exportLibrary(
      'key',
      { zoteroUserId: '111' },
      'biblatex'
    )
    expect(requests.map(r => r.url.searchParams.get('start'))).toEqual([
      '0',
      '100',
      '200',
    ])
    const first = requests[0]
    expect(first.url.pathname).toBe('/users/111/items/top')
    expect(first.url.searchParams.get('format')).toBe('biblatex')
    expect(first.options.headers['Zotero-API-Key']).toBe('key')
    expect(first.options.headers['Zotero-API-Version']).toBe('3')
    expect(content.match(/^@article/gm)).toHaveLength(230)
    expect(content.endsWith('\n')).toBe(true)
    expect(version).toBe('7')
  })

  it('reads group libraries', async function () {
    handler = () =>
      response(entries(0, 1), { headers: { 'Total-Results': '1' } })
    await api.exportLibrary('key', { groupId: '42' }, 'bibtex')
    expect(requests[0].url.pathname).toBe('/groups/42/items/top')
  })

  it('starts again when the library changes while paging', async function () {
    let version = 1
    handler = ({ url }) => {
      const start = Number(url.searchParams.get('start'))
      if (start === 100 && version === 1) {
        version = 2
      }
      return response(entries(start, start === 0 ? 100 : 50), {
        headers: {
          'Total-Results': '150',
          'Last-Modified-Version': String(version),
        },
      })
    }
    const { content } = await api.exportLibrary(
      'key',
      { zoteroUserId: '1' },
      'bibtex'
    )
    expect(requests).toHaveLength(4)
    expect(content.match(/^@article/gm)).toHaveLength(150)
  })

  it('refuses libraries larger than the limit', async function () {
    handler = () =>
      response(entries(0, 100), { headers: { 'Total-Results': '1000' } })
    expect(
      await rejection(api.exportLibrary('key', { zoteroUserId: '1' }, 'bibtex'))
    ).toMatchObject({ code: 'too_many_items' })
  })

  it('maps HTTP errors to error codes', async function () {
    handler = () => response('Forbidden', { status: 403 })
    expect(
      await rejection(api.exportLibrary('key', { groupId: '1' }, 'bibtex'))
    ).toMatchObject({ code: 'forbidden' })
    handler = () => response('Not found', { status: 404 })
    expect(await rejection(api.getKeyInfo('bad'))).toMatchObject({
      code: 'invalid_api_key',
    })
  })

  it('lists groups', async function () {
    handler = () =>
      response(
        JSON.stringify([
          { id: 2, data: { name: 'Zeta lab' } },
          { id: 1, data: { name: 'Alpha lab' } },
        ]),
        { headers: { 'Total-Results': '2' } }
      )
    expect(await api.listGroups('key', '111')).toEqual([
      { id: '1', name: 'Alpha lab' },
      { id: '2', name: 'Zeta lab' },
    ])
    expect(requests[0].url.pathname).toBe('/users/111/groups')
  })

  it('signs OAuth requests with HMAC-SHA1', async function () {
    handler = () =>
      response('oauth_token=tok&oauth_token_secret=sec', { status: 200 })
    const { token, tokenSecret, authorizeUrl } = await api.getRequestToken(
      'https://overleaf.test/zotero/oauth/callback'
    )
    expect(token).toBe('tok')
    expect(tokenSecret).toBe('sec')
    const authorize = new URL(authorizeUrl)
    expect(authorize.pathname).toBe('/oauth/authorize')
    expect(authorize.searchParams.get('oauth_token')).toBe('tok')
    expect(authorize.searchParams.get('write_access')).toBe('0')

    // check the signature the way a server would
    const { url, options } = requests[0]
    expect(url.toString()).toBe('https://www.zotero.org/oauth/request')
    expect(options.method).toBe('POST')
    const header = options.headers.Authorization
    expect(header.startsWith('OAuth ')).toBe(true)
    const params = Object.fromEntries(
      header
        .slice(6)
        .split(', ')
        .map(part => {
          const [, key, value] = part.match(/^([^=]+)="(.*)"$/)
          return [decodeURIComponent(key), decodeURIComponent(value)]
        })
    )
    expect(params.oauth_callback).toBe(
      'https://overleaf.test/zotero/oauth/callback'
    )
    const { oauth_signature: signature, ...signed } = params
    const enc = s =>
      encodeURIComponent(s).replace(
        /[!'()*]/g,
        c => '%' + c.charCodeAt(0).toString(16).toUpperCase()
      )
    const normalized = Object.keys(signed)
      .sort()
      .map(key => `${enc(key)}=${enc(signed[key])}`)
      .join('&')
    const base = `POST&${enc('https://www.zotero.org/oauth/request')}&${enc(normalized)}`
    const expected = crypto
      .createHmac('sha1', 'client-secret&')
      .update(base)
      .digest('base64')
    expect(signature).toBe(expected)
  })

  it('exchanges the verifier for an API key', async function () {
    handler = () =>
      response(
        'oauth_token=KEY123&oauth_token_secret=KEY123&userID=111&username=alice'
      )
    expect(await api.getAccessToken('tok', 'sec', 'verifier')).toEqual({
      apiKey: 'KEY123',
      zoteroUserId: '111',
      username: 'alice',
    })
    expect(requests[0].options.headers.Authorization).toContain(
      'oauth_verifier="verifier"'
    )
  })
})
