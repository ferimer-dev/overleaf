import logger from '@overleaf/logger'
import { callbackify } from '@overleaf/promise-utils'
import LinkedFilesHandler from '../../../../app/src/Features/LinkedFiles/LinkedFilesHandler.mjs'
import LinkedFilesErrors from '../../../../app/src/Features/LinkedFiles/LinkedFilesErrors.mjs'
import ZoteroApi from './ZoteroApiClient.mjs'
import ZoteroStore from './ZoteroStore.mjs'
import { ZoteroError } from './ZoteroErrors.mjs'

// Linked-file agent for the `zotero` provider: the file holds the BibTeX (or
// BibLaTeX) export of the user's personal Zotero library or of one of their
// group libraries, and can be refreshed from the file view.

const { BadDataError, NotOriginalImporterError, RemoteServiceError } =
  LinkedFilesErrors

const FORMATS = ['bibtex', 'biblatex']
const GROUP_ID_RX = /^\d{1,20}$/

function _getFormat(data) {
  return data.format || 'bibtex'
}

function _sanitizeData(data, importerId) {
  const format = _getFormat(data)
  if (!FORMATS.includes(format)) {
    throw new BadDataError('invalid format')
  }
  const groupId = data.group_id == null ? null : String(data.group_id)
  if (groupId != null && !GROUP_ID_RX.test(groupId)) {
    throw new BadDataError('invalid group_id')
  }
  const sanitized = {
    provider: 'zotero',
    format,
    importer_id: importerId,
    importedAt: data.importedAt,
  }
  if (groupId != null) {
    sanitized.group_id = groupId
  }
  return sanitized
}

// Errors the LinkedFilesController knows how to report: a 403 makes the
// client ask the user to link their account again.
function _toLinkedFileError(err, info) {
  if (!(err instanceof ZoteroError)) {
    return err
  }
  const statusCode =
    {
      not_linked: 403,
      forbidden: 403,
      invalid_api_key: 403,
      not_found: 404,
      rate_limited: 429,
    }[err.code] || 502
  return new RemoteServiceError('zotero request failed', {
    ...info,
    statusCode,
    code: err.code,
  }).withCause(err)
}

async function _getCredentials(userId) {
  const credentials = await ZoteroStore.getCredentials(userId)
  if (!credentials) {
    throw new ZoteroError('not_linked', 'no Zotero account linked')
  }
  return credentials
}

async function _import(projectId, data, name, parentFolderId, userId) {
  try {
    const credentials = await _getCredentials(userId)
    const { content } = await ZoteroApi.exportLibrary(
      credentials.apiKey,
      { groupId: data.group_id, zoteroUserId: credentials.zoteroUserId },
      data.format
    )
    const file = await LinkedFilesHandler.promises.importContent(
      projectId,
      content,
      data,
      name,
      parentFolderId,
      userId
    )
    return file._id
  } catch (err) {
    throw _toLinkedFileError(err, {
      projectId,
      userId,
      groupId: data.group_id,
    })
  }
}

async function createLinkedFile(
  projectId,
  linkedFileData,
  name,
  parentFolderId,
  userId,
  _historySource
) {
  const data = _sanitizeData(linkedFileData, String(userId))
  logger.debug(
    { projectId, userId, groupId: data.group_id, format: data.format },
    'zotero: create linked file'
  )
  return await _import(projectId, data, name, parentFolderId, userId)
}

async function refreshLinkedFile(
  projectId,
  linkedFileData,
  name,
  parentFolderId,
  userId,
  _historySource
) {
  const importerId = linkedFileData.importer_id
  const isPersonalLibrary = linkedFileData.group_id == null
  // A personal library can only be refreshed by its owner: anybody else
  // would replace it with their own library. A group library can be
  // refreshed by any collaborator who has linked Zotero and is a member.
  if (isPersonalLibrary && importerId && importerId !== String(userId)) {
    throw new NotOriginalImporterError('not the original importer')
  }
  const data = _sanitizeData(
    linkedFileData,
    isPersonalLibrary ? importerId || String(userId) : String(userId)
  )
  return await _import(projectId, data, name, parentFolderId, userId)
}

export default {
  createLinkedFile: callbackify(createLinkedFile),
  refreshLinkedFile: callbackify(refreshLinkedFile),
  promises: { createLinkedFile, refreshLinkedFile },
}
