import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IntegrationLinkingWidget } from '@/features/settings/components/linking/integration-widget'
import Notification from '@/shared/components/notification'
import GithubLogo from '@/shared/svgs/github-logo'
import getMeta from '@/utils/meta'
import { getUserStatus, GithubUserStatus, LINK_PATH } from '../api'

const HELP_URL =
  'https://docs.overleaf.com/integrations-and-add-ons/git-integration-and-github-synchronization/github-synchronization'

function readQueryFlag(name: string) {
  return new URLSearchParams(window.location.search).get(name)
}

export default function GithubLinkingWidget() {
  const { t } = useTranslation()
  const { appName, hasGithubSyncFeature } = getMeta('ol-ExposedSettings')
  const [status, setStatus] = useState<GithubUserStatus | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [linkedNow] = useState(() => readQueryFlag('github-sync-linked'))
  const [linkError] = useState(() => readQueryFlag('github-sync-error'))

  useEffect(() => {
    if (!hasGithubSyncFeature) return
    getUserStatus()
      .then(setStatus)
      .catch(() => setLoadError(true))
  }, [hasGithubSyncFeature])

  if (!hasGithubSyncFeature) {
    return null
  }

  return (
    <>
      {linkedNow && status?.linked && (
        <Notification
          type="success"
          content={t('github_successfully_linked_description', { appName })}
        />
      )}
      {linkError && (
        <Notification type="error" content={t('github_account_link_failed')} />
      )}
      {loadError && (
        <Notification
          type="error"
          content={t('generic_something_went_wrong')}
        />
      )}
      <IntegrationLinkingWidget
        id="github-sync"
        logo={<GithubLogo />}
        title={t('github')}
        description={t('github_sync_description', { appName })}
        helpPath={HELP_URL}
        hasFeature
        linked={Boolean(status?.linked)}
        statusIndicator={
          status?.linked && status.login ? (
            <p className="small">
              {t('github_linked_as')}{' '}
              <a
                href={status.profileUrl || undefined}
                target="_blank"
                rel="noopener noreferrer"
              >
                @{status.login}
              </a>
            </p>
          ) : null
        }
        linkPath={LINK_PATH}
        unlinkPath="/github-sync/unlink"
        unlinkConfirmationTitle={t('unlink_github_account')}
        unlinkConfirmationText={t('unlink_github_warning')}
        disabled={!status}
      />
    </>
  )
}
