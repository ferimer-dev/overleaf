import { beforeEach, describe, expect, it, vi } from 'vitest'

const MODULE_PATH = '../../../app/src/OllamaClient.mjs'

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

async function collect(iterator) {
  const chunks = []
  for await (const event of iterator) {
    if (event.text) chunks.push(event.text)
  }
  return chunks
}

async function events(iterator) {
  const result = []
  for await (const event of iterator) result.push(event)
  return result
}

function ndjson(events, { split = false } = {}) {
  const text = events.map(e => JSON.stringify(e)).join('\n') + '\n'
  const encoder = new TextEncoder()
  // optionally cut the body in small pieces, across lines
  const pieces = split ? text.match(/[\s\S]{1,7}/g) : [text]
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const piece of pieces) controller.enqueue(encoder.encode(piece))
        controller.close()
      },
    }),
    { status: 200 }
  )
}

describe('OllamaClient', function () {
  let client, ThinkFilter, AiAssistError, requests, handler, settings

  beforeEach(async function () {
    vi.resetModules()
    requests = []
    settings = {
      ollamaUrl: 'http://ollama:11434/',
      model: 'llama3.1:8b',
      numCtx: 8192,
      requestTimeout: 5000,
    }
    vi.doMock('@overleaf/settings', () => ({
      default: { aiAssist: settings },
    }))
    vi.stubGlobal('fetch', async (url, options) => {
      const request = {
        url: new URL(url),
        options,
        body: options.body ? JSON.parse(options.body) : null,
      }
      requests.push(request)
      return handler(request)
    })
    const module = await import(MODULE_PATH)
    client = module.default
    ThinkFilter = module.ThinkFilter
    AiAssistError = (await import('../../../app/src/AiAssistErrors.mjs'))
      .AiAssistError
  })

  describe('chatStream', function () {
    it('streams the answer of the model', async function () {
      handler = () =>
        ndjson(
          [
            { message: { role: 'assistant', content: 'Hello' }, done: false },
            { message: { role: 'assistant', content: ' world' }, done: false },
            { message: { role: 'assistant', content: '' }, done: true },
          ],
          { split: true }
        )
      const chunks = await collect(
        client.chatStream({ messages: [{ role: 'user', content: 'hi' }] })
      )
      expect(chunks.join('')).to.equal('Hello world')
      expect(requests).to.have.length(1)
      const [request] = requests
      expect(request.url.href).to.equal('http://ollama:11434/api/chat')
      expect(request.options.method).to.equal('POST')
      expect(request.body).to.deep.include({
        model: 'llama3.1:8b',
        stream: true,
      })
      expect(request.body.options).to.deep.equal({ num_ctx: 8192 })
      expect(request.body).not.to.have.property('think')
      expect(request.options.headers).not.to.have.property('Authorization')
    })

    it('sends the configured options and api key', async function () {
      Object.assign(settings, {
        ollamaApiKey: 'secret',
        temperature: 0.2,
        think: false,
        keepAlive: '30m',
      })
      handler = () => ndjson([{ message: { content: 'ok' }, done: true }])
      await collect(
        client.chatStream({
          messages: [{ role: 'user', content: 'hi' }],
          model: 'qwen3:8b',
        })
      )
      const [request] = requests
      expect(request.options.headers.Authorization).to.equal('Bearer secret')
      expect(request.body).to.deep.include({
        model: 'qwen3:8b',
        think: false,
        keep_alive: '30m',
      })
      expect(request.body.options).to.deep.equal({
        num_ctx: 8192,
        temperature: 0.2,
      })
    })

    it('removes the think blocks of reasoning models', async function () {
      handler = () =>
        ndjson(
          [
            { message: { content: '<think>\nlet me' }, done: false },
            { message: { content: ' think</thi' }, done: false },
            { message: { content: 'nk>\n\nThe answer' }, done: false },
            { message: { content: ' is 42' }, done: true },
          ],
          { split: true }
        )
      const chunks = await collect(client.chatStream({ messages: [] }))
      expect(chunks.join('')).to.equal('The answer is 42')
    })

    it('fails with model_not_found when the model is not installed', async function () {
      handler = () =>
        new Response(JSON.stringify({ error: "model 'nope' not found" }), {
          status: 404,
        })
      const err = await rejection(
        collect(client.chatStream({ messages: [], model: 'nope' }))
      )
      expect(err).to.be.instanceOf(AiAssistError)
      expect(err.code).to.equal('model_not_found')
    })

    it('fails with ollama_unavailable when the server cannot be reached', async function () {
      handler = () => {
        throw new TypeError('fetch failed')
      }
      const err = await rejection(collect(client.chatStream({ messages: [] })))
      expect(err.code).to.equal('ollama_unavailable')
    })

    it('fails with ollama_error on an error in the stream', async function () {
      handler = () =>
        ndjson([
          { message: { content: 'partial' }, done: false },
          { error: 'out of memory' },
        ])
      const err = await rejection(collect(client.chatStream({ messages: [] })))
      expect(err.code).to.equal('ollama_error')
    })

    it('sends the tools and returns the tool calls of the model', async function () {
      const tools = [{ type: 'function', function: { name: 'read_file' } }]
      handler = () =>
        ndjson([
          {
            message: {
              content: '',
              tool_calls: [
                {
                  id: 'call_1',
                  function: {
                    index: 0,
                    name: 'read_file',
                    arguments: { path: 'main.tex' },
                  },
                },
                { function: { name: 'list_files', arguments: '{}' } },
              ],
            },
            done: false,
          },
          { message: { content: '' }, done: true },
        ])
      const result = await events(client.chatStream({ messages: [], tools }))
      expect(requests[0].body.tools).to.deep.equal(tools)
      expect(result).to.deep.equal([
        {
          toolCalls: [
            { name: 'read_file', arguments: { path: 'main.tex' } },
            { name: 'list_files', arguments: {} },
          ],
        },
      ])
    })
  })

  describe('supportsTools', function () {
    it('reads the capabilities of the model, once', async function () {
      handler = () =>
        new Response(JSON.stringify({ capabilities: ['completion', 'tools'] }))
      expect(await client.supportsTools('gemma4')).to.equal(true)
      expect(await client.supportsTools('gemma4')).to.equal(true)
      expect(requests).to.have.length(1)
      expect(requests[0].url.pathname).to.equal('/api/show')
      expect(requests[0].body).to.deep.equal({ model: 'gemma4' })
    })

    it('is false for models without tools', async function () {
      handler = () =>
        new Response(JSON.stringify({ capabilities: ['completion'] }))
      expect(await client.supportsTools('gemma3')).to.equal(false)
    })
  })

  describe('listModels', function () {
    it('returns the names of the installed models', async function () {
      handler = () =>
        new Response(
          JSON.stringify({
            models: [{ name: 'llama3.1:8b' }, { name: 'qwen3:8b' }],
          })
        )
      expect(await client.listModels()).to.deep.equal([
        'llama3.1:8b',
        'qwen3:8b',
      ])
      expect(requests[0].url.href).to.equal('http://ollama:11434/api/tags')
    })
  })

  describe('ThinkFilter', function () {
    it('keeps text without think blocks', function () {
      const filter = new ThinkFilter()
      expect(filter.push('a < b and <th')).to.equal('a < b and ')
      expect(filter.push('e> c')).to.equal('<the> c')
      expect(filter.flush()).to.equal('')
    })

    it('drops an unfinished think block', function () {
      const filter = new ThinkFilter()
      expect(filter.push('<think>never ends')).to.equal('')
      expect(filter.flush()).to.equal('')
    })
  })
})
