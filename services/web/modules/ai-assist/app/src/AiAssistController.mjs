import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import OllamaClient from './OllamaClient.mjs'
import { buildPrompt } from './AiAssistPrompts.mjs'
import { AiAssistError, statusForCode } from './AiAssistErrors.mjs'

function _config() {
  return Settings.aiAssist
}

function _model(requested) {
  const { model, models } = _config()
  if (!requested) return model
  if (requested === model || models.includes(requested)) return requested
  throw new AiAssistError('invalid_request', 'model not allowed')
}

function _logError(err, context) {
  if (statusForCode(err.code) >= 500) {
    logger.warn({ err, ...context }, 'ai-assist: request failed')
  }
}

async function getStatus(req, res) {
  const { model, models } = _config()
  res.json({
    enabled: true,
    model,
    models: [model, ...models.filter(m => m !== model)],
  })
}

/**
 * Lists the models installed in Ollama, for administrators to check the
 * configuration (the result is not used to pick a model).
 */
async function getHealth(req, res) {
  try {
    const installed = await OllamaClient.listModels()
    const { model } = _config()
    res.json({
      reachable: true,
      modelInstalled: installed.some(
        name => name === model || name === `${model}:latest`
      ),
    })
  } catch (err) {
    if (err instanceof AiAssistError) {
      _logError(err, {})
      return res.json({ reachable: false, error: err.code })
    }
    throw err
  }
}

/**
 * Runs an assistant action and streams the answer as NDJSON lines:
 *   {"kind": "edit"|"answer"}   first line
 *   {"text": "..."}             chunks of the answer
 *   {"done": true}              end of the answer
 *   {"error": "code"}           when it fails after the first line
 */
async function run(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const projectId = req.params.Project_id
  const { maxInputChars, maxContextChars } = _config()

  let prompt, model
  try {
    prompt = buildPrompt(req.body, { maxInputChars, maxContextChars })
    model = _model(req.body.model)
  } catch (err) {
    if (err instanceof AiAssistError) {
      return res.status(statusForCode(err.code)).json({ error: err.code })
    }
    throw err
  }

  const abortController = new AbortController()
  let finished = false
  res.on('close', () => {
    if (!finished) abortController.abort()
  })

  const stream = OllamaClient.chatStream({
    messages: prompt.messages,
    model,
    signal: abortController.signal,
  })

  // wait for the first chunk, to send HTTP errors (Ollama unreachable, model
  // not found...) with their status code
  let first
  try {
    first = await stream.next()
  } catch (err) {
    finished = true
    if (abortController.signal.aborted) return
    if (err instanceof AiAssistError) {
      _logError(err, { userId, projectId, action: req.body.action })
      return res.status(statusForCode(err.code)).json({ error: err.code })
    }
    throw err
  }

  res.status(200)
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  // nginx (server-ce) must not buffer the stream
  res.setHeader('X-Accel-Buffering', 'no')
  const send = data => {
    res.write(JSON.stringify(data) + '\n')
    res.flush?.()
  }

  send({ kind: prompt.kind })
  try {
    if (!first.done) {
      send({ text: first.value })
      for await (const text of stream) {
        send({ text })
      }
    }
    send({ done: true })
  } catch (err) {
    if (!abortController.signal.aborted) {
      const code = err instanceof AiAssistError ? err.code : 'ollama_error'
      if (err instanceof AiAssistError) {
        _logError(err, { userId, projectId, action: req.body.action })
      } else {
        logger.warn(
          { err, userId, projectId },
          'ai-assist: stream failed unexpectedly'
        )
      }
      send({ error: code })
    }
  } finally {
    finished = true
    res.end()
  }
}

export default {
  getStatus: expressify(getStatus),
  getHealth: expressify(getHealth),
  run: expressify(run),
}
