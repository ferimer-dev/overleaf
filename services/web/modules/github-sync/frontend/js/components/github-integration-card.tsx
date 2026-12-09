import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import GithubLogo from '@/shared/svgs/github-logo'
import getMeta from '@/utils/meta'
import GithubSyncModal from './github-sync-modal'

export default function GithubIntegrationCard() {
  const { t } = useTranslation()
  const [showModal, setShowModal] = useState(false)

  if (!getMeta('ol-ExposedSettings').hasGithubSyncFeature) {
    return null
  }

  return (
    <>
      <button
        type="button"
        className="integrations-panel-card-button"
        onClick={() => setShowModal(true)}
      >
        <div className="integrations-panel-card-contents">
          <div className="integrations-panel-card-icon">
            <GithubLogo size={24} />
          </div>
          <div className="integrations-panel-card-inner">
            <div className="integrations-panel-card-header">
              <div className="integrations-panel-card-title">{t('github')}</div>
            </div>
            <p className="integrations-panel-card-description">
              {t('sync_with_a_github_repository')}
            </p>
          </div>
        </div>
      </button>
      {showModal && <GithubSyncModal onHide={() => setShowModal(false)} />}
    </>
  )
}
