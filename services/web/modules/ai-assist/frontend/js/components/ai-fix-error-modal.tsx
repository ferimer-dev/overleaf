import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import { LogEntry } from '@/features/pdf-preview/util/types'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useProjectContext } from '@/shared/context/project-context'
import { useAssistRun } from '../hooks/use-assist-run'
import { insertText, replaceSnippet, waitForEditorWith } from '../editor-bridge'
import AiAnswer from './ai-answer'
import AiError from './ai-error'
import AiModelSelect from './ai-model-select'
import '../../stylesheets/ai-assist.scss'

// lines sent before and after the line of the error
const LINES_AROUND = 8
const MAX_LOG = 4000

type Snippet = { docId: string; text: string; firstLine: number }

function logText(logEntry: LogEntry) {
  const parts = [logEntry.message, logEntry.content, logEntry.raw]
    .filter(Boolean)
    .join('\n')
  return parts.slice(0, MAX_LOG)
}

export default function AiFixErrorModal({
  logEntry,
  onHide,
}: {
  logEntry: LogEntry
  onHide: () => void
}) {
  const { t } = useTranslation()
  const { findEntityByPath } = useFileTreePathContext()
  const { openDocWithId } = useEditorManagerContext()
  const { projectSnapshot } = useProjectContext()
  const { state, run, stop } = useAssistRun()
  const [applyError, setApplyError] = useState(false)
  const snippetRef = useRef<Snippet | null>(null)

  const ask = useCallback(async () => {
    setApplyError(false)
    snippetRef.current = null
    const line = Number(logEntry.line) || 0
    const entity = logEntry.file ? findEntityByPath(logEntry.file) : null
    if (entity?.type === 'doc' && line > 0) {
      // open the file at the error and read its current content
      // show the error in the editor, and read the file
      openDocWithId(entity.entity._id, { gotoLine: line }).catch(() => {})
      let content: string | null = null
      try {
        await projectSnapshot.refresh()
        const path =
          projectSnapshot.locateFile(logEntry.file!) ??
          logEntry.file!.replace(/^\.?\//, '')
        content = projectSnapshot.getDocContents(path)
      } catch {}
      if (typeof content === 'string') {
        const lines = content.split('\n')
        const first = Math.max(1, line - LINES_AROUND)
        const last = Math.min(lines.length, line + LINES_AROUND)
        snippetRef.current = {
          docId: entity.entity._id,
          text: lines.slice(first - 1, last).join('\n'),
          firstLine: first,
        }
      }
    }
    await run({
      action: 'fix_error',
      log: logText(logEntry),
      file: logEntry.file,
      text: snippetRef.current?.text,
      firstLine: snippetRef.current?.firstLine,
    })
  }, [logEntry, findEntityByPath, openDocWithId, projectSnapshot, run])

  useEffect(() => {
    ask()
    // run once when the modal opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const applyFix = useCallback(
    async (code: string) => {
      const snippet = snippetRef.current
      if (!snippet) return
      setApplyError(false)
      await openDocWithId(snippet.docId)
      const view = await waitForEditorWith(snippet.text)
      if (
        view &&
        replaceSnippet(
          snippet.text,
          code.replace(/\n$/, ''),
          snippet.firstLine,
          view
        )
      ) {
        onHide()
      } else {
        setApplyError(true)
      }
    },
    [openDocWithId, onHide]
  )

  const insertAtCursor = useCallback(
    (code: string) => {
      if (insertText(code)) {
        onHide()
      } else {
        setApplyError(true)
      }
    },
    [onHide]
  )

  const handleHide = useCallback(() => {
    stop()
    onHide()
  }, [stop, onHide])

  const running = state.status === 'running'

  const codeActions = [
    ...(snippetRef.current
      ? [
          {
            label: t('ai_assist_apply_fix'),
            icon: 'check',
            onClick: applyFix,
          },
        ]
      : []),
    {
      label: t('ai_assist_insert_at_cursor'),
      icon: 'input',
      onClick: insertAtCursor,
    },
  ]

  return (
    <OLModal show onHide={handleHide} size="lg" className="ai-assist-modal">
      <OLModalHeader closeButton>
        <OLModalTitle>{t('ai_assist_suggest_fix')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <div className="ai-assist-error-message">
          <strong>{logEntry.message}</strong>
          {logEntry.file && (
            <span className="ai-assist-error-location">
              {logEntry.file}
              {logEntry.line ? `, ${logEntry.line}` : ''}
            </span>
          )}
        </div>
        <div className="ai-assist-result" aria-live="polite">
          {state.status === 'error' ? (
            <AiError code={state.error} />
          ) : (
            <AiAnswer
              answer={state.text}
              streaming={running}
              codeActions={codeActions}
            />
          )}
          {(running || state.status === 'idle') && !state.text && (
            <div className="ai-assist-waiting">{t('ai_assist_thinking')}</div>
          )}
        </div>
        {applyError && <AiError code="document_changed" />}
        <p className="ai-assist-disclaimer">{t('ai_assist_disclaimer')}</p>
      </OLModalBody>
      <OLModalFooter>
        <AiModelSelect />
        <div className="ai-assist-footer-spacer" />
        {running ? (
          <OLButton variant="secondary" leadingIcon="stop" onClick={stop}>
            {t('stop')}
          </OLButton>
        ) : (
          <OLButton variant="secondary" leadingIcon="refresh" onClick={ask}>
            {t('ai_assist_retry')}
          </OLButton>
        )}
        <OLButton variant="secondary" onClick={handleHide}>
          {t('close')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}
