import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

const MODULE_PATH = '../../../app/src/AiAssistController.mjs'

class MockResponse extends EventEmitter {
  constructor() {
    super()
    this.statusCode = 200
    this.headers = {}
    this.chunks = []
    this.ended = new Promise(resolve => {
      this._resolveEnded = resolve
    })
  }

  status(code) {
    this.statusCode = code
    return this
  }

  setHeader(name, value) {
    this.headers[name.toLowerCase()] = value
  }

  json(body) {
    this.body = body
    this._resolveEnded()
  }

  write(chunk) {
    this.chunks.push(chunk)
  }

  end() {
    this._resolveEnded()
  }

  lines() {
    return this.chunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
  }
}

describe('AiAssistController', function () {
  let controller, stream, AiAssistError, calls

  beforeEach(async function () {
    vi.resetModules()
    calls = []
    vi.doMock('@overleaf/settings', () => ({
      default: {
        aiAssist: {
          model: 'llama3.1:8b',
          models: ['qwen3:8b'],
          maxInputChars: 1000,
          maxContextChars: 1000,
        },
      },
    }))
    vi.doMock(
      '../../../../../app/src/Features/Authentication/SessionManager.mjs',
      () => ({ default: { getLoggedInUserId: () => 'user-id' } })
    )
    vi.doMock('../../../app/src/OllamaClient.mjs', () => ({
      default: {
        chatStream: params => {
          calls.push(params)
          return stream(params)
        },
        supportsTools: async model => model !== 'qwen3:8b',
      },
    }))
    controller = (await import(MODULE_PATH)).default
    AiAssistError = (await import('../../../app/src/AiAssistErrors.mjs'))
      .AiAssistError
  })

  async function run(body) {
    const req = { params: { Project_id: 'project-id' }, session: {}, body }
    const res = new MockResponse()
    controller.run(req, res, err => {
      throw err
    })
    await res.ended
    return res
  }

  it('streams the answer as NDJSON', async function () {
    stream = async function* () {
      yield { text: 'Hello' }
      yield { text: ' world' }
    }
    const res = await run({ action: 'improve', text: 'hi' })
    expect(res.statusCode).to.equal(200)
    expect(res.headers['content-type']).to.contain('application/x-ndjson')
    expect(res.headers['x-accel-buffering']).to.equal('no')
    expect(res.lines()).to.deep.equal([
      { kind: 'edit', tools: false },
      { text: 'Hello' },
      { text: ' world' },
      { done: true },
    ])
    expect(calls[0].model).to.equal('llama3.1:8b')
  })

  it('offers tools in the chat and streams the tool calls', async function () {
    stream = async function* () {
      yield { text: 'Let me read it.' }
      yield { toolCalls: [{ name: 'read_file', arguments: { path: 'a.tex' } }] }
    }
    const res = await run({
      action: 'chat',
      tools: true,
      messages: [{ role: 'user', content: 'fix a.tex' }],
    })
    expect(calls[0].tools.map(t => t.function.name)).to.include('edit_file')
    expect(res.lines()).to.deep.equal([
      { kind: 'answer', tools: true },
      { text: 'Let me read it.' },
      { tool_calls: [{ name: 'read_file', arguments: { path: 'a.tex' } }] },
      { done: true },
    ])
  })

  it('does not offer tools to models without them', async function () {
    stream = async function* () {
      yield { text: 'ok' }
    }
    const res = await run({
      action: 'chat',
      tools: true,
      model: 'qwen3:8b',
      messages: [{ role: 'user', content: 'hi' }],
    })
    expect(calls[0].tools).to.equal(undefined)
    expect(res.lines()[0]).to.deep.equal({ kind: 'answer', tools: false })
  })

  it('uses an allowed model chosen by the user', async function () {
    stream = async function* () {
      yield { text: 'ok' }
    }
    await run({ action: 'improve', text: 'hi', model: 'qwen3:8b' })
    expect(calls[0].model).to.equal('qwen3:8b')
  })

  it('rejects models that are not allowed', async function () {
    const res = await run({ action: 'improve', text: 'hi', model: 'other' })
    expect(res.statusCode).to.equal(400)
    expect(res.body).to.deep.equal({ error: 'invalid_request' })
    expect(calls).to.have.length(0)
  })

  it('rejects invalid requests', async function () {
    const res = await run({ action: 'improve' })
    expect(res.statusCode).to.equal(400)
  })

  it('sends an HTTP error when Ollama fails before answering', async function () {
    stream = async function* () {
      throw new AiAssistError('ollama_unavailable')
    }
    const res = await run({ action: 'improve', text: 'hi' })
    expect(res.statusCode).to.equal(503)
    expect(res.body).to.deep.equal({ error: 'ollama_unavailable' })
  })

  it('sends the error in the stream when Ollama fails while answering', async function () {
    stream = async function* () {
      yield { text: 'partial' }
      throw new AiAssistError('ollama_error')
    }
    const res = await run({ action: 'improve', text: 'hi' })
    expect(res.statusCode).to.equal(200)
    expect(res.lines()).to.deep.equal([
      { kind: 'edit', tools: false },
      { text: 'partial' },
      { error: 'ollama_error' },
    ])
  })

  it('stops the request to Ollama when the browser disconnects', async function () {
    let signal
    stream = async function* (params) {
      signal = params.signal
      yield { text: 'first' }
      await new Promise(resolve => signal.addEventListener('abort', resolve))
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    }
    const req = {
      params: { Project_id: 'project-id' },
      session: {},
      body: { action: 'improve', text: 'hi' },
    }
    const res = new MockResponse()
    controller.run(req, res, err => {
      throw err
    })
    await vi.waitFor(() => expect(res.chunks.length).to.be.at.least(2))
    res.emit('close')
    await res.ended
    expect(signal.aborted).to.equal(true)
    expect(res.lines()).to.deep.equal([
      { kind: 'edit', tools: false },
      { text: 'first' },
    ])
  })
})
