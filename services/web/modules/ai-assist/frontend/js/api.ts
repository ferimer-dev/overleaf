import { getJSON } from '@/infrastructure/fetch-json'
import getMeta from '@/utils/meta'

export type EditAction =
  | 'improve'
  | 'proofread'
  | 'shorten'
  | 'expand'
  | 'paraphrase'
  | 'formal'
  | 'simplify'
  | 'translate'
  | 'custom'
  | 'complete'
  | 'generate'

export type AnswerAction = 'explain' | 'fix_error' | 'chat'

export type AssistAction = EditAction | AnswerAction

export type GenerateKind = 'table' | 'equation' | 'figure' | 'list' | 'any'

export type ChatMessage = { role: 'user' | 'assistant'; content: string }

export type AssistRequest = {
  action: AssistAction
  text?: string
  before?: string
  after?: string
  instruction?: string
  language?: string
  generateKind?: GenerateKind
  log?: string
  file?: string
  firstLine?: number
  messages?: ChatMessage[]
  model?: string
}

export type AssistStatus = {
  enabled: boolean
  model: string
  models: string[]
}

export class AssistError extends Error {
  code: string
  constructor(code: string) {
    super(`ai-assist: ${code}`)
    this.code = code
  }
}

export function isEnabled() {
  return Boolean(getMeta('ol-ExposedSettings')?.hasAiAssistFeature)
}

let statusPromise: Promise<AssistStatus> | null = null

export function getStatus() {
  if (!statusPromise) {
    statusPromise = getJSON<AssistStatus>('/ai-assist/status').catch(err => {
      statusPromise = null
      throw err
    })
  }
  return statusPromise
}

const MODEL_KEY = 'ai-assist.model'

export function getPreferredModel(): string | undefined {
  try {
    return window.localStorage.getItem(MODEL_KEY) || undefined
  } catch {
    return undefined
  }
}

export function setPreferredModel(model: string) {
  try {
    window.localStorage.setItem(MODEL_KEY, model)
  } catch {}
}

/**
 * Runs an assistant action. `onText` receives the whole answer so far each
 * time a chunk arrives. Resolves with the complete answer.
 */
export async function runAssist(
  projectId: string,
  request: AssistRequest,
  {
    signal,
    onText,
  }: { signal?: AbortSignal; onText?: (text: string) => void } = {}
): Promise<string> {
  const model = request.model ?? getPreferredModel()
  let response: Response
  try {
    response = await fetch(`/project/${projectId}/ai-assist/run`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Csrf-Token': getMeta('ol-csrfToken'),
        Accept: 'application/x-ndjson, application/json',
      },
      body: JSON.stringify({
        ...request,
        model,
        uiLanguage: getMeta('ol-i18n')?.currentLangCode,
      }),
      signal,
    })
  } catch (err) {
    if (signal?.aborted) throw err
    throw new AssistError('network_error')
  }

  if (!response.ok) {
    let code = 'unknown'
    if (response.status === 429) code = 'rate_limited'
    try {
      code = (await response.json()).error || code
    } catch {}
    if (code === 'invalid_request' && model && request.model === undefined) {
      // the stored model may have been removed from the configuration
      try {
        window.localStorage.removeItem(MODEL_KEY)
      } catch {}
    }
    throw new AssistError(code)
  }
  if (!response.body) {
    throw new AssistError('unknown')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let answer = ''
  let done = false

  const handleLine = (line: string) => {
    if (!line.trim()) return
    const event = JSON.parse(line)
    if (event.error) throw new AssistError(event.error)
    if (typeof event.text === 'string') {
      answer += event.text
      onText?.(answer)
    }
    if (event.done) done = true
  }

  for (;;) {
    const { value, done: streamDone } = await reader.read()
    if (streamDone) break
    buffer += decoder.decode(value, { stream: true })
    let newline
    while ((newline = buffer.indexOf('\n')) !== -1) {
      handleLine(buffer.slice(0, newline))
      buffer = buffer.slice(newline + 1)
    }
  }
  handleLine(buffer + decoder.decode())
  if (!done) {
    throw new AssistError('incomplete')
  }
  return answer
}

export function errorCode(error: unknown) {
  if (error instanceof AssistError) return error.code
  return 'unknown'
}
