import { useCallback, useRef } from 'react'
import { postJSON } from '@/infrastructure/fetch-json'
import { useProjectContext } from '@/shared/context/project-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { ToolCall } from '../api'
import { getEditorView, insertText, replaceRange } from '../editor-bridge'

// largest part of a file returned by read_file
const MAX_READ_CHARS = 30000
const MAX_SEARCH_RESULTS = 100

export type Proposal =
  | { type: 'edit'; path: string; oldText: string; newText: string }
  | { type: 'create'; path: string; content: string }

/**
 * Asks the user to accept a change. Resolves with true when it is accepted.
 */
export type ConfirmProposal = (proposal: Proposal) => Promise<boolean>

export type ToolResult = {
  content: string
  // short description, for the user
  summary: string
  ok: boolean
}

class ToolError extends Error {}

function normalizePath(path: unknown) {
  if (typeof path !== 'string' || !path.trim()) {
    throw new ToolError('Missing path.')
  }
  return path.trim().replace(/^\.?\/+/, '')
}

function stringArg(value: unknown, name: string, { allowEmpty = false } = {}) {
  if (typeof value !== 'string' || (!allowEmpty && !value)) {
    throw new ToolError(`Missing ${name}.`)
  }
  return value
}

const LINE_NUMBER_RX = /^ *\d+\| ?/

/**
 * Small models copy the line numbers of compile errors or of earlier answers
 * into old_text / new_text: remove them when every line has one.
 */
export function stripLineNumbers(text: string) {
  const lines = text.split('\n')
  const numbered = lines.filter(line => line !== '')
  if (numbered.length === 0 || !numbered.every(l => LINE_NUMBER_RX.test(l))) {
    return text
  }
  return lines.map(line => line.replace(LINE_NUMBER_RX, '')).join('\n')
}

function countOccurrences(text: string, search: string) {
  let count = 0
  for (
    let index = text.indexOf(search);
    index !== -1;
    index = text.indexOf(search, index + 1)
  ) {
    count++
  }
  return count
}

function sleep(ms: number) {
  return new Promise(resolve => window.setTimeout(resolve, ms))
}

/**
 * Runs the tools that the model calls in the chat (see AiAssistTools.mjs).
 */
