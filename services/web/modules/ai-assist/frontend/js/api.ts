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

export type ToolCall = { name: string; arguments: Record<string, unknown> }

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; content: string; tool_name: string }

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
  tools?: boolean
  model?: string
}

export type AssistStatus = {
  enabled: boolean
  model: string
  models: string[]
  tools: boolean
  maxDocumentChars: number
}

export type AssistAnswer = {
  text: string
  toolCalls: ToolCall[]
  // whether the server offered tools to the model
  tools: boolean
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
 * time a chunk arrives. Resolves with the complete answer, and the tools that
 * the model wants to call.
 */
export async function runAssist(
  projectId: string,
  request: AssistRequest,
  {
    signal,
    onText,
  }: { signal?: AbortSignal; onText?: (text: string) => void } = {}
): Promise<AssistAnswer> {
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
  let tools = false
  const toolCalls: ToolCall[] = []

  const handleLine = (line: string) => {
    if (!line.trim()) return
    const event = JSON.parse(line)
    if (event.error) throw new AssistError(event.error)
    if (event.kind) tools = Boolean(event.tools)
    if (Array.isArray(event.tool_calls)) {
      for (const call of event.tool_calls) {
        if (call && typeof call.name === 'string') {
          toolCalls.push({ name: call.name, arguments: call.arguments || {} })
        }
      }
    }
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
  return { text: answer, toolCalls, tools }
}

export function errorCode(error: unknown) {
  if (error instanceof AssistError) return error.code
  return 'unknown'
}
