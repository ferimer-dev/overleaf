import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLBadge from '@/shared/components/ol/ol-badge'
import LoadingSpinner from '@/shared/components/loading-spinner'
import { useLocation } from '@/shared/hooks/use-location'
import getMeta from '@/utils/meta'
import {
  errorCode,
  getUserStatus,
  GithubRepository,
  importRepository,
  linkPath,
  listRepositories,
} from '../api'
import GithubError from './github-error'

const PROJECTS_PATH = '/project'

export default function ImportFromGithubModal({
  onHide,
}: {
  onHide: () => void
}) {
  const { t } = useTranslation()
  const { appName } = getMeta('ol-ExposedSettings')
  const location = useLocation()
  const [linked, setLinked] = useState<boolean | null>(null)
  const [repos, setRepos] = useState<GithubRepository[] | null>(null)
  const [filter, setFilter] = useState('')
  const [importing, setImporting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getUserStatus()
      .then(status => {
        setLinked(status.linked)
        if (status.linked) {
          return listRepositories().then(setRepos)
        }
      })
      .catch(err => setError(errorCode(err)))
  }, [])

  const visibleRepos = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return (repos || []).filter(
      repo =>
        !needle ||
        repo.fullName.toLowerCase().includes(needle) ||
        (repo.description || '').toLowerCase().includes(needle)
    )
  }, [repos, filter])

  const handleImport = useCallback(
    (repo: GithubRepository) => {
      setImporting(repo.fullName)
      setError(null)
      importRepository({ owner: repo.owner, repo: repo.name })
        .then(({ projectId }) => location.assign(`/project/${projectId}`))
        .catch(err => {
          setError(errorCode(err))
          setImporting(null)
        })
    },
    [location]
  )

  let body
  if (linked === false) {
    body = (
      <>
        <p>{t('link_to_github_description', { appName })}</p>
        <OLButton variant="primary" href={linkPath(PROJECTS_PATH)}>
          {t('link_to_github')}
        </OLButton>
      </>
    )
  } else if (importing) {
    body = <LoadingSpinner loadingText={`${t('importing')} ${importing}…`} />
  } else if (repos === null) {
    body = error ? null : (
      <LoadingSpinner loadingText={t('loading_github_repositories')} />
    )
  } else {
    body = (
      <>
        <p>{t('select_github_repository', { appName })}</p>
        <OLFormControl
          type="search"
          value={filter}
          placeholder={t('filter_github_repositories')}
          aria-label={t('filter_github_repositories')}
          onChange={e => setFilter(e.target.value)}
          className="mb-3"
        />
        {visibleRepos.length === 0 ? (
          <p className="text-muted">{t('github_no_repositories')}</p>
        ) : (
          <ul
            className="list-unstyled mb-0"
            style={{ maxHeight: '50vh', overflowY: 'auto' }}
          >
            {visibleRepos.map(repo => (
              <li
                key={repo.fullName}
                className="d-flex align-items-center gap-3 py-2 border-bottom"
              >
                <div className="flex-grow-1 text-break">
                  <strong>{repo.fullName}</strong>{' '}
                  {repo.private && <OLBadge bg="light">{t('private')}</OLBadge>}
                  {repo.description && (
                    <div className="small text-muted">{repo.description}</div>
                  )}
                </div>
                <OLButton
                  variant="secondary"
                  size="sm"
                  onClick={() => handleImport(repo)}
                >
                  {t('import_to_sharelatex', { appName })}
                </OLButton>
              </li>
            ))}
          </ul>
        )}
      </>
    )
  }

  return (
    <OLModal show onHide={onHide} size="lg">
      <OLModalHeader closeButton={!importing}>
        <OLModalTitle>{t('import_from_github')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        {error && <GithubError code={error} redirect={PROJECTS_PATH} />}
        {body}
      </OLModalBody>
      <OLModalFooter>
        <OLButton
          variant="secondary"
          onClick={onHide}
          disabled={Boolean(importing)}
        >
          {t('cancel')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}
