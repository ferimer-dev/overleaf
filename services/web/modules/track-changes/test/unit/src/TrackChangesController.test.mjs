import { beforeEach, describe, expect, it, vi } from 'vitest'

const MODULE_PATH = '../../../app/src/TrackChangesController.mjs'
const APP = '../../../../../app/src'

const projectId = '5f0c9d4e8b1a2c3d4e5f6a7b'
const docId = '5f0c9d4e8b1a2c3d4e5f6a7c'
const threadId = '5f0c9d4e8b1a2c3d4e5f6a7d'
const messageId = '5f0c9d4e8b1a2c3d4e5f6a7e'
const ownerId = '5f0c9d4e8b1a2c3d4e5f6a01'
const editorId = '5f0c9d4e8b1a2c3d4e5f6a02'
const reviewerId = '5f0c9d4e8b1a2c3d4e5f6a03'

function mockResponse() {
  const res = {
    statusCode: 200,
    body: undefined,
    done: null,
  }
  res.done = new Promise(resolve => {
    res.sendStatus = code => {
      res.statusCode = code
      resolve()
    }
    res.json = body => {
      res.body = body
      resolve()
    }
  })
  return res
}

async function call(handler, req) {
  const res = mockResponse()
  let error
  await handler({ session: {}, query: {}, body: {}, ...req }, res, err => {
    error = err
  })
  if (error) throw error
  await res.done
  return res
}

