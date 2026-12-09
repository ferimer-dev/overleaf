import { FormEventHandler, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import FileTreeModalCreateFileMode from '@/features/file-tree/components/file-tree-create/file-tree-modal-create-file-mode'
import FileTreeCreateNameProvider, {
  useFileTreeCreateName,
} from '@/features/file-tree/contexts/file-tree-create-name'
import { useFileTreeCreateForm } from '@/features/file-tree/contexts/file-tree-create-form'
import { useFileTreeActionable } from '@/features/file-tree/contexts/file-tree-actionable'
import FileTreeCreateNameInput from '@/features/file-tree/components/file-tree-create/file-tree-create-name-input'
import ErrorMessage from '@/features/file-tree/components/file-tree-create/error-message'
import { useReferencesContext } from '@/features/ide-react/context/references-context'
import { FetchError } from '@/infrastructure/fetch-json'
import { FullSizeLoadingSpinner } from '@/shared/components/loading-spinner'
import Notification from '@/shared/components/notification'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormGroup from '@/shared/components/ol/ol-form-group'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import * as eventTracking from '@/infrastructure/event-tracking'
import getMeta from '@/utils/meta'
import {
  getStatus,
  listGroups,
  SETTINGS_PATH,
  ZoteroFormat,
  ZoteroGroup,
  ZoteroStatus,
} from '../api'

const MODE = 'zotero'
const PERSONAL_LIBRARY = ''

export function CreateFileMode() {
  const { t } = useTranslation()
  const { hasZoteroFeature } = getMeta('ol-ExposedSettings')
  if (!hasZoteroFeature) {
    return null
  }
  return (
    <FileTreeModalCreateFileMode
      mode={MODE}
      icon="menu_book"
      label={t('from_provider', { provider: t('zotero') })}
    />
  )
}

export function CreateFilePane() {
  const { newFileCreateMode } = useFileTreeActionable()
  if (newFileCreateMode !== MODE) {
    return null
  }
  return (
    <FileTreeCreateNameProvider initialName="references.bib">
      <ZoteroImportForm />
    </FileTreeCreateNameProvider>
  )
}

function ZoteroImportForm() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<ZoteroStatus | null>(null)
  const [statusError, setStatusError] = useState(false)

  useEffect(() => {
    getStatus()
      .then(setStatus)
      .catch(() => setStatusError(true))
  }, [])

  if (statusError) {
    return (
      <Notification
        type="error"
        className="mt-3"
        content={t('generic_something_went_wrong')}
      />
    )
  }
  if (!status) {
    return <FullSizeLoadingSpinner delay={500} />
  }
  if (!status.linked) {
    return <ZoteroNotLinked />
  }
  return <ZoteroLibraryForm />
}

function ZoteroNotLinked() {
  const { t } = useTranslation()
  const { setValid } = useFileTreeCreateForm()

  useEffect(() => {
    setValid(false)
  }, [setValid])

  return (
    <div className="mt-3">
      <p>{t('zotero_link_account_to_import')}</p>
      <OLButton
        variant="primary"
        href={SETTINGS_PATH}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t('link_to_zotero')}
      </OLButton>
    </div>
  )
}

function ZoteroLibraryForm() {
  const { t } = useTranslation()
  const { name, validName } = useFileTreeCreateName()
  const { setValid } = useFileTreeCreateForm()
  const { finishCreatingLinkedFile, error, inFlight } = useFileTreeActionable()
  const { indexAllReferences } = useReferencesContext()

  const [groups, setGroups] = useState<ZoteroGroup[] | null>(null)
  const [groupsError, setGroupsError] = useState(false)
  const [library, setLibrary] = useState(PERSONAL_LIBRARY)
  const [format, setFormat] = useState<ZoteroFormat>('bibtex')

  useEffect(() => {
    listGroups()
      .then(({ groups }) => setGroups(groups))
      .catch(() => {
        setGroups([])
        setGroupsError(true)
      })
  }, [])

  useEffect(() => {
    setValid(validName)
  }, [setValid, validName])

  const handleSubmit: FormEventHandler = event => {
    event.preventDefault()
    eventTracking.sendMB('new-file-created', {
      method: MODE,
      extension: name.split('.').length > 1 ? name.split('.').pop() : '',
    })
    const data: { format: ZoteroFormat; group_id?: string } = { format }
    if (library !== PERSONAL_LIBRARY) {
      data.group_id = library
    }
    finishCreatingLinkedFile({ name, provider: MODE, data }).then(result => {
      if (result) {
        indexAllReferences(false)
      }
    })
  }

  return (
    <form
      className="form-controls"
      id="create-file"
      noValidate
      onSubmit={handleSubmit}
    >
      <OLFormGroup controlId="zotero-library">
        <OLFormLabel>{t('zotero_library')}</OLFormLabel>
        <OLFormSelect
          value={library}
          disabled={groups === null}
          onChange={event => setLibrary(event.target.value)}
        >
          <option value={PERSONAL_LIBRARY}>{t('personal_library')}</option>
          {(groups || []).map(group => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
        </OLFormSelect>
        {groupsError && (
          <Notification
            type="warning"
            className="mt-2"
            content={t('zotero_groups_loading_error')}
          />
        )}
      </OLFormGroup>

      <OLFormGroup controlId="zotero-format">
        <OLFormLabel>{t('format')}</OLFormLabel>
        <OLFormSelect
          value={format}
          onChange={event => setFormat(event.target.value as ZoteroFormat)}
        >
          <option value="bibtex">{t('bibtex')}</option>
          <option value="biblatex">{t('biblatex')}</option>
        </OLFormSelect>
      </OLFormGroup>

      <FileTreeCreateNameInput
        label={t('file_name_in_this_project')}
        placeholder="references.bib"
        error={error}
        inFlight={inFlight}
      />

      {error && <ZoteroErrorMessage error={error} />}
    </form>
  )
}

function ZoteroErrorMessage({
  error,
}: {
  error: string | Record<string, any>
}) {
  const { t } = useTranslation()
  if (error instanceof FetchError) {
    if (error.data?.relink) {
      return (
        <Notification
          type="error"
          className="mt-3"
          content={
            <>
              {t('zotero_reference_loading_error_forbidden')}{' '}
              <a href={SETTINGS_PATH} target="_blank" rel="noopener noreferrer">
                {t('account_settings')}
              </a>
            </>
          }
        />
      )
    }
    if (error.response?.status === 429) {
      return (
        <Notification
          type="error"
          className="mt-3"
          content={t('too_many_requests')}
        />
      )
    }
    if (error.response?.status === 502 || error.response?.status === 404) {
      return (
        <Notification
          type="error"
          className="mt-3"
          content={t('zotero_reference_loading_error')}
        />
      )
    }
  }
  return <ErrorMessage error={error} />
}
