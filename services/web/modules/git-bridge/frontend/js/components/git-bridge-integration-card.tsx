import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import GitLogoOrange from '@/shared/svgs/git-logo-orange'
import getMeta from '@/utils/meta'
import GitBridgeModal from './git-bridge-modal'

export default function GitBridgeIntegrationCard() {
  const { t } = useTranslation()
  const [showModal, setShowModal] = useState(false)

  if (!getMeta('ol-gitBridgeEnabled')) {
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
            <GitLogoOrange size={24} />
          </div>
          <div className="integrations-panel-card-inner">
            <div className="integrations-panel-card-header">
              <div className="integrations-panel-card-title">{t('git')}</div>
            </div>
            <p className="integrations-panel-card-description">
              {t('git_clone_this_project')}
            </p>
          </div>
        </div>
      </button>
      <GitBridgeModal show={showModal} onHide={() => setShowModal(false)} />
    </>
  )
}
