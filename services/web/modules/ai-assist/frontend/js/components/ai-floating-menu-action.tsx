import { FC, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import MaterialIcon from '@/shared/components/material-icon'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import { useCodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { isEnabled } from '../api'
import { getSelectionInfo } from '../editor-bridge'
import { openSelectionModal } from './ai-assist-host'

const AiFloatingMenuAction: FC = () => {
  const { t } = useTranslation()
  const view = useCodeMirrorViewContext()
  const permissions = usePermissionsContext()

  const handleClick = useCallback(() => {
    const selection = getSelectionInfo(view)
    if (selection && selection.text.trim()) {
      openSelectionModal(selection)
    }
  }, [view])

  if (!isEnabled() || !permissions.write) {
    return null
  }

  return (
    <OLTooltip
      id="editor-floating-menu-ai-assist"
      description={t('ai_assist_title')}
      overlayProps={{ placement: 'right' }}
    >
      <button
        className="editor-floating-menu-button"
        onClick={handleClick}
        aria-label={t('ai_assist_title')}
      >
        <MaterialIcon type="auto_awesome" />
      </button>
    </OLTooltip>
  )
}

export default AiFloatingMenuAction
