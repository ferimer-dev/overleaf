import { FormEvent, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import OLForm from '@/shared/components/ol/ol-form'
import OLFormGroup from '@/shared/components/ol/ol-form-group'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'
import Notification from '@/shared/components/notification'
import LoadingSpinner from '@/shared/components/loading-spinner'
import { useProjectContext } from '@/shared/context/project-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import getMeta from '@/utils/meta'
import {
  errorCode,
  exportProject,
  getProjectStatus,
  getUserStatus,
  GithubProjectStatus,
  GithubSyncResult,
  linkPath,
  listOrganizations,
  pullProject,
  syncProject,
  unlinkProject,
} from '../api'
import GithubError from './github-error'

type LinkedStatus = Extract<GithubProjectStatus, { linked: true }>

function repositoryNameFromProject(name: string) {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-.]+|-+$/g, '')
      .slice(0, 100) || 'overleaf-project'
  )
}

function LinkAccountPrompt({ redirect }: { redirect: string }) {
  const { t } = useTranslation()
  const { appName } = getMeta('ol-ExposedSettings')
  return (
    <>
      <p>{t('link_to_github_description', { appName })}</p>
      <OLButton variant="primary" href={linkPath(redirect)}>
        {t('link_to_github')}
      </OLButton>
    </>
  )
}

function ExportForm({
  projectId,
  projectName,
  onExported,
}: {
  projectId: string
  projectName: string
  onExported: () => void
}) {
  const { t } = useTranslation()
  const [owners, setOwners] = useState<{ user: string; orgs: string[] }>()
  const [owner, setOwner] = useState('')
  const [name, setName] = useState(() => repositoryNameFromProject(projectName))
  const [description, setDescription] = useState('')
  const [isPrivate, setIsPrivate] = useState(true)
  const [inflight, setInflight] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    listOrganizations()
      .then(result => {
        setOwners(result)
        setOwner(result.user)
      })
      .catch(err => setError(errorCode(err)))
  }, [])

  const handleSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault()
      setInflight(true)
      setError(null)
      exportProject(projectId, {
        name: name.trim(),
        description: description.trim(),
        isPrivate,
        org: owners && owner !== owners.user ? owner : undefined,
      })
        .then(onExported)
        .catch(err => setError(errorCode(err)))
        .finally(() => setInflight(false))
    },
    [projectId, name, description, isPrivate, owner, owners, onExported]
  )

  return (
    <OLForm id="github-export-form" onSubmit={handleSubmit}>
      <p>{t('project_not_linked_to_github')}</p>
      {owners && owners.orgs.length > 0 && (
        <OLFormGroup controlId="github-export-owner">
          <OLFormLabel>{t('owner')}</OLFormLabel>
          <OLFormSelect
            value={owner}
            onChange={e => setOwner(e.target.value)}
            disabled={inflight}
          >
            {[owners.user, ...owners.orgs].map(login => (
              <option key={login} value={login}>
                {login}
              </option>
            ))}
          </OLFormSelect>
        </OLFormGroup>
      )}
      <OLFormGroup controlId="github-export-name">
        <OLFormLabel>{t('repository_name')}</OLFormLabel>
        <OLFormControl
          type="text"
          value={name}
          maxLength={100}
          pattern="[A-Za-z0-9._\-]+"
          required
          onChange={e => setName(e.target.value)}
          disabled={inflight}
        />
      </OLFormGroup>
      <OLFormGroup controlId="github-export-description">
        <OLFormLabel>{t('description')}</OLFormLabel>
        <OLFormControl
          type="text"
          value={description}
          maxLength={350}
          onChange={e => setDescription(e.target.value)}
          disabled={inflight}
        />
      </OLFormGroup>
      <OLFormGroup>
        <OLFormCheckbox
          type="radio"
          id="github-export-private"
          name="github-export-visibility"
          label={t('private')}
          description={t('github_private_description')}
          checked={isPrivate}
          onChange={() => setIsPrivate(true)}
          disabled={inflight}
        />
        <OLFormCheckbox
          type="radio"
          id="github-export-public"
          name="github-export-visibility"
          label={t('public')}
          description={t('github_public_description')}
          checked={!isPrivate}
          onChange={() => setIsPrivate(false)}
          disabled={inflight}
        />
      </OLFormGroup>
      {error && <GithubError code={error} redirect={`/project/${projectId}`} />}
      <OLButton
        type="submit"
        variant="primary"
        isLoading={inflight}
        disabled={inflight || !owners || !name.trim()}
      >
        {t('create_project_in_github')}
      </OLButton>
    </OLForm>
  )
}

