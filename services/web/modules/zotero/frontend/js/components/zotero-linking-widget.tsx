import { FormEvent, MouseEvent, useCallback, useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { IntegrationLinkingWidget } from '@/features/settings/components/linking/integration-widget'
import Notification from '@/shared/components/notification'
import ZoteroLogo from '@/shared/svgs/zotero-logo'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormGroup from '@/shared/components/ol/ol-form-group'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormText from '@/shared/components/ol/ol-form-text'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import getMeta from '@/utils/meta'
import {
  API_KEYS_URL,
  errorCode,
  getStatus,
  HELP_URL,
  linkApiKey,
  OAUTH_PATH,
  UNLINK_PATH,
  ZoteroStatus,
} from '../api'

// Without OAuth credentials the user links their account with an API key:
// the "Link" button of the widget points at this anchor, and opens a modal.
const API_KEY_ANCHOR = '#zotero-api-key'

function readQueryFlag(name: string) {
  return new URLSearchParams(window.location.search).get(name)
}

export default function ZoteroLinkingWidget() {
  const { t } = useTranslation()
  const { appName, hasZoteroFeature } = getMeta('ol-ExposedSettings')
  const [status, setStatus] = useState<ZoteroStatus | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [showApiKeyModal, setShowApiKeyModal] = useState(false)
  const [linkedNow, setLinkedNow] = useState(
    () => readQueryFlag('zotero-linked') === 'true'
  )
  const [linkError] = useState(() => readQueryFlag('zotero-error'))

  useEffect(() => {
    if (!hasZoteroFeature) return
    getStatus()
      .then(setStatus)
      .catch(() => setLoadError(true))
  }, [hasZoteroFeature])

  const handleClickCapture = useCallback((event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest('a')
    if (link?.getAttribute('href') === API_KEY_ANCHOR) {
      event.preventDefault()
      setShowApiKeyModal(true)
    }
  }, [])

  const handleLinked = useCallback((username: string | null) => {
    setShowApiKeyModal(false)
    setLinkedNow(true)
    setStatus(status =>
      status ? { ...status, linked: true, username } : status
    )
  }, [])

  if (!hasZoteroFeature) {
    return null
  }

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div onClickCapture={handleClickCapture}>
      {linkedNow && status?.linked && (
        <Notification
          type="success"
          content={t('zotero_account_linked', { appName })}
        />
      )}
      {linkError && (
        <Notification type="error" content={t('zotero_account_link_failed')} />
      )}
      {loadError && (
        <Notification
          type="error"
          content={t('generic_something_went_wrong')}
        />
      )}
      <IntegrationLinkingWidget
        id="zotero"
        logo={<ZoteroLogo />}
        title={t('zotero')}
        description={t('zotero_sync_description', { appName })}
        helpPath={HELP_URL}
        hasFeature
        linked={Boolean(status?.linked)}
        statusIndicator={
          status?.linked && status.username ? (
            <p className="small">
              {t('zotero_linked_as')}{' '}
              <a
                href={status.profileUrl || undefined}
                target="_blank"
                rel="noopener noreferrer"
              >
                {status.username}
              </a>
            </p>
          ) : null
        }
        linkPath={status?.oauth ? OAUTH_PATH : API_KEY_ANCHOR}
        unlinkPath={UNLINK_PATH}
        unlinkConfirmationTitle={t('unlink_zotero_account')}
        unlinkConfirmationText={t('unlink_zotero_warning')}
        disabled={!status}
      />
      <ZoteroApiKeyModal
        show={showApiKeyModal}
        onHide={() => setShowApiKeyModal(false)}
        onLinked={handleLinked}
      />
    </div>
  )
}

function ZoteroApiKeyModal({
  show,
  onHide,
  onLinked,
}: {
  show: boolean
  onHide: () => void
  onLinked: (username: string | null) => void
}) {
  const { t } = useTranslation()
  const [apiKey, setApiKey] = useState('')
  const [inFlight, setInFlight] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    setInFlight(true)
    setError(null)
    linkApiKey(apiKey.trim())
      .then(({ username }) => {
        setApiKey('')
        onLinked(username)
      })
      .catch(err => setError(errorCode(err)))
      .finally(() => setInFlight(false))
  }

  return (
    <OLModal show={show} onHide={onHide}>
      <OLModalHeader>
        <OLModalTitle>{t('link_to_zotero')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <form id="zotero-api-key-form" onSubmit={handleSubmit}>
          <p>
            <Trans
              i18nKey="zotero_api_key_instructions"
              components={[
                // eslint-disable-next-line jsx-a11y/anchor-has-content, react/jsx-key
                <a
                  href={API_KEYS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                />,
              ]}
            />
          </p>
          <OLFormGroup controlId="zotero-api-key">
            <OLFormLabel>{t('zotero_api_key')}</OLFormLabel>
            <OLFormControl
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={event => setApiKey(event.target.value)}
              required
            />
            <OLFormText>{t('zotero_api_key_permissions')}</OLFormText>
          </OLFormGroup>
          {error && (
            <Notification
              type="error"
              content={
                error === 'invalid_api_key'
                  ? t('zotero_invalid_api_key')
                  : t('generic_something_went_wrong')
              }
            />
          )}
        </form>
      </OLModalBody>
      <OLModalFooter>
        <OLButton variant="secondary" onClick={onHide} disabled={inFlight}>
          {t('cancel')}
        </OLButton>
        <OLButton
          variant="primary"
          type="submit"
          form="zotero-api-key-form"
          disabled={inFlight || !apiKey.trim()}
          isLoading={inFlight}
        >
          {t('link')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}
