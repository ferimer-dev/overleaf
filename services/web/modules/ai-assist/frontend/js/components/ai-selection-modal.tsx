import { FormEvent, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import { AssistAction, AssistRequest } from '../api'
import { SelectionInfo, insertAfterLine, replaceRange } from '../editor-bridge'
import { useAssistRun } from '../hooks/use-assist-run'
import { cleanEditAnswer } from '../util'
import AiAnswer, { CopyButton } from './ai-answer'
import AiError from './ai-error'
import AiModelSelect from './ai-model-select'
import '../../stylesheets/ai-assist.scss'

const QUICK_ACTIONS: { action: AssistAction; label: string; icon: string }[] = [
  { action: 'improve', label: 'ai_assist_improve', icon: 'auto_fix_high' },
  { action: 'proofread', label: 'ai_assist_proofread', icon: 'spellcheck' },
  { action: 'shorten', label: 'ai_assist_shorten', icon: 'compress' },
  { action: 'expand', label: 'ai_assist_expand', icon: 'expand' },
  { action: 'paraphrase', label: 'ai_assist_paraphrase', icon: 'sync_alt' },
  { action: 'formal', label: 'ai_assist_formal', icon: 'school' },
  { action: 'simplify', label: 'ai_assist_simplify', icon: 'short_text' },
  { action: 'explain', label: 'ai_assist_explain', icon: 'help' },
]

export const LANGUAGES = [
  'en',
  'es',
  'fr',
  'de',
  'it',
  'pt',
  'nl',
  'ca',
  'pl',
  'ru',
  'zh',
  'ja',
]

const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  pt: 'Português',
  nl: 'Nederlands',
  ca: 'Català',
  pl: 'Polski',
  ru: 'Русский',
  zh: '中文',
  ja: '日本語',
}

const CONTEXT_CHARS = 3000

export default function AiSelectionModal({
  selection,
  onHide,
}: {
  selection: SelectionInfo
  onHide: () => void
}) {
  const { t } = useTranslation()
  const { state, run, stop } = useAssistRun()
  const [instruction, setInstruction] = useState('')
  const [language, setLanguage] = useState('en')
  const [applyError, setApplyError] = useState(false)

  const start = useCallback(
    (request: Omit<AssistRequest, 'text' | 'before' | 'after'>) => {
      setApplyError(false)
      run({
        ...request,
        text: selection.text,
        before: selection.before.slice(-CONTEXT_CHARS),
        after: selection.after.slice(0, CONTEXT_CHARS),
      })
    },
    [run, selection]
  )

  const handleCustom = useCallback(
    (event: FormEvent) => {
      event.preventDefault()
      if (instruction.trim()) {
        start({ action: 'custom', instruction: instruction.trim() })
      }
    },
    [instruction, start]
  )

  const isAnswer = state.request?.action === 'explain'
  const result = isAnswer ? state.text : cleanEditAnswer(state.text)
  const running = state.status === 'running'
  const canApply = state.status === 'done' && !isAnswer && result.length > 0

  const handleReplace = useCallback(() => {
    if (replaceRange(selection.from, selection.to, selection.text, result)) {
      onHide()
    } else {
      setApplyError(true)
    }
  }, [selection, result, onHide])

  const handleInsertBelow = useCallback(() => {
    if (insertAfterLine(result, selection.to)) {
      onHide()
    } else {
      setApplyError(true)
    }
  }, [selection, result, onHide])

  const handleHide = useCallback(() => {
    stop()
    onHide()
  }, [stop, onHide])

  return (
    <OLModal show onHide={handleHide} size="lg" className="ai-assist-modal">
      <OLModalHeader closeButton>
        <OLModalTitle>{t('ai_assist_title')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <details className="ai-assist-original">
          <summary>{t('ai_assist_selected_text')}</summary>
          <pre>{selection.text}</pre>
        </details>

        <div className="ai-assist-actions">
          {QUICK_ACTIONS.map(({ action, label, icon }) => (
            <OLButton
              key={action}
              variant="secondary"
              size="sm"
              leadingIcon={icon}
              disabled={running}
              onClick={() => start({ action })}
            >
              {t(label)}
            </OLButton>
          ))}
          <div className="ai-assist-translate">
            <OLFormSelect
              size="sm"
              aria-label={t('ai_assist_target_language')}
              value={language}
              onChange={e => setLanguage(e.target.value)}
            >
              {LANGUAGES.map(code => (
                <option key={code} value={code}>
                  {LANGUAGE_LABELS[code]}
                </option>
              ))}
            </OLFormSelect>
            <OLButton
              variant="secondary"
              size="sm"
              leadingIcon="translate"
              disabled={running}
              onClick={() => start({ action: 'translate', language })}
            >
              {t('ai_assist_translate')}
            </OLButton>
          </div>
        </div>

        <form className="ai-assist-instruction" onSubmit={handleCustom}>
          <OLFormControl
            size="sm"
            placeholder={t('ai_assist_instruction_placeholder')}
            value={instruction}
            onChange={e => setInstruction(e.target.value)}
            disabled={running}
            maxLength={2000}
          />
          <OLButton
            type="submit"
            variant="primary"
            size="sm"
            disabled={running || !instruction.trim()}
          >
            {t('ai_assist_apply_instruction')}
          </OLButton>
        </form>

        {state.status !== 'idle' && (
          <div className="ai-assist-result" aria-live="polite">
            {state.status === 'error' ? (
              <AiError code={state.error} />
            ) : isAnswer ? (
              <AiAnswer answer={result} streaming={running} />
            ) : (
              <pre className="ai-assist-result-text">
                {result}
                {running && (
                  <span className="ai-assist-cursor" aria-hidden="true" />
                )}
              </pre>
            )}
            {running && !state.text && (
              <div className="ai-assist-waiting">{t('ai_assist_thinking')}</div>
            )}
          </div>
        )}
        {applyError && <AiError code="document_changed" />}
      </OLModalBody>
      <OLModalFooter>
        <AiModelSelect />
        <div className="ai-assist-footer-spacer" />
        {running && (
          <OLButton variant="secondary" leadingIcon="stop" onClick={stop}>
            {t('stop')}
          </OLButton>
        )}
        {state.status === 'done' && result && <CopyButton text={result} />}
        {canApply && (
          <>
            <OLButton variant="secondary" onClick={handleInsertBelow}>
              {t('ai_assist_insert_below')}
            </OLButton>
            <OLButton variant="primary" onClick={handleReplace}>
              {t('ai_assist_replace')}
            </OLButton>
          </>
        )}
        {!canApply && (
          <OLButton variant="secondary" onClick={handleHide}>
            {t('close')}
          </OLButton>
        )}
      </OLModalFooter>
    </OLModal>
  )
}
