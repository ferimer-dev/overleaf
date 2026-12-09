import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { EditorView } from '@codemirror/view'
import { ToolbarButton } from '@/features/source-editor/components/toolbar/toolbar-button'
import { isEnabled } from '../api'
import { getSelectionInfo } from '../editor-bridge'
import { openSelectionModal } from './ai-assist-host'

/**
 * Button of the editor toolbar: with selected text it opens the assistant
 * actions for it, otherwise the assistant panel.
 */
function AiToolbarButton() {
  const { t } = useTranslation()

  const command = useCallback((view: EditorView) => {
    const selection = getSelectionInfo(view)
    if (selection && selection.text.trim()) {
      openSelectionModal(selection)
    } else {
      window.dispatchEvent(
        new CustomEvent('ui:select-rail-tab', {
          detail: { tab: 'workbench', open: true },
        })
      )
    }
  }, [])

  return (
    <div className="ol-editor-toolbar-button-group">
      <ToolbarButton
        id="toolbar-ai-assist"
        label={t('ai_assist_toolbar')}
        command={command}
        icon="auto_awesome"
      />
    </div>
  )
}

export default function AiToolbarButtonWrapper() {
  if (!isEnabled()) {
    return null
  }
  return <AiToolbarButton />
}
