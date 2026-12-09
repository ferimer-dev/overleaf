import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import OLButton from '@/shared/components/ol/ol-button'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import Notification from '@/shared/components/notification'
import GitLogoOrange from '@/shared/svgs/git-logo-orange'
import { FetchError } from '@/infrastructure/fetch-json'
import getMeta from '@/utils/meta'
import { createGitToken, deleteGitToken, GitToken, listGitTokens } from '../api'
import GeneratedToken from './generated-token'

function formatDate(date?: string) {
  return date ? new Date(date).toLocaleDateString() : '—'
}

export default function GitTokensWidget() {
  const { t } = useTranslation()
  const [tokens, setTokens] = useState<GitToken[]>([])
  const [newToken, setNewToken] = useState<string | null>(null)
  const [tokenToDelete, setTokenToDelete] = useState<GitToken | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [inflight, setInflight] = useState(false)
  const enabled = getMeta('ol-gitBridgeEnabled')

  const refresh = useCallback(() => {
    listGitTokens()
      .then(setTokens)
      .catch(() => setError(t('generic_something_went_wrong')))
  }, [t])

  useEffect(() => {
    if (enabled) refresh()
  }, [enabled, refresh])

  const handleGenerate = useCallback(() => {
    setInflight(true)
    setError(null)
    createGitToken()
      .then(({ accessToken }) => {
        setNewToken(accessToken)
        refresh()
      })
      .catch((err: FetchError) =>
        setError(
          err.response?.status === 409
            ? t('token_limit_reached')
            : t('generic_something_went_wrong')
        )
      )
      .finally(() => setInflight(false))
  }, [refresh, t])

  const handleDelete = useCallback(() => {
    if (!tokenToDelete) return
    setInflight(true)
    setError(null)
    deleteGitToken(tokenToDelete._id)
      .then(() => {
        setTokenToDelete(null)
        refresh()
      })
      .catch(() => setError(t('generic_something_went_wrong')))
      .finally(() => setInflight(false))
  }, [tokenToDelete, refresh, t])

  if (!enabled) {
    return null
  }

  return (
    <div className="settings-widget-container git-tokens-widget">
      <div>
        <GitLogoOrange />
      </div>
      <div className="description-container">
        <div className="title-row">
          <h4 id="git-integration">{t('git_integration')}</h4>
        </div>
        <p className="small">{t('your_git_access_info')}</p>

        {newToken && (
          <>
            <p className="small">
              <strong>{t('token_generated')}</strong>
            </p>
            <GeneratedToken token={newToken} />
          </>
        )}

        {tokens.length > 0 && (
          <table className="table table-sm small git-tokens-table">
            <caption>{t('your_git_access_tokens')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('token')}</th>
                <th scope="col">{t('created_at')}</th>
                <th scope="col">{t('last_used')}</th>
                <th scope="col">{t('expires')}</th>
                <th scope="col">
                  <span className="visually-hidden">{t('delete')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tokens.map(token => (
                <tr key={token._id}>
                  <td>
                    <code>{token.accessTokenPartial}…</code>
                  </td>
                  <td>{formatDate(token.createdAt)}</td>
                  <td>{formatDate(token.lastUsedAt)}</td>
                  <td>{formatDate(token.expiresAt)}</td>
                  <td>
                    <OLButton
                      variant="link"
                      size="sm"
                      onClick={() => setTokenToDelete(token)}
                    >
                      {t('delete')}
                    </OLButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {error && <Notification type="error" content={error} />}
      </div>
      <div>
        <OLButton
          variant="secondary"
          onClick={handleGenerate}
          isLoading={inflight && !tokenToDelete}
          disabled={inflight}
        >
          {t('generate_token')}
        </OLButton>
      </div>

      <OLModal show={!!tokenToDelete} onHide={() => setTokenToDelete(null)}>
        <OLModalHeader closeButton>
          <OLModalTitle>{t('delete_authentication_token')}</OLModalTitle>
        </OLModalHeader>
        <OLModalBody>
          <p>{t('delete_authentication_token_info')}</p>
        </OLModalBody>
        <OLModalFooter>
          <OLButton
            variant="secondary"
            onClick={() => setTokenToDelete(null)}
          >
            {t('cancel')}
          </OLButton>
          <OLButton
            variant="danger"
            onClick={handleDelete}
            isLoading={inflight}
            disabled={inflight}
          >
            {t('delete_token')}
          </OLButton>
        </OLModalFooter>
      </OLModal>
    </div>
  )
}
