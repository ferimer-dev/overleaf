import { useTranslation } from 'react-i18next'
import Notification from '@/shared/components/notification'
import OLButton from '@/shared/components/ol/ol-button'
import getMeta from '@/utils/meta'
import { linkPath } from '../api'

export function useGithubErrorMessage() {
  const { t } = useTranslation()
  const { appName } = getMeta('ol-ExposedSettings')

  return (code: string) => {
    switch (code) {
      case 'credentials_expired':
        return t('github_credentials_expired')
      case 'not_linked':
        return t('link_to_github_description', { appName })
      case 'not_found':
        return t('github_sync_repository_not_found_description')
      case 'too_many_files':
        return t('github_too_many_files_error')
      case 'empty_repository':
        return t('github_empty_repository_error')
      case 'workflow_files':
        return t('github_workflow_files_error', { appName })
      case 'repository_exists':
        return t('github_repository_already_exists')
      case 'invalid_repository_name':
        return t('github_validation_check')
      case 'sync_in_progress':
        return t('github_sync_in_progress')
      case 'remote_changed':
        return t('github_sync_remote_changed')
      case 'base_commit_missing':
        return t('github_sync_base_commit_missing')
      case 'github_unavailable':
      case 'github_error':
      case 'rate_limited':
        return t('github_sync_error')
      default:
        return t('generic_something_went_wrong')
    }
  }
}

export default function GithubError({
  code,
  redirect,
}: {
  code: string
  redirect?: string
}) {
  const { t } = useTranslation()
  const message = useGithubErrorMessage()(code)
  const needsAuth = code === 'credentials_expired' || code === 'not_linked'

  return (
    <Notification
      type="error"
      content={message}
      action={
        needsAuth ? (
          <OLButton variant="secondary" size="sm" href={linkPath(redirect)}>
            {t('reauthorize_github_account')}
          </OLButton>
        ) : undefined
      }
    />
  )
}
