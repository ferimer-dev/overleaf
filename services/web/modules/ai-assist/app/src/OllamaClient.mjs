import Settings from '@overleaf/settings'
import { AiAssistError } from './AiAssistErrors.mjs'

/**
 * Minimal client for the Ollama HTTP API (https://github.com/ollama/ollama/blob/main/docs/api.md)
 */

function _config() {
  return Settings.aiAssist || {}
}

function _url(path) {
  return `${_config().ollamaUrl.replace(/\/+$/, '')}${path}`
}

function _headers() {
  const headers = { 'Content-Type': 'application/json' }
  if (_config().ollamaApiKey) {
    headers.Authorization = `Bearer ${_config().ollamaApiKey}`
  }
  return headers
}

function _signal(signal, timeout) {
  const signals = [AbortSignal.timeout(timeout)]
  if (signal) signals.push(signal)
  return AbortSignal.any(signals)
}

async function _request(path, { method = 'GET', body, signal, timeout }) {
  let response
  try {
    response = await fetch(_url(path), {
      method,
      headers: _headers(),
      body: body ? JSON.stringify(body) : undefined,
      signal: _signal(signal, timeout || _config().requestTimeout || 300000),
    })
  } catch (err) {
    if (signal?.aborted) throw err
    if (err.name === 'TimeoutError') {
      throw new AiAssistError('ollama_timeout', 'ollama request timed out')
    }
    throw new AiAssistError('ollama_unavailable', 'cannot reach ollama', {
      cause: err.message,
    })
  }
  if (!response.ok) {
    let message = ''
    try {
      message = (await response.json()).error || ''
    } catch {}
    if (response.status === 404 && /model/i.test(message)) {
      throw new AiAssistError('model_not_found', message, {
        status: response.status,
      })
    }
    throw new AiAssistError('ollama_error', message || 'ollama error', {
      status: response.status,
    })
  }
  return response
}

/**
 * Removes <think>...</think> blocks, which reasoning models (deepseek-r1,
 * qwen3...) write in their answer, even when they are split between chunks.
 */
export class ThinkFilter {
  constructor() {
    this.buffer = ''
    this.thinking = false
    this.started = false
  }

  push(text) {
    this.buffer += text
    let out = ''
    for (;;) {
      if (this.thinking) {
        const end = this.buffer.indexOf('</think>')
        if (end === -1) {
          // keep a possible partial closing tag
          this.buffer = this.buffer.slice(-('</think>'.length - 1))
          return this._emit(out)
        }
        this.buffer = this.buffer.slice(end + '</think>'.length)
        this.thinking = false
        continue
      }
      const start = this.buffer.indexOf('<think>')
      if (start !== -1) {
        out += this.buffer.slice(0, start)
        this.buffer = this.buffer.slice(start + '<think>'.length)
        this.thinking = true
        continue
      }
      // keep a possible partial opening tag at the end
      const partial = _partialSuffix(this.buffer, '<think>')
      out += this.buffer.slice(0, this.buffer.length - partial)
      this.buffer = this.buffer.slice(this.buffer.length - partial)
      return this._emit(out)
    }
  }

  flush() {
    const rest = this.thinking ? '' : this.buffer
    this.buffer = ''
    return this._emit(rest)
  }

  _emit(text) {
    if (!this.started) {
      // the answer usually starts with blank lines after a think block
      text = text.replace(/^\s+/, '')
      if (text) this.started = true
    }
    return text
  }
}

function _partialSuffix(text, tag) {
  for (let len = Math.min(tag.length - 1, text.length); len > 0; len--) {
    if (text.endsWith(tag.slice(0, len))) return len
  }
  return 0
}

async function* _ndjson(body) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    let newline
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line) yield JSON.parse(line)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) yield JSON.parse(buffer)
}

/**
 * Streams the answer of the model, as events:
 *   {text: string}           chunks of the answer
 *   {toolCalls: Array<{name: string, arguments: Object}>}
 *
 * @param {Object} params
 * @param {Array<Object>} params.messages Ollama chat messages
 * @param {string} [params.model]
 * @param {AbortSignal} [params.signal]
 * @param {Object} [params.options] Ollama model options (temperature...)
 * @param {Array<Object>} [params.tools] tool definitions (function calling)
 */
async function* chatStream({ messages, model, signal, options = {}, tools }) {
  const config = _config()
  const body = {
    model: model || config.model,
    messages,
    stream: true,
    options: {
      ...(config.numCtx ? { num_ctx: config.numCtx } : {}),
      ...(config.temperature != null
        ? { temperature: config.temperature }
        : {}),
      ...options,
    },
  }
  if (tools?.length) body.tools = tools
  if (config.think != null) body.think = config.think
  if (config.keepAlive) body.keep_alive = config.keepAlive

  const response = await _request('/api/chat', {
    method: 'POST',
    body,
    signal,
  })
  const filter = new ThinkFilter()
  for await (const event of _ndjson(response.body)) {
    if (event.error) {
      throw new AiAssistError('ollama_error', event.error)
    }
    const text = filter.push(event.message?.content || '')
    if (text) yield { text }
    const toolCalls = event.message?.tool_calls
    if (Array.isArray(toolCalls) && toolCalls.length > 0) {
      yield {
        toolCalls: toolCalls.map(call => ({
          name: call.function?.name,
          arguments: _arguments(call.function?.arguments),
        })),
      }
    }
    if (event.done) break
  }
  const rest = filter.flush()
  if (rest) yield { text: rest }
}

function _arguments(value) {
  if (typeof value === 'string') {
    // some models send the arguments as a JSON string
    try {
      return JSON.parse(value)
    } catch {
      return {}
    }
  }
  return value && typeof value === 'object' ? value : {}
}

/**
 * Names of the models installed in the Ollama server.
 */
async function listModels({ signal } = {}) {
  const response = await _request('/api/tags', { signal, timeout: 10000 })
  const { models = [] } = await response.json()
  return models.map(m => m.name)
}

const CAPABILITIES_TTL = 10 * 60 * 1000
const capabilitiesCache = new Map()

/**
 * Capabilities of a model ('completion', 'tools', 'thinking'...), cached.
 */
async function getCapabilities(model, { signal } = {}) {
  const name = model || _config().model
  const cached = capabilitiesCache.get(name)
  if (cached && cached.expires > Date.now()) {
    return cached.capabilities
  }
  const response = await _request('/api/show', {
    method: 'POST',
    body: { model: name },
    signal,
    timeout: 10000,
  })
  const { capabilities = [] } = await response.json()
  capabilitiesCache.set(name, {
    capabilities,
    expires: Date.now() + CAPABILITIES_TTL,
  })
  return capabilities
}

async function supportsTools(model, options) {
  try {
    return (await getCapabilities(model, options)).includes('tools')
  } catch (err) {
    if (err instanceof AiAssistError && err.code !== 'model_not_found') {
      // older Ollama versions do not report capabilities: try with tools
      return true
    }
    throw err
  }
}

export default { chatStream, listModels, getCapabilities, supportsTools }
