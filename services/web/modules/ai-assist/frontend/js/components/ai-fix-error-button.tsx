import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import OLButton from '@/shared/components/ol/ol-button'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import { LogEntry } from '@/features/pdf-preview/util/types'
import { useDetachContext } from '@/shared/context/detach-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { isEnabled } from '../api'
import AiFixErrorModal from './ai-fix-error-modal'

function AiFixErrorButton({ logEntry }: { logEntry: LogEntry; id?: string }) {
  const { t } = useTranslation()
  const [show, setShow] = useState(false)
  const handleClick = useCallback((event: React.MouseEvent) => {
    // the header toggles the entry when clicked
    event.stopPropagation()
    setShow(true)
  }, [])
  const handleHide = useCallback(() => setShow(false), [])

  return (
    <>
      <OLTooltip
        id={`ai-fix-error-${logEntry.key}`}
        description={t('ai_assist_suggest_fix_tooltip')}
        overlayProps={{ placement: 'bottom' }}
      >
        <OLButton
          variant="secondary"
          size="sm"
          leadingIcon="auto_awesome"
          className="ai-assist-fix-button"
          onClick={handleClick}
        >
          {t('ai_assist_suggest_fix')}
        </OLButton>
      </OLTooltip>
      {show && <AiFixErrorModal logEntry={logEntry} onHide={handleHide} />}
    </>
  )
}

export default function AiFixErrorButtonWrapper({
  logEntry,
  id,
}: {
  logEntry?: LogEntry
  id?: string
}) {
  const { role } = useDetachContext()
  const permissions = usePermissionsContext()
  if (
    !isEnabled() ||
    !logEntry ||
    logEntry.level !== 'error' ||
    role === 'detached' ||
    !permissions.write
  ) {
    return null
  }
  return <AiFixErrorButton logEntry={logEntry} id={id} />
}
