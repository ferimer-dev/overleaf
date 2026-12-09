import { useTranslation } from 'react-i18next'
import Notification from '@/shared/components/notification'
import type { BinaryFile } from '@/features/file-view/types/binary-file'
import { SETTINGS_PATH } from '../api'
import { isZoteroFile } from './zotero-file-view-info'

// Only the first module registered for this slot is rendered, and it
// replaces the default message for every linked file: keep the default
// rendering for the other providers.
export function TPRFileViewRefreshError({
  file,
  refreshError,
}: {
  file: BinaryFile
  refreshError: string
}) {
  const { t } = useTranslation()

  const content = isZoteroFile(file) ? (
    <span>
      {t('zotero_reference_loading_error')}: {refreshError}.{' '}
      <a href={SETTINGS_PATH} target="_blank" rel="noopener noreferrer">
        {t('zotero_check_account_link')}
      </a>
    </span>
  ) : (
    <span>
      {t('access_denied')}: {refreshError}
    </span>
  )

  return (
    <div className="file-view-error">
      <div className="notification-list">
        <Notification type="error" content={content} />
      </div>
    </div>
  )
}
