import {
  FormEvent,
  KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'
import OLButton from '@/shared/components/ol/ol-button'
import OLIconButton from '@/shared/components/ol/ol-icon-button'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import {
  AssistRequest,
  AssistStatus,
  ChatMessage,
  GenerateKind,
  ToolCall,
  getStatus,
} from '../api'
import { getSelectionInfo, insertText } from '../editor-bridge'
import { useAssistRun } from '../hooks/use-assist-run'
import { Proposal, useAgentTools } from '../hooks/use-agent-tools'
import { cleanEditAnswer } from '../util'
import AiAnswer from './ai-answer'
import AiError from './ai-error'
import AiModelSelect from './ai-model-select'
import AiToolItem, { ToolStatus } from './ai-tool-item'
import '../../stylesheets/ai-assist.scss'

type Mode = 'chat' | 'complete' | `generate-${GenerateKind}`

const MODES: { mode: Mode; label: string }[] = [
  { mode: 'chat', label: 'ai_assist_mode_chat' },
  { mode: 'generate-table', label: 'ai_assist_mode_table' },
  { mode: 'generate-equation', label: 'ai_assist_mode_equation' },
  { mode: 'generate-figure', label: 'ai_assist_mode_figure' },
  { mode: 'generate-any', label: 'ai_assist_mode_code' },
  { mode: 'complete', label: 'ai_assist_mode_complete' },
]

const CONTEXT_CHARS = 6000
const DEFAULT_DOCUMENT_CHARS = 60000
// conversation sent to the model (the oldest messages are left out)
const MAX_HISTORY_CHARS = 100000
// results of tools of previous questions are shortened to this size
const OLD_TOOL_RESULT_CHARS = 1500
// model calls for one question of the user
const MAX_STEPS = 25

const AUTO_APPLY_KEY = 'ai-assist.auto-apply'

type Item =
  | { id: number; type: 'user'; text: string }
  | { id: number; type: 'assistant'; text: string; insertable?: boolean }
  | { id: number; type: 'error'; code: string }
  | { id: number; type: 'notice'; text: string }
  | {
      id: number
      type: 'tool'
      call: ToolCall
      status: ToolStatus
      detail?: string
      proposal?: Proposal
    }

type NewItem = Item extends infer I
  ? I extends Item
    ? Omit<I, 'id'>
    : never
  : never

let nextId = 1

function messageSize(message: ChatMessage) {
  return (
    message.content.length +
    (message.role === 'assistant' && message.tool_calls
      ? JSON.stringify(message.tool_calls).length
      : 0)
  )
}

/**
 * Shortens the results of tools of previous questions, and leaves out the
 * oldest messages when the conversation is too long.
 */
function compactHistory(messages: ChatMessage[], currentStart: number) {
  const compacted = messages.map((message, i) =>
    i < currentStart &&
    message.role === 'tool' &&
    message.content.length > OLD_TOOL_RESULT_CHARS
      ? {
          ...message,
          content:
            message.content.slice(0, OLD_TOOL_RESULT_CHARS) +
            '\n[Shortened: call the tool again to see all of it.]',
        }
      : message
  )
  let total = compacted.reduce((sum, m) => sum + messageSize(m), 0)
  let start = 0
  while (total > MAX_HISTORY_CHARS && start < compacted.length - 1) {
    total -= messageSize(compacted[start])
    start++
  }
  // the conversation must start with a question of the user
  while (start < compacted.length - 1 && compacted[start].role !== 'user') {
    start++
  }
  return compacted.slice(start)
}

function loadAutoApply() {
  try {
    return window.localStorage.getItem(AUTO_APPLY_KEY) === 'true'
  } catch {
    return false
  }
}

export default function AiChatPanel() {
  const { t } = useTranslation()
  const { openDocName } = useEditorOpenDocContext()
  const permissions = usePermissionsContext()
  const { state, run, stop: stopRun, reset } = useAssistRun()
  const [items, setItems] = useState<Item[]>([])
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<Mode>('chat')
  const [useContext, setUseContext] = useState(true)
  const [autoApply, setAutoApply] = useState(loadAutoApply)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<AssistStatus | null>(null)
  const conversationRef = useRef<ChatMessage[]>([])
  const stoppedRef = useRef(false)
  const autoApplyRef = useRef(autoApply)
  autoApplyRef.current = autoApply
  // resolves the change waiting for the decision of the user
  const decisionRef = useRef<((accept: boolean) => void) | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const canEdit = permissions.write
  const toolsEnabled = canEdit && status?.tools !== false

  useEffect(() => {
    getStatus().then(setStatus, () => {})
  }, [])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [items, state.text])

  const addItem = useCallback((item: NewItem) => {
    const id = nextId++
    setItems(items => [...items, { ...item, id } as Item])
    return id
  }, [])

  const updateItem = useCallback((id: number, changes: Partial<Item>) => {
    setItems(items =>
      items.map(item =>
        item.id === id ? ({ ...item, ...changes } as Item) : item
      )
    )
  }, [])

  // the tool item that is asking for confirmation
  const pendingItemRef = useRef<number | null>(null)

  const confirm = useCallback(
    (proposal: Proposal) => {
      const id = pendingItemRef.current
      if (autoApplyRef.current || id === null) {
        if (id !== null) updateItem(id, { proposal })
        return Promise.resolve(true)
      }
      updateItem(id, { status: 'pending', proposal })
      return new Promise<boolean>(resolve => {
        decisionRef.current = accept => {
          decisionRef.current = null
          updateItem(id, { status: 'running' })
          resolve(accept)
        }
      })
    },
    [updateItem]
  )

  const runTool = useAgentTools(confirm)

  const stop = useCallback(() => {
    stoppedRef.current = true
    decisionRef.current?.(false)
    stopRun()
  }, [stopRun])

  const documentContext = useCallback(
    (chars: number) => {
      const selection = useContext ? getSelectionInfo(null, chars) : null
      return selection
        ? {
            before: selection.before,
            after: selection.after,
            text: selection.text || undefined,
            file: openDocName ?? undefined,
          }
        : null
    },
    [useContext, openDocName]
  )

  const chat = useCallback(
    async (content: string) => {
      addItem({ type: 'user', text: content })
      const start = conversationRef.current.length
      let conversation: ChatMessage[] = [
        ...conversationRef.current,
        { role: 'user', content },
      ]
      let step = 0
      for (; step < MAX_STEPS && !stoppedRef.current; step++) {
        const context = documentContext(
          status?.maxDocumentChars ?? DEFAULT_DOCUMENT_CHARS
        )
        const result = await run({
          action: 'chat',
          messages: compactHistory(conversation, start),
          tools: toolsEnabled,
          ...context,
        })
        reset()
        if (result.text.trim()) {
          // with tools the model edits the project itself
          addItem({
            type: 'assistant',
            text: result.text,
            insertable: !result.tools,
          })
        }
        if (result.error) {
          addItem({ type: 'error', code: result.error })
          break
        }
        const toolCalls = result.tools ? result.toolCalls : []
        conversation = [
          ...conversation,
          {
            role: 'assistant',
            content: result.text,
            ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
          },
        ]
        if (result.aborted || toolCalls.length === 0) break

        for (const call of toolCalls) {
          let output: string
          if (stoppedRef.current) {
            output = 'Error: the user stopped the assistant.'
          } else {
            const id = addItem({ type: 'tool', call, status: 'running' })
            pendingItemRef.current = id
            const toolResult = await runTool(call)
            pendingItemRef.current = null
            updateItem(id, {
              status:
                toolResult.summary === 'rejected'
                  ? 'rejected'
                  : toolResult.ok
                    ? 'done'
                    : 'error',
              detail: toolResult.ok ? undefined : toolResult.content,
            })
            output = toolResult.content
          }
          conversation = [
            ...conversation,
            { role: 'tool', tool_name: call.name, content: output },
          ]
        }
      }
      if (step >= MAX_STEPS) {
        addItem({ type: 'notice', text: t('ai_assist_too_many_steps') })
      }
      const last = conversation.at(-1)?.role
      if (last === 'assistant') {
        conversationRef.current = conversation
      } else if (last === 'tool') {
        // stopped after running tools: keep what they did
        conversationRef.current = [
          ...conversation,
          { role: 'assistant', content: '(Stopped by the user.)' },
        ]
      }
      // otherwise the question failed: it is left out of the conversation
    },
    [
      addItem,
      updateItem,
      documentContext,
      status,
      run,
      reset,
      runTool,
      toolsEnabled,
      t,
    ]
  )

  const generate = useCallback(
    async (content: string) => {
      const context = documentContext(CONTEXT_CHARS)
      let request: AssistRequest
      let label: string
      if (mode === 'complete') {
        if (!context) {
          addItem({ type: 'error', code: 'no_editor' })
          return
        }
        request = { action: 'complete', ...context, text: undefined }
        label = t('ai_assist_mode_complete')
      } else {
        request = {
          action: 'generate',
          generateKind: mode.replace('generate-', '') as GenerateKind,
          instruction: content,
          before: context?.before.slice(-2000),
          after: context?.after.slice(0, 2000),
        }
        label = `${t(MODES.find(m => m.mode === mode)!.label)}: ${content}`
      }
      addItem({ type: 'user', text: label })
      const result = await run(request)
      reset()
      if (result.error) {
        addItem({ type: 'error', code: result.error })
        return
      }
      const code = cleanEditAnswer(result.text)
      if (code) {
        const answer = '```latex\n' + code + '\n```'
        addItem({ type: 'assistant', text: answer, insertable: true })
        // so that the chat can refer to it
        conversationRef.current = [
          ...conversationRef.current,
          { role: 'user', content: label },
          { role: 'assistant', content: answer },
        ]
      }
    },
    [mode, documentContext, addItem, run, reset, t]
  )

  const send = useCallback(async () => {
    const content = input.trim()
    if (busy || (!content && mode !== 'complete')) return
    setInput('')
    setBusy(true)
    stoppedRef.current = false
    try {
      if (mode === 'chat') {
        await chat(content)
      } else {
        await generate(content)
      }
    } finally {
      setBusy(false)
    }
  }, [input, busy, mode, chat, generate])

  const handleSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault()
      send()
    },
    [send]
  )

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.nativeEvent.isComposing
      ) {
        event.preventDefault()
        send()
      }
    },
    [send]
  )

  const handleClear = useCallback(() => {
    stop()
    setItems([])
    conversationRef.current = []
  }, [stop])

  const handleAutoApply = useCallback((value: boolean) => {
    setAutoApply(value)
    try {
      window.localStorage.setItem(AUTO_APPLY_KEY, String(value))
    } catch {}
  }, [])

  const codeActions = canEdit
    ? [
        {
          label: t('ai_assist_insert_at_cursor'),
          icon: 'input',
          onClick: (code: string) => insertText(code.replace(/\n$/, '')),
        },
      ]
    : []

  const running = state.status === 'running'

  return (
    <div className="ai-assist-panel">
      <RailPanelHeader
        title={t('ai_assist_title')}
        actions={
          <OLTooltip
            id="ai-assist-new-chat"
            description={t('ai_assist_new_conversation')}
            overlayProps={{ placement: 'bottom' }}
          >
            <OLIconButton
              onClick={handleClear}
              className="rail-panel-header-button-subdued"
              icon="add_comment"
              accessibilityLabel={t('ai_assist_new_conversation')}
            />
          </OLTooltip>
        }
      />
      <div className="ai-assist-messages" ref={listRef} aria-live="polite">
        {items.length === 0 && !busy && (
          <div className="ai-assist-empty">
            <p>
              {t(
                toolsEnabled ? 'ai_assist_welcome_tools' : 'ai_assist_welcome'
              )}
            </p>
            <p className="ai-assist-disclaimer">{t('ai_assist_disclaimer')}</p>
          </div>
        )}
        {items.map(item => {
          switch (item.type) {
            case 'user':
              return (
                <div
                  key={item.id}
                  className="ai-assist-message ai-assist-message-user"
                >
                  <div className="ai-assist-answer-text">{item.text}</div>
                </div>
              )
            case 'assistant':
              return (
                <div
                  key={item.id}
                  className="ai-assist-message ai-assist-message-assistant"
                >
                  <AiAnswer
                    answer={item.text}
                    codeActions={item.insertable ? codeActions : []}
                  />
                </div>
              )
            case 'tool':
              return (
                <AiToolItem
                  key={item.id}
                  call={item.call}
                  status={item.status}
                  detail={item.detail}
                  proposal={item.proposal}
                  onDecision={
                    item.status === 'pending'
                      ? accept => decisionRef.current?.(accept)
                      : undefined
                  }
                />
              )
            case 'notice':
              return (
                <div key={item.id} className="ai-assist-waiting">
                  {item.text}
                </div>
              )
            case 'error':
              return (
                <div key={item.id} className="ai-assist-message">
                  <AiError code={item.code} />
                </div>
              )
            default:
              return null
          }
        })}
        {running && (
          <div className="ai-assist-message ai-assist-message-assistant">
            {state.text ? (
              <AiAnswer
                answer={
                  state.request?.action === 'chat'
                    ? state.text
                    : '```latex\n' + state.text
                }
                streaming
              />
            ) : (
              <div className="ai-assist-waiting">{t('ai_assist_thinking')}</div>
            )}
          </div>
        )}
      </div>
      <form className="ai-assist-composer" onSubmit={handleSubmit}>
        <div className="ai-assist-composer-options">
          <OLFormSelect
            size="sm"
            aria-label={t('ai_assist_mode')}
            value={mode}
            onChange={e => setMode(e.target.value as Mode)}
          >
            {MODES.map(({ mode, label }) => (
              <option key={mode} value={mode}>
                {t(label)}
              </option>
            ))}
          </OLFormSelect>
          <AiModelSelect />
        </div>
        {mode !== 'complete' && (
          <textarea
            className="form-control ai-assist-input"
            rows={3}
            value={input}
            maxLength={8000}
            placeholder={t(
              mode === 'chat'
                ? 'ai_assist_chat_placeholder'
                : 'ai_assist_generate_placeholder'
            )}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        )}
        <div className="ai-assist-composer-checks">
          <OLFormCheckbox
            id="ai-assist-use-context"
            label={t('ai_assist_use_document')}
            checked={useContext}
            onChange={e => setUseContext(e.target.checked)}
          />
          {mode === 'chat' && toolsEnabled && (
            <OLFormCheckbox
              id="ai-assist-auto-apply"
              label={t('ai_assist_auto_apply')}
              checked={autoApply}
              onChange={e => handleAutoApply(e.target.checked)}
            />
          )}
        </div>
        <div className="ai-assist-composer-actions">
          {busy ? (
            <OLButton
              variant="secondary"
              size="sm"
              leadingIcon="stop"
              onClick={stop}
            >
              {t('stop')}
            </OLButton>
          ) : (
            <OLButton
              type="submit"
              variant="primary"
              size="sm"
              leadingIcon={mode === 'complete' ? 'edit_note' : 'send'}
              disabled={mode !== 'complete' && !input.trim()}
            >
              {mode === 'complete' ? t('ai_assist_continue') : t('send')}
            </OLButton>
          )}
        </div>
      </form>
    </div>
  )
}