function SyncResult({ result }: { result: GithubSyncResult }) {
  const { t } = useTranslation()
  const { appName } = getMeta('ol-ExposedSettings')
  const pulled = result.applied.length + result.deleted.length
  return (
    <Notification
      type={result.conflicts.length > 0 ? 'warning' : 'success'}
      content={
        <>
          <p className="mb-0">
            {t('github_sync_done', {
              pulled,
              pushed: result.pushed ? (result.changedFiles ?? 0) : 0,
            })}
          </p>
          {result.conflicts.length > 0 && (
            <>
              <p className="mb-0 mt-2">
                {t('github_sync_conflicts', { appName })}
              </p>
              <ul className="mb-0">
                {result.conflicts.map(path => (
                  <li key={path}>
                    <code>{path}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      }
    />
  )
}

function LinkedProject({
  projectId,
  status,
  onChange,
  onUnlinked,
}: {
  projectId: string
  status: LinkedStatus
  onChange: () => void
  onUnlinked: () => void
}) {
  const { t } = useTranslation()
  const { appName } = getMeta('ol-ExposedSettings')
  const { write, admin } = usePermissionsContext()
  const [message, setMessage] = useState('')
  const [inflight, setInflight] = useState<'pull' | 'sync' | 'unlink' | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<GithubSyncResult | null>(null)
  const [confirmUnlink, setConfirmUnlink] = useState(false)
  const redirect = `/project/${projectId}`

  const run = useCallback(
    (kind: 'pull' | 'sync') => {
      setInflight(kind)
      setError(null)
      setResult(null)
      const request =
        kind === 'pull'
          ? pullProject(projectId)
          : syncProject(projectId, message)
      request
        .then(result => {
          setResult(result)
          setMessage('')
          onChange()
        })
        .catch(err => setError(errorCode(err)))
        .finally(() => setInflight(null))
    },
    [projectId, message, onChange]
  )

  const handleUnlink = useCallback(() => {
    setInflight('unlink')
    setError(null)
    unlinkProject(projectId)
      .then(onUnlinked)
      .catch(err => {
        setError(errorCode(err))
        setInflight(null)
      })
  }, [projectId, onUnlinked])

  const remoteCommits = status.remoteCommits || []

  return (
    <>
      <p>
        {t('github_repo')}:{' '}
        <a href={status.repo.htmlUrl} target="_blank" rel="noopener noreferrer">
          {status.repo.fullName}
        </a>{' '}
        (<code>{status.repo.branch}</code>)
        {status.lastSyncedAt && (
          <>
            <br />
            <small className="text-muted">
              {t('github_last_synced', {
                date: new Date(status.lastSyncedAt).toLocaleString(),
              })}
            </small>
          </>
        )}
      </p>

      {!status.userLinked ? (
        <LinkAccountPrompt redirect={redirect} />
      ) : (
        <>
          {status.error && (
            <GithubError code={status.error} redirect={redirect} />
          )}
          {status.diverged && (
            <Notification
              type="warning"
              content={t('github_repository_diverged')}
            />
          )}
          {result && <SyncResult result={result} />}
          {error && <GithubError code={error} redirect={redirect} />}

          {!status.error && (
            <>
              <h4 className="h5 mt-3">{t('recent_commits_in_github')}</h4>
              {remoteCommits.length === 0 ? (
                <p className="text-muted">{t('no_new_commits_in_github')}</p>
              ) : (
                <ul className="list-unstyled">
                  {remoteCommits.map(commit => (
                    <li key={commit.sha} className="mb-2">
                      <a
                        href={commit.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <code>{commit.sha.slice(0, 7)}</code>
                      </a>{' '}
                      {commit.message.split('\n')[0]}
                      <br />
                      <small className="text-muted">
                        {commit.author}
                        {commit.date &&
                          ` · ${new Date(commit.date).toLocaleString()}`}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
              {write && remoteCommits.length > 0 && (
                <OLButton
                  variant="secondary"
                  onClick={() => run('pull')}
                  isLoading={inflight === 'pull'}
                  disabled={inflight !== null}
                  className="mb-3"
                >
                  {t('pull_github_changes_into_sharelatex', { appName })}
                </OLButton>
              )}

              {write && (
                <>
                  <h4 className="h5 mt-3">
                    {t('push_sharelatex_changes_to_github', { appName })}
                  </h4>
                  <p className="small text-muted">
                    {status.hasLocalChanges
                      ? t('github_sync_local_changes', { appName })
                      : t('github_sync_no_local_changes', { appName })}{' '}
                    {t('sync_project_to_github_explanation', { appName })}
                  </p>
                  <OLFormGroup controlId="github-commit-message">
                    <OLFormControl
                      as="textarea"
                      rows={3}
                      value={message}
                      placeholder={t('github_commit_message_placeholder', {
                        appName,
                      })}
                      onChange={e => setMessage(e.target.value)}
                      disabled={inflight !== null}
                    />
                  </OLFormGroup>
                  <OLButton
                    variant="primary"
                    onClick={() => run('sync')}
                    isLoading={inflight === 'sync'}
                    disabled={inflight !== null}
                  >
                    {t('push_sharelatex_changes_to_github', { appName })}
                  </OLButton>
                  {inflight === 'sync' && (
                    <p className="small text-muted mt-2">
                      {t('importing_and_merging_changes_in_github')}
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}

      {admin && (
        <div className="mt-4 pt-3 border-top">
          {confirmUnlink ? (
            <>
              <p className="small">
                {t('github_unlink_project_confirm', {
                  repo: status.repo.fullName,
                })}
              </p>
              <OLButton
                variant="secondary"
                size="sm"
                onClick={() => setConfirmUnlink(false)}
                disabled={inflight !== null}
                className="me-2"
              >
                {t('cancel')}
              </OLButton>
              <OLButton
                variant="danger"
                size="sm"
                onClick={handleUnlink}
                isLoading={inflight === 'unlink'}
                disabled={inflight !== null}
              >
                {t('unlink_github_repository')}
              </OLButton>
            </>
          ) : (
            <OLButton
              variant="danger-ghost"
              size="sm"
              onClick={() => setConfirmUnlink(true)}
              disabled={inflight !== null}
            >
              {t('unlink_github_repository')}
            </OLButton>
          )}
        </div>
      )}
    </>
  )
}

export default function GithubSyncModal({ onHide }: { onHide: () => void }) {
  const { t } = useTranslation()
  const { projectId, name: projectName } = useProjectContext()
  const { admin } = usePermissionsContext()
  const [status, setStatus] = useState<GithubProjectStatus | null>(null)
  const [userLinked, setUserLinked] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    setError(null)
    Promise.all([getProjectStatus(projectId), getUserStatus()])
      .then(([projectStatus, userStatus]) => {
        setStatus(projectStatus)
        setUserLinked(userStatus.linked)
      })
      .catch(err => setError(errorCode(err)))
  }, [projectId])

  useEffect(() => {
    refresh()
  }, [refresh])

  let body
  if (error) {
    body = <GithubError code={error} redirect={`/project/${projectId}`} />
  } else if (!status || userLinked === null) {
    body = <LoadingSpinner loadingText={t('checking_project_github_status')} />
  } else if (status.linked) {
    body = (
      <LinkedProject
        projectId={projectId}
        status={status}
        onChange={refresh}
        onUnlinked={refresh}
      />
    )
  } else if (!admin) {
    body = <p>{t('only_project_owner_can_link_github')}</p>
  } else if (!userLinked) {
    body = <LinkAccountPrompt redirect={`/project/${projectId}`} />
  } else {
    body = (
      <ExportForm
        projectId={projectId}
        projectName={projectName}
        onExported={refresh}
      />
    )
  }

  return (
    <OLModal show onHide={onHide} size="lg">
      <OLModalHeader closeButton>
        <OLModalTitle>{t('github_integration')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>{body}</OLModalBody>
      <OLModalFooter>
        <OLButton variant="secondary" onClick={onHide}>
          {t('close')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}