export function useAgentTools(confirm: ConfirmProposal) {
  const { projectId, projectSnapshot } = useProjectContext()
  const { findEntityByPath } = useFileTreePathContext()
  const { fileTreeData } = useFileTreeData()
  const { openDocWithId } = useEditorManagerContext()
  const { currentDocumentId } = useEditorOpenDocContext()

  // the callbacks run across renders: keep the latest values
  const latest = useRef({ findEntityByPath, currentDocumentId, fileTreeData })
  latest.current = { findEntityByPath, currentDocumentId, fileTreeData }

  const findDoc = useCallback((path: string) => {
    const entity = latest.current.findEntityByPath(path)
    if (!entity) {
      throw new ToolError(
        `The file ${path} does not exist. Use list_files to see the files of the project.`
      )
    }
    if (entity.type !== 'doc') {
      throw new ToolError(`${path} is not a text file: it cannot be read.`)
    }
    return entity.entity._id
  }, [])

  // live content when the file is open in the editor, otherwise the last
  // saved version
  const readContent = useCallback(
    async (path: string, { refresh = true } = {}) => {
      const docId = findDoc(path)
      const view = getEditorView()
      if (view && latest.current.currentDocumentId === docId) {
        return view.state.doc.toString()
      }
      if (refresh) {
        await projectSnapshot.refresh()
      }
      const content = projectSnapshot.getDocContents(path)
      if (content == null) {
        throw new ToolError(`The file ${path} cannot be read.`)
      }
      return content
    },
    [findDoc, projectSnapshot]
  )

  // opens a doc in the editor, and waits until the editor shows it
  const openInEditor = useCallback(
    async (docId: string) => {
      if (latest.current.currentDocumentId !== docId) {
        await openDocWithId(docId)
      }
      for (let i = 0; i < 100; i++) {
        const view = getEditorView()
        if (view && latest.current.currentDocumentId === docId) {
          // let the editor load the content of the doc
          await sleep(50)
          return view
        }
        await sleep(100)
      }
      throw new ToolError('The file could not be opened in the editor.')
    },
    [openDocWithId]
  )

  const listFiles = useCallback(async (): Promise<ToolResult> => {
    await projectSnapshot.refresh()
    const docs = projectSnapshot.getDocPaths().sort()
    const others = projectSnapshot
      .getBinaryFilePathsWithHash()
      .map(f => f.path)
      .sort()
    let content = `Text files:\n${docs.join('\n') || '(none)'}`
    if (others.length) {
      content += `\n\nOther files:\n${others.join('\n')}`
    }
    return { content, summary: `${docs.length + others.length}`, ok: true }
  }, [projectSnapshot])

  const readFile = useCallback(
    async (args: Record<string, unknown>): Promise<ToolResult> => {
      const path = normalizePath(args.path)
      const lines = (await readContent(path)).split('\n')
      const start = Math.max(1, Number(args.start_line) || 1)
      const requestedEnd = Math.min(
        lines.length,
        Number(args.end_line) || lines.length
      )
      if (start > lines.length) {
        throw new ToolError(`${path} has only ${lines.length} lines.`)
      }
      const out: string[] = []
      let size = 0
      let end = start - 1
      for (let n = start; n <= requestedEnd; n++) {
        const line = lines[n - 1]
        if (size + line.length > MAX_READ_CHARS && out.length > 0) break
        out.push(line)
        size += line.length + 1
        end = n
      }
      let content = `${path} (${lines.length} lines), lines ${start}-${end}:\n${out.join('\n')}`
      if (end < lines.length) {
        content += `\n[The file continues: read from line ${end + 1}.]`
      }
      return { content, summary: `${start}-${end}`, ok: true }
    },
    [readContent]
  )

  const searchProject = useCallback(
    async (args: Record<string, unknown>): Promise<ToolResult> => {
      const query = stringArg(args.query, 'query').toLowerCase()
      await projectSnapshot.refresh()
      const results: string[] = []
      for (const path of projectSnapshot.getDocPaths().sort()) {
        let content: string | null
        try {
          content = await readContent(path, { refresh: false })
        } catch {
          continue
        }
        const lines = content.split('\n')
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(query)) {
            results.push(`${path}:${i + 1}: ${lines[i].trim().slice(0, 300)}`)
            if (results.length >= MAX_SEARCH_RESULTS) break
          }
        }
        if (results.length >= MAX_SEARCH_RESULTS) break
      }
      return {
        content: results.length
          ? results.join('\n') +
            (results.length >= MAX_SEARCH_RESULTS
              ? '\n[More results not shown: search a more specific text.]'
              : '')
          : 'No results.',
        summary: `${results.length}`,
        ok: true,
      }
    },
    [projectSnapshot, readContent]
  )

  const editFile = useCallback(
    async (args: Record<string, unknown>): Promise<ToolResult> => {
      const path = normalizePath(args.path)
      let oldText = stringArg(args.old_text, 'old_text', { allowEmpty: true })
      let newText = stringArg(args.new_text, 'new_text', { allowEmpty: true })
      const docId = findDoc(path)
      const current = await readContent(path)
      if (oldText && !current.includes(oldText)) {
        const stripped = stripLineNumbers(oldText)
        if (stripped !== oldText && current.includes(stripped)) {
          oldText = stripped
          newText = stripLineNumbers(newText)
        }
      }
      if (oldText === '' && current.trim() !== '') {
        throw new ToolError(
          'old_text is empty, but the file is not: give the text to replace.'
        )
      }
      if (oldText !== '') {
        const count = countOccurrences(current, oldText)
        if (count === 0) {
          throw new ToolError(
            `old_text was not found in ${path}. Read the file again and copy the text exactly, without line numbers.`
          )
        }
        if (count > 1) {
          throw new ToolError(
            `old_text appears ${count} times in ${path}: include more lines around it to make it unique.`
          )
        }
      }
      if (oldText === newText) {
        throw new ToolError('old_text and new_text are the same.')
      }

      if (!(await confirm({ type: 'edit', path, oldText, newText }))) {
        return {
          content: 'The user rejected this edit. The file was not changed.',
          summary: 'rejected',
          ok: false,
        }
      }

      const view = await openInEditor(docId)
      const content = view.state.doc.toString()
      let applied: boolean
      if (oldText === '') {
        applied = insertText(newText, view, content.length)
      } else {
        const from = content.indexOf(oldText)
        applied =
          from !== -1 &&
          countOccurrences(content, oldText) === 1 &&
          replaceRange(from, from + oldText.length, oldText, newText, view)
      }
      if (!applied) {
        throw new ToolError(
          `${path} changed before the edit could be applied. Read it again.`
        )
      }
      return {
        content: `The edit was applied to ${path}.`,
        summary: 'applied',
        ok: true,
      }
    },
    [confirm, findDoc, readContent, openInEditor]
  )

  const createFile = useCallback(
    async (args: Record<string, unknown>): Promise<ToolResult> => {
      const path = normalizePath(args.path)
      const content = stringArg(args.content, 'content', { allowEmpty: true })
      if (latest.current.findEntityByPath(path)) {
        throw new ToolError(
          `${path} already exists: use edit_file to change it.`
        )
      }
      const slash = path.lastIndexOf('/')
      const name = path.slice(slash + 1)
      let parentFolderId = latest.current.fileTreeData?._id
      if (slash !== -1) {
        const folder = latest.current.findEntityByPath(path.slice(0, slash))
        if (!folder || folder.type !== 'folder') {
          throw new ToolError(
            `The folder ${path.slice(0, slash)} does not exist.`
          )
        }
        parentFolderId = folder.entity._id
      }
      if (!name || !parentFolderId) {
        throw new ToolError(`Invalid path: ${path}.`)
      }

      if (!(await confirm({ type: 'create', path, content }))) {
        return {
          content: 'The user rejected the creation of this file.',
          summary: 'rejected',
          ok: false,
        }
      }

      const doc = await postJSON<{ _id: string }>(`/project/${projectId}/doc`, {
        body: { name, parent_folder_id: parentFolderId },
      })
      // wait for the file tree to know the new doc
      for (let i = 0; i < 50 && !latest.current.findEntityByPath(path); i++) {
        await sleep(100)
      }
      if (content) {
        const view = await openInEditor(doc._id)
        insertText(content, view, 0)
      }
      return {
        content: `The file ${path} was created.`,
        summary: 'created',
        ok: true,
      }
    },
    [confirm, projectId, openInEditor]
  )

  return useCallback(
    async (call: ToolCall): Promise<ToolResult> => {
      try {
        switch (call.name) {
          case 'list_files':
            return await listFiles()
          case 'read_file':
            return await readFile(call.arguments)
          case 'search_project':
            return await searchProject(call.arguments)
          case 'edit_file':
            return await editFile(call.arguments)
          case 'create_file':
            return await createFile(call.arguments)
          default:
            return {
              content: `Unknown tool: ${call.name}`,
              summary: 'error',
              ok: false,
            }
        }
      } catch (err) {
        const message =
          err instanceof ToolError
            ? err.message
            : `The tool failed: ${err instanceof Error ? err.message : String(err)}`
        return { content: `Error: ${message}`, summary: 'error', ok: false }
      }
    },
    [listFiles, readFile, searchProject, editFile, createFile]
  )
}
