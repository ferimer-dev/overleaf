import { useCallback, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import Notification from '@/shared/components/notification'
import { CopyToClipboard } from '@/shared/components/copy-to-clipboard'
import { useProjectContext } from '@/shared/context/project-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { FetchError } from '@/infrastructure/fetch-json'
import getMeta from '@/utils/meta'
import { createGitToken } from '../api'
import GeneratedToken from './generated-token'

const SETTINGS_URL = '/user/settings#project-sync'

export function getGitCloneUrl(projectId: string) {
  const baseUrl = (
    getMeta('ol-gitBridgePublicBaseUrl') || `${window.location.origin}/git`
  ).replace(/\/+$/, '')
  return `${baseUrl}/${projectId}`
}

export default function GitBridgeModal({
  show,
  onHide,
}: {
  show: boolean
  onHide: () => void
}) {
  const { t } = useTranslation()
  const { projectId } = useProjectContext()
  const { write } = usePermissionsContext()
  const { appName } = getMeta('ol-ExposedSettings')
  const [token, setToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [inflight, setInflight] = useState(false)

  const cloneCommand = `git clone ${getGitCloneUrl(projectId)}`

  const handleGenerate = useCallback(() => {
    setInflight(true)
    setError(null)
    createGitToken()
      .then(({ accessToken }) => setToken(accessToken))
      .catch((err: FetchError) => {
        setError(
          err.response?.status === 409
            ? t('token_limit_reached')
            : t('generic_something_went_wrong')
        )
      })
      .finally(() => setInflight(false))
  }, [t])

  return (
    <OLModal show={show} onHide={onHide} id="git-bridge-modal">
      <OLModalHeader closeButton>
        <OLModalTitle>{t('clone_with_git')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        {!write && (
          <Notification
            type="info"
            content={
              <Trans
                i18nKey="git_bridge_modal_read_only"
                values={{ appName }}
                components={{ strong: <strong /> }}
                shouldUnescape
                tOptions={{ interpolation: { escapeValue: true } }}
              />
            }
          />
        )}
        <p>{t('git_bridge_modal_git_clone_your_project')}</p>
        <div className="git-bridge-copy">
          <code aria-label={t('git_clone_project_command')}>
            {cloneCommand}
          </code>
          <CopyToClipboard
            content={cloneCommand}
            tooltipId="git-bridge-copy-clone-command"
          />
        </div>

        {token ? (
          <>
            <p>{t('git_bridge_modal_enter_authentication_token')}</p>
            <GeneratedToken token={token} />
            <p className="small">
              <Trans
                i18nKey="git_bridge_modal_see_once"
                components={[
                  // eslint-disable-next-line react/jsx-key, jsx-a11y/anchor-has-content
                  <a href={SETTINGS_URL} target="_blank" rel="noreferrer" />,
                ]}
              />
            </p>
          </>
        ) : (
          <>
            <p>
              <Trans
                i18nKey="git_bridge_modal_click_generate"
                components={{ strong: <strong /> }}
              />
            </p>
            <p className="small">
              <Trans
                i18nKey="git_bridge_modal_use_previous_token"
                components={[
                  // eslint-disable-next-line react/jsx-key, jsx-a11y/anchor-has-content
                  <a href={SETTINGS_URL} target="_blank" rel="noreferrer" />,
                ]}
              />
            </p>
          </>
        )}
        {error && <Notification type="error" content={error} />}
      </OLModalBody>
      <OLModalFooter>
        <OLButton variant="secondary" onClick={onHide}>
          {t('close')}
        </OLButton>
        {!token && (
          <OLButton
            variant="primary"
            onClick={handleGenerate}
            isLoading={inflight}
            disabled={inflight}
          >
            {t('generate_token')}
          </OLButton>
        )}
      </OLModalFooter>
    </OLModal>
  )
}
