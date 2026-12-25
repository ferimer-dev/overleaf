import { expressify } from '@overleaf/promise-utils'
import {
  z,
  zz,
  parseReq,
} from '../../../../app/src/infrastructure/Validation.mjs'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import ChatApiHandler from '../../../../app/src/Features/Chat/ChatApiHandler.mjs'
import ChatManager from '../../../../app/src/Features/Chat/ChatManager.mjs'
import CollaboratorsGetter from '../../../../app/src/Features/Collaborators/CollaboratorsGetter.mjs'
import CollaboratorsHandler from '../../../../app/src/Features/Collaborators/CollaboratorsHandler.mjs'
import PrivilegeLevels from '../../../../app/src/Features/Authorization/PrivilegeLevels.mjs'
import DocstoreManager from '../../../../app/src/Features/Docstore/DocstoreManager.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import EditorRealTimeController from '../../../../app/src/Features/Editor/EditorRealTimeController.mjs'
import ProjectGetter from '../../../../app/src/Features/Project/ProjectGetter.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'
import UserInfoController from '../../../../app/src/Features/User/UserInfoController.mjs'
import UserInfoManager from '../../../../app/src/Features/User/UserInfoManager.mjs'
import { Project } from '../../../../app/src/models/Project.mjs'

const GUESTS_KEY = '__guests__'
const MAX_COMMENT_LENGTH = 10 * 1024

const projectParams = z.object({ project_id: zz.objectId() })
const docParams = projectParams.extend({ doc_id: zz.objectId() })
const threadParams = projectParams.extend({ thread_id: zz.objectId() })
const docThreadParams = docParams.extend({ thread_id: zz.objectId() })
const messageParams = threadParams.extend({ message_id: zz.objectId() })
const contentBody = z.object({
  content: z.string().trim().min(1).max(MAX_COMMENT_LENGTH),
})

const projectSchema = z.object({ params: projectParams })
const docThreadSchema = z.object({ params: docThreadParams })
const messageSchema = z.object({ params: messageParams })
const sendCommentSchema = z.object({ params: threadParams, body: contentBody })
const editMessageSchema = z.object({ params: messageParams, body: contentBody })
const acceptChangesSchema = z.object({
  params: docParams,
  body: z.object({ change_ids: z.array(z.string().min(1)).min(1).max(5000) }),
})
const trackChangesSchema = z.object({
  params: projectParams,
  body: z.object({
    // legacy format: on or off for everyone
    on: z.boolean().optional(),
    on_for: z.record(z.string(), z.boolean().nullish()).optional(),
    on_for_guests: z.boolean().optional(),
  }),
})

function getUserId(req) {
  return SessionManager.getLoggedInUserId(req.session)
}

async function formatUser(userId) {
  const user = await UserInfoManager.promises.getPersonalInfo(userId)
  return UserInfoController.formatPersonalInfo(user)
}

/**
 * Ranges are kept in redis while a doc is being edited: flush them so that
 * docstore has the latest ones.
 */
async function flushProject(projectId) {
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
}

async function getThreads(req, res) {
  const { project_id: projectId } = parseReq(req, projectSchema).params
  const threads = await ChatApiHandler.promises.getThreads(projectId)
  await ChatManager.promises.injectUserInfoIntoThreads(threads)
  res.json(threads)
}

async function getRanges(req, res) {
  const { project_id: projectId } = parseReq(req, projectSchema).params
  await flushProject(projectId)
  const docs = await DocstoreManager.promises.getAllRanges(projectId)
  res.json(
    docs.map(doc => ({ id: doc._id.toString(), ranges: doc.ranges || {} }))
  )
}

async function getChangesUsers(req, res) {
  const { project_id: projectId } = parseReq(req, projectSchema).params
  await flushProject(projectId)
  const userIds =
    await DocstoreManager.promises.getTrackedChangesUserIds(projectId)
  const users = await UserGetter.promises.getUsers(
    userIds.filter(id => /^[0-9a-f]{24}$/.test(id)),
    { _id: true, first_name: true, last_name: true, email: true }
  )
  res.json(users.map(user => UserInfoController.formatPersonalInfo(user)))
}

/**
 * Turns track changes on or off, for some members and/or for guests (users
 * with a sharing link). Reviewers always have it on.
 */
async function setTrackChanges(req, res) {
  const { params, body } = parseReq(req, trackChangesSchema)
  const { project_id: projectId } = params
  const project = await ProjectGetter.promises.getProject(projectId, {
    track_changes: true,
  })
  const members =
    await CollaboratorsGetter.promises.getMemberIdsWithPrivilegeLevels(
      projectId
    )
  const reviewers = members
    .filter(m => m.privilegeLevel === PrivilegeLevels.REVIEW)
    .map(m => m.id.toString())

  let state
  if (body.on != null && body.on_for == null && body.on_for_guests == null) {
    state = body.on
  } else {
    state =
      await CollaboratorsHandler.promises.convertTrackChangesToExplicitFormat(
        projectId,
        project?.track_changes
      )
    const memberIds = new Set(members.map(m => m.id.toString()))
    for (const [userId, value] of Object.entries(body.on_for || {})) {
      if (!memberIds.has(userId)) continue
      if (value) {
        state[userId] = true
      } else {
        delete state[userId]
      }
    }
    if (body.on_for_guests != null) {
      if (body.on_for_guests) {
        state[GUESTS_KEY] = true
      } else {
        delete state[GUESTS_KEY]
      }
    }
  }
  if (reviewers.length > 0) {
    if (state === true) {
      // already on for everyone
    } else {
      if (state === false) state = {}
      for (const id of reviewers) state[id] = true
    }
  }

  await Project.updateOne(
    { _id: projectId },
    { $set: { track_changes: state } }
  ).exec()
  EditorRealTimeController.emitToRoom(projectId, 'toggle-track-changes', state)
  res.sendStatus(204)
}