describe('TrackChangesController', function () {
  let controller, mocks

  beforeEach(async function () {
    vi.resetModules()
    mocks = {
      project: { track_changes: undefined },
      emitted: [],
      updates: [],
      ChatApiHandler: {
        getThreads: vi.fn(async () => ({
          [threadId]: { messages: [{ user_id: ownerId, content: 'hi' }] },
        })),
        sendComment: vi.fn(async () => ({
          id: messageId,
          content: 'hello',
          user_id: editorId,
          timestamp: 1,
        })),
        editMessage: vi.fn(async () => {}),
        deleteMessage: vi.fn(async () => {}),
        deleteUserMessage: vi.fn(async () => {}),
        resolveThread: vi.fn(async () => {}),
        reopenThread: vi.fn(async () => {}),
        deleteThread: vi.fn(async () => {}),
      },
      DocumentUpdaterHandler: {
        flushProjectToMongo: vi.fn(async () => {}),
        acceptChanges: vi.fn(async () => {}),
        resolveThread: vi.fn(async () => {}),
        reopenThread: vi.fn(async () => {}),
        deleteThread: vi.fn(async () => {}),
      },
      DocstoreManager: {
        getAllRanges: vi.fn(async () => [
          { _id: docId, ranges: { changes: [{ id: 'c1' }] } },
          { _id: 'other', ranges: undefined },
        ]),
        getTrackedChangesUserIds: vi.fn(async () => [
          editorId,
          'anonymous-user',
        ]),
      },
    }

    vi.doMock(`${APP}/Features/Authentication/SessionManager.mjs`, () => ({
      default: { getLoggedInUserId: () => editorId },
    }))
    vi.doMock(`${APP}/Features/Chat/ChatApiHandler.mjs`, () => ({
      default: { promises: mocks.ChatApiHandler },
    }))
    vi.doMock(`${APP}/Features/Chat/ChatManager.mjs`, () => ({
      default: {
        promises: {
          injectUserInfoIntoThreads: vi.fn(async threads => {
            for (const thread of Object.values(threads)) {
              for (const m of thread.messages) m.user = { id: m.user_id }
            }
            return threads
          }),
        },
      },
    }))
    vi.doMock(`${APP}/Features/Collaborators/CollaboratorsGetter.mjs`, () => ({
      default: {
        promises: {
          getMemberIdsWithPrivilegeLevels: vi.fn(async () => [
            { id: ownerId, privilegeLevel: 'owner' },
            { id: editorId, privilegeLevel: 'readAndWrite' },
            { id: reviewerId, privilegeLevel: 'review' },
          ]),
        },
      },
    }))
    vi.doMock(`${APP}/Features/Collaborators/CollaboratorsHandler.mjs`, () => ({
      default: {
        promises: {
          convertTrackChangesToExplicitFormat: vi.fn(async (id, state) =>
            typeof state === 'object'
              ? { ...state }
              : state === true
                ? { [ownerId]: true, [editorId]: true, [reviewerId]: true }
                : {}
          ),
        },
      },
    }))
    vi.doMock(`${APP}/Features/Authorization/PrivilegeLevels.mjs`, () => ({
      default: {
        OWNER: 'owner',
        READ_AND_WRITE: 'readAndWrite',
        REVIEW: 'review',
        READ_ONLY: 'readOnly',
      },
    }))
    vi.doMock(`${APP}/Features/Docstore/DocstoreManager.mjs`, () => ({
      default: { promises: mocks.DocstoreManager },
    }))
    vi.doMock(
      `${APP}/Features/DocumentUpdater/DocumentUpdaterHandler.mjs`,
      () => ({ default: { promises: mocks.DocumentUpdaterHandler } })
    )
    vi.doMock(`${APP}/Features/Editor/EditorRealTimeController.mjs`, () => ({
      default: {
        emitToRoom: (...args) => mocks.emitted.push(args),
      },
    }))
    vi.doMock(`${APP}/Features/Project/ProjectGetter.mjs`, () => ({
      default: { promises: { getProject: vi.fn(async () => mocks.project) } },
    }))
    vi.doMock(`${APP}/Features/User/UserGetter.mjs`, () => ({
      default: {
        promises: {
          getUsers: vi.fn(async ids =>
            ids.map(id => ({ _id: id, first_name: 'Ada', email: 'a@b.c' }))
          ),
        },
      },
    }))
    vi.doMock(`${APP}/Features/User/UserInfoManager.mjs`, () => ({
      default: {
        promises: {
          getPersonalInfo: vi.fn(async id => ({ _id: id, first_name: 'Ada' })),
        },
      },
    }))
    vi.doMock(`${APP}/Features/User/UserInfoController.mjs`, () => ({
      default: {
        formatPersonalInfo: user => ({
          id: user._id.toString(),
          first_name: user.first_name,
          ...(user.email ? { email: user.email } : {}),
        }),
      },
    }))
    vi.doMock(`${APP}/models/Project.mjs`, () => ({
      Project: {
        updateOne: (query, update) => {
          mocks.updates.push(update)
          return { exec: async () => {} }
        },
      },
    }))

    controller = (await import(MODULE_PATH)).default
  })

  describe('setTrackChanges', function () {
    const set = body =>
      call(controller.setTrackChanges, {
        params: { project_id: projectId },
        body,
      })

    it('turns it on for some members, keeping reviewers on', async function () {
      const res = await set({ on_for: { [editorId]: true } })
      expect(res.statusCode).toBe(204)
      const expected = { [editorId]: true, [reviewerId]: true }
      expect(mocks.updates).toEqual([{ $set: { track_changes: expected } }])
      expect(mocks.emitted).toEqual([
        [projectId, 'toggle-track-changes', expected],
      ])
    })

    it('turns it off for a member and on for guests', async function () {
      mocks.project.track_changes = { [ownerId]: true, [editorId]: true }
      await set({
        on_for: { [ownerId]: false, [reviewerId]: false },
        on_for_guests: true,
      })
      expect(mocks.updates[0].$set.track_changes).toEqual({
        [editorId]: true,
        [reviewerId]: true,
        __guests__: true,
      })
    })

    it('ignores users who are not members', async function () {
      await set({ on_for: { '5f0c9d4e8b1a2c3d4e5f6aff': true } })
      expect(mocks.updates[0].$set.track_changes).toEqual({
        [reviewerId]: true,
      })
    })

    it('converts the legacy "on for everyone" state', async function () {
      mocks.project.track_changes = true
      await set({ on_for: { [editorId]: false } })
      expect(mocks.updates[0].$set.track_changes).toEqual({
        [ownerId]: true,
        [reviewerId]: true,
      })
    })

    it('accepts the legacy format', async function () {
      await set({ on: true })
      expect(mocks.updates[0].$set.track_changes).toBe(true)
    })
  })

  it('accepts changes and tells the other clients', async function () {
    const res = await call(controller.acceptChanges, {
      params: { project_id: projectId, doc_id: docId },
      body: { change_ids: ['c1', 'c2'] },
    })
    expect(res.statusCode).toBe(204)
    expect(mocks.DocumentUpdaterHandler.acceptChanges).toHaveBeenCalledWith(
      projectId,
      docId,
      ['c1', 'c2'],
      editorId
    )
    expect(mocks.emitted).toEqual([
      [projectId, 'accept-changes', docId, ['c1', 'c2']],
    ])
  })

  it('rejects an accept without change ids', async function () {
    const error = await call(controller.acceptChanges, {
      params: { project_id: projectId, doc_id: docId },
      body: { change_ids: [] },
    }).catch(err => err)
    expect(error.name).toBe('InvalidRequestError')
    expect(mocks.DocumentUpdaterHandler.acceptChanges).not.toHaveBeenCalled()
  })

  it('returns the ranges of the docs, after flushing', async function () {
    const res = await call(controller.getRanges, {
      params: { project_id: projectId },
    })
    expect(
      mocks.DocumentUpdaterHandler.flushProjectToMongo
    ).toHaveBeenCalledWith(projectId)
    expect(res.body).toEqual([
      { id: docId, ranges: { changes: [{ id: 'c1' }] } },
      { id: 'other', ranges: {} },
    ])
  })

  it('returns the authors of changes, without anonymous users', async function () {
    const res = await call(controller.getChangesUsers, {
      params: { project_id: projectId },
    })
    expect(res.body).toEqual([
      { id: editorId, first_name: 'Ada', email: 'a@b.c' },
    ])
  })

  it('returns the threads with user info', async function () {
    const res = await call(controller.getThreads, {
      params: { project_id: projectId },
    })
    expect(res.body[threadId].messages[0].user).toEqual({ id: ownerId })
  })

  it('sends a comment and broadcasts it with its author', async function () {
    const res = await call(controller.sendComment, {
      params: { project_id: projectId, thread_id: threadId },
      body: { content: '  hello ' },
    })
    expect(res.statusCode).toBe(204)
    expect(mocks.ChatApiHandler.sendComment).toHaveBeenCalledWith(
      projectId,
      threadId,
      editorId,
      'hello'
    )
    expect(mocks.emitted[0][1]).toBe('new-comment')
    expect(mocks.emitted[0][2]).toBe(threadId)
    expect(mocks.emitted[0][3].user).toEqual({
      id: editorId,
      first_name: 'Ada',
    })
  })

  it('rejects an empty comment', async function () {
    const error = await call(controller.sendComment, {
      params: { project_id: projectId, thread_id: threadId },
      body: { content: '   ' },
    }).catch(err => err)
    expect(error.name).toBe('InvalidRequestError')
    expect(mocks.ChatApiHandler.sendComment).not.toHaveBeenCalled()
  })

  it('edits only with the user id of the author', async function () {
    await call(controller.editMessage, {
      params: {
        project_id: projectId,
        thread_id: threadId,
        message_id: messageId,
      },
      body: { content: 'changed' },
    })
    expect(mocks.ChatApiHandler.editMessage).toHaveBeenCalledWith(
      projectId,
      threadId,
      messageId,
      editorId,
      'changed'
    )
    expect(mocks.emitted).toEqual([
      [projectId, 'edit-message', threadId, messageId, 'changed'],
    ])
  })

  it('deletes own messages', async function () {
    await call(controller.deleteOwnMessage, {
      params: {
        project_id: projectId,
        thread_id: threadId,
        message_id: messageId,
      },
    })
    expect(mocks.ChatApiHandler.deleteUserMessage).toHaveBeenCalledWith(
      projectId,
      threadId,
      editorId,
      messageId
    )
    expect(mocks.emitted).toEqual([
      [projectId, 'delete-message', threadId, messageId],
    ])
  })

  it('resolves a thread in chat and in the doc', async function () {
    const params = { project_id: projectId, doc_id: docId, thread_id: threadId }
    await call(controller.resolveThread, { params })
    expect(mocks.ChatApiHandler.resolveThread).toHaveBeenCalledWith(
      projectId,
      threadId,
      editorId
    )
    expect(mocks.DocumentUpdaterHandler.resolveThread).toHaveBeenCalledWith(
      projectId,
      docId,
      threadId,
      editorId
    )
    expect(mocks.emitted).toEqual([
      [
        projectId,
        'resolve-thread',
        threadId,
        { id: editorId, first_name: 'Ada' },
      ],
    ])
  })

  it('reopens and deletes threads', async function () {
    const params = { project_id: projectId, doc_id: docId, thread_id: threadId }
    await call(controller.reopenThread, { params })
    await call(controller.deleteThread, { params })
    expect(mocks.DocumentUpdaterHandler.reopenThread).toHaveBeenCalled()
    expect(mocks.DocumentUpdaterHandler.deleteThread).toHaveBeenCalledWith(
      projectId,
      docId,
      threadId,
      editorId
    )
    expect(mocks.ChatApiHandler.deleteThread).toHaveBeenCalledWith(
      projectId,
      threadId
    )
    expect(mocks.emitted.map(e => e[1])).toEqual([
      'reopen-thread',
      'delete-thread',
    ])
  })
})
