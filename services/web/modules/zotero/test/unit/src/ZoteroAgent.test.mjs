import { beforeEach, describe, expect, it, vi } from 'vitest'

const MODULE_PATH = '../../../app/src/ZoteroAgent.mjs'

describe('ZoteroAgent', function () {
  let agent, credentials, exports, imports, LinkedFilesErrors
  const projectId = '507f1f77bcf86cd799439022'
  const folderId = '507f1f77bcf86cd799439033'
  const alice = '507f1f77bcf86cd799439011'
  const bob = '507f1f77bcf86cd799439012'

  beforeEach(async function () {
    vi.resetModules()
    credentials = {
      [alice]: { apiKey: 'alice-key', zoteroUserId: '111', username: 'alice' },
      [bob]: { apiKey: 'bob-key', zoteroUserId: '222', username: 'bob' },
    }
    exports = []
    imports = []

    vi.doMock(
      '../../../../../app/src/Features/LinkedFiles/LinkedFilesHandler.mjs',
      () => ({
        default: {
          promises: {
            importContent: async (...args) => {
              imports.push(args)
              return { _id: 'file-id' }
            },
          },
        },
      })
    )
    vi.doMock('../../../app/src/ZoteroStore.mjs', () => ({
      default: {
        getCredentials: async userId => credentials[userId] || null,
      },
    }))
    vi.doMock('../../../app/src/ZoteroApiClient.mjs', async () => {
      const { ZoteroError } = await import('../../../app/src/ZoteroErrors.mjs')
      return {
        default: {
          exportLibrary: async (apiKey, library, format) => {
            exports.push({ apiKey, library, format })
            if (library.groupId === '999') {
              throw new ZoteroError('forbidden')
            }
            return { content: `@article{${apiKey}-${format}}\n` }
          },
        },
      }
    })

    LinkedFilesErrors = (
      await import('../../../../../app/src/Features/LinkedFiles/LinkedFilesErrors.mjs')
    ).default
    agent = (await import(MODULE_PATH)).default
  })

  function data(extra = {}) {
    return {
      provider: 'zotero',
      importedAt: '2026-12-09T10:00:00.000Z',
      ...extra,
    }
  }

  it('imports the personal library of the user', async function () {
    const fileId = await agent.promises.createLinkedFile(
      projectId,
      data(),
      'references.bib',
      folderId,
      alice
    )
    expect(fileId).toBe('file-id')
    expect(exports).toEqual([
      {
        apiKey: 'alice-key',
        library: { groupId: undefined, zoteroUserId: '111' },
        format: 'bibtex',
      },
    ])
    const [pid, content, linkedFileData, name, parent, userId] = imports[0]
    expect(pid).toBe(projectId)
    expect(content).toBe('@article{alice-key-bibtex}\n')
    expect(linkedFileData).toEqual({
      provider: 'zotero',
      format: 'bibtex',
      importer_id: alice,
      importedAt: '2026-12-09T10:00:00.000Z',
    })
    expect(name).toBe('references.bib')
    expect(parent).toBe(folderId)
    expect(userId).toBe(alice)
  })

  it('imports a group library as BibLaTeX', async function () {
    await agent.promises.createLinkedFile(
      projectId,
      data({ group_id: '42', format: 'biblatex' }),
      'group.bib',
      folderId,
      alice
    )
    expect(exports[0]).toEqual({
      apiKey: 'alice-key',
      library: { groupId: '42', zoteroUserId: '111' },
      format: 'biblatex',
    })
    expect(imports[0][2]).toMatchObject({ group_id: '42', format: 'biblatex' })
  })

  it('rejects invalid data', async function () {
    for (const bad of [{ format: 'ris' }, { group_id: '../users/1' }]) {
      let error
      try {
        await agent.promises.createLinkedFile(
          projectId,
          data(bad),
          'references.bib',
          folderId,
          alice
        )
      } catch (err) {
        error = err
      }
      expect(error).toBeInstanceOf(LinkedFilesErrors.BadDataError)
    }
    expect(exports).toEqual([])
  })

  it('asks to relink when the user has no Zotero account', async function () {
    delete credentials[alice]
    let error
    try {
      await agent.promises.createLinkedFile(
        projectId,
        data(),
        'references.bib',
        folderId,
        alice
      )
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(LinkedFilesErrors.RemoteServiceError)
    expect(error.info.statusCode).toBe(403)
  })

  it('reports a library the key cannot read as a 403', async function () {
    let error
    try {
      await agent.promises.createLinkedFile(
        projectId,
        data({ group_id: '999' }),
        'references.bib',
        folderId,
        alice
      )
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(LinkedFilesErrors.RemoteServiceError)
    expect(error.info.statusCode).toBe(403)
  })

  it('only lets the importer refresh a personal library', async function () {
    const stored = data({ format: 'bibtex', importer_id: alice })
    let error
    try {
      await agent.promises.refreshLinkedFile(
        projectId,
        stored,
        'references.bib',
        folderId,
        bob
      )
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(LinkedFilesErrors.NotOriginalImporterError)
    expect(exports).toEqual([])

    await agent.promises.refreshLinkedFile(
      projectId,
      stored,
      'references.bib',
      folderId,
      alice
    )
    expect(exports[0].apiKey).toBe('alice-key')
  })

  it('refreshes a group library with the credentials of the current user', async function () {
    await agent.promises.refreshLinkedFile(
      projectId,
      data({ group_id: '42', importer_id: alice }),
      'group.bib',
      folderId,
      bob
    )
    expect(exports[0]).toMatchObject({
      apiKey: 'bob-key',
      library: { groupId: '42' },
    })
    expect(imports[0][2]).toMatchObject({ group_id: '42', importer_id: bob })
  })

  it('defaults to BibTeX for files without a format', async function () {
    await agent.promises.refreshLinkedFile(
      projectId,
      data({ importer_id: alice, group_id: null }),
      'references.bib',
      folderId,
      alice
    )
    expect(exports[0].format).toBe('bibtex')
    expect(imports[0][2]).not.toHaveProperty('group_id')
  })
})