async function acceptChanges(req, res) {
  const { params, body } = parseReq(req, acceptChangesSchema)
  const { project_id: projectId, doc_id: docId } = params
  const userId = getUserId(req)
  await DocumentUpdaterHandler.promises.acceptChanges(
    projectId,
    docId,
    body.change_ids,
    userId
  )
  EditorRealTimeController.emitToRoom(
    projectId,
    'accept-changes',
    docId,
    body.change_ids
  )
  res.sendStatus(204)
}

async function sendComment(req, res) {
  const { params, body } = parseReq(req, sendCommentSchema)
  const { project_id: projectId, thread_id: threadId } = params
  const userId = getUserId(req)
  if (!userId) return res.sendStatus(403)
  const comment = await ChatApiHandler.promises.sendComment(
    projectId,
    threadId,
    userId,
    body.content
  )
  comment.user = await formatUser(userId)
  EditorRealTimeController.emitToRoom(
    projectId,
    'new-comment',
    threadId,
    comment
  )
  res.sendStatus(204)
}

async function editMessage(req, res) {
  const { params, body } = parseReq(req, editMessageSchema)
  const {
    project_id: projectId,
    thread_id: threadId,
    message_id: messageId,
  } = params
  const userId = getUserId(req)
  if (!userId) return res.sendStatus(403)
  // the chat service only edits the message if this user wrote it
  await ChatApiHandler.promises.editMessage(
    projectId,
    threadId,
    messageId,
    userId,
    body.content
  )
  EditorRealTimeController.emitToRoom(
    projectId,
    'edit-message',
    threadId,
    messageId,
    body.content
  )
  res.sendStatus(204)
}

async function deleteMessage(req, res) {
  const {
    project_id: projectId,
    thread_id: threadId,
    message_id: messageId,
  } = parseReq(req, messageSchema).params
  await ChatApiHandler.promises.deleteMessage(projectId, threadId, messageId)
  EditorRealTimeController.emitToRoom(
    projectId,
    'delete-message',
    threadId,
    messageId
  )
  res.sendStatus(204)
}

async function deleteOwnMessage(req, res) {
  const {
    project_id: projectId,
    thread_id: threadId,
    message_id: messageId,
  } = parseReq(req, messageSchema).params
  const userId = getUserId(req)
  if (!userId) return res.sendStatus(403)
  await ChatApiHandler.promises.deleteUserMessage(
    projectId,
    threadId,
    userId,
    messageId
  )
  EditorRealTimeController.emitToRoom(
    projectId,
    'delete-message',
    threadId,
    messageId
  )
  res.sendStatus(204)
}

async function resolveThread(req, res) {
  const {
    project_id: projectId,
    doc_id: docId,
    thread_id: threadId,
  } = parseReq(req, docThreadSchema).params
  const userId = getUserId(req)
  await ChatApiHandler.promises.resolveThread(projectId, threadId, userId)
  await DocumentUpdaterHandler.promises.resolveThread(
    projectId,
    docId,
    threadId,
    userId
  )
  const user = await formatUser(userId)
  EditorRealTimeController.emitToRoom(
    projectId,
    'resolve-thread',
    threadId,
    user
  )
  res.sendStatus(204)
}

async function reopenThread(req, res) {
  const {
    project_id: projectId,
    doc_id: docId,
    thread_id: threadId,
  } = parseReq(req, docThreadSchema).params
  const userId = getUserId(req)
  await ChatApiHandler.promises.reopenThread(projectId, threadId)
  await DocumentUpdaterHandler.promises.reopenThread(
    projectId,
    docId,
    threadId,
    userId
  )
  EditorRealTimeController.emitToRoom(projectId, 'reopen-thread', threadId)
  res.sendStatus(204)
}

async function deleteThread(req, res) {
  const {
    project_id: projectId,
    doc_id: docId,
    thread_id: threadId,
  } = parseReq(req, docThreadSchema).params
  const userId = getUserId(req)
  // remove the comment from the doc first: a thread without messages would
  // otherwise be shown as an empty comment
  await DocumentUpdaterHandler.promises.deleteThread(
    projectId,
    docId,
    threadId,
    userId
  )
  await ChatApiHandler.promises.deleteThread(projectId, threadId)
  EditorRealTimeController.emitToRoom(projectId, 'delete-thread', threadId)
  res.sendStatus(204)
}

export default {
  getThreads: expressify(getThreads),
  getRanges: expressify(getRanges),
  getChangesUsers: expressify(getChangesUsers),
  setTrackChanges: expressify(setTrackChanges),
  acceptChanges: expressify(acceptChanges),
  sendComment: expressify(sendComment),
  editMessage: expressify(editMessage),
  deleteMessage: expressify(deleteMessage),
  deleteOwnMessage: expressify(deleteOwnMessage),
  resolveThread: expressify(resolveThread),
  reopenThread: expressify(reopenThread),
  deleteThread: expressify(deleteThread),
}
