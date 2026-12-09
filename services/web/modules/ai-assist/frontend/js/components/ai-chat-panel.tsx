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
import { AssistRequest, ChatMessage, GenerateKind } from '../api'
import { getSelectionInfo, insertText } from '../editor-bridge'
import { useAssistRun } from '../hooks/use-assist-run'
import { cleanEditAnswer } from '../util'
import AiAnswer from './ai-answer'
import AiError from './ai-error'
import AiModelSelect from './ai-model-select'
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
// conversation sent to the model (the oldest messages are left out)
const MAX_HISTORY_CHARS = 16000

type Entry = ChatMessage & { error?: string }

function trimHistory(messages: ChatMessage[]) {
  const result: ChatMessage[] = []
  let total = 0
  for (const message of [...messages].reverse()) {
    total += message.content.length
    if (total > MAX_HISTORY_CHARS && result.length > 0) break
    result.unshift(message)
  }
  // the conversation must start with a user message
  while (result.length > 1 && result[0].role !== 'user') result.shift()
  return result
}

export default function AiChatPanel() {
  const { t } = useTranslation()
  const { openDocName } = useEditorOpenDocContext()
  const permissions = usePermissionsContext()
  const { state, run, stop, reset } = useAssistRun()
  const [entries, setEntries] = useState<Entry[]>([])
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<Mode>('chat')
  const [useContext, setUseContext] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)

  const running = state.status === 'running'

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [entries, state.text])

  const send = useCallback(async () => {
    const content = input.trim()
    if (running || (!content && mode !== 'complete')) return

    const selection = useContext ? getSelectionInfo(null, CONTEXT_CHARS) : null
    const context = selection
      ? {
          before: selection.before,
          after: selection.after,
          text: selection.text || undefined,
          file: openDocName ?? undefined,
        }
      : {}

    let request: AssistRequest
    let userEntry: string
    if (mode === 'chat') {
      const history = trimHistory([
        ...entries.filter(e => !e.error),
        { role: 'user', content },
      ])
      request = { action: 'chat', messages: history, ...context }
      userEntry = content
    } else if (mode === 'complete') {
      if (!selection) {
        setEntries(entries => [
          ...entries,
          { role: 'assistant', content: '', error: 'no_editor' },
        ])
        return
      }
      request = { action: 'complete', ...context, text: undefined }
      userEntry = t('ai_assist_mode_complete')
    } else {
      request = {
        action: 'generate',
        generateKind: mode.replace('generate-', '') as GenerateKind,
        instruction: content,
        before: context.before?.slice(-2000),
        after: context.after?.slice(0, 2000),
      }
      userEntry = `${t(MODES.find(m => m.mode === mode)!.label)}: ${content}`
    }

    setEntries(entries => [...entries, { role: 'user', content: userEntry }])
    setInput('')
    const result = await run(request)
    reset()
    const entry: Entry = result.error
      ? { role: 'assistant', content: '', error: result.error }
      : {
          role: 'assistant',
          content:
            request.action === 'chat'
              ? result.text
              : '```latex\n' + cleanEditAnswer(result.text) + '\n```',
        }
    if (entry.error || result.text.trim()) {
      setEntries(entries => [...entries, entry])
    }
  }, [input, running, mode, useContext, openDocName, entries, run, reset, t])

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
    setEntries([])
  }, [stop])

  const codeActions = permissions.write
    ? [
        {
          label: t('ai_assist_insert_at_cursor'),
          icon: 'input',
          onClick: (code: string) => insertText(code.replace(/\n$/, '')),
        },
      ]
    : []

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
        {entries.length === 0 && !running && (
          <div className="ai-assist-empty">
            <p>{t('ai_assist_welcome')}</p>
            <p className="ai-assist-disclaimer">{t('ai_assist_disclaimer')}</p>
          </div>
        )}
        {entries.map((entry, i) =>
          entry.error ? (
            <div key={i} className="ai-assist-message">
              <AiError code={entry.error} />
            </div>
          ) : (
            <div
              key={i}
              className={`ai-assist-message ai-assist-message-${entry.role}`}
            >
              {entry.role === 'user' ? (
                <div className="ai-assist-answer-text">{entry.content}</div>
              ) : (
                <AiAnswer answer={entry.content} codeActions={codeActions} />
              )}
            </div>
          )
        )}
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
        <div className="ai-assist-composer-actions">
          <OLFormCheckbox
            id="ai-assist-use-context"
            label={t('ai_assist_use_document')}
            checked={useContext}
            onChange={e => setUseContext(e.target.checked)}
          />
          {running ? (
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
