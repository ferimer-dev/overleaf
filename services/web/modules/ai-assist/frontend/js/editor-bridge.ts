import { EditorView } from '@codemirror/view'
import { EditorSelection } from '@codemirror/state'

/**
 * Gives the assistant components, which are rendered outside of the editor
 * (rail panel, compile logs), access to the editor view of the open document.
 * The view is registered by the `aiAssistEditor` extension.
 */

let currentView: EditorView | null = null
const listeners = new Set<() => void>()

export function setEditorView(view: EditorView | null) {
  currentView = view
  listeners.forEach(listener => listener())
}

export function getEditorView() {
  return currentView
}

export function onEditorViewChange(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export type SelectionInfo = {
  from: number
  to: number
  text: string
  before: string
  after: string
}

/**
 * The main selection (or the cursor) of the editor, with the document text
 * before and after it.
 */
export function getSelectionInfo(
  viewArg?: EditorView | null,
  contextChars = 6000
): SelectionInfo | null {
  const view = viewArg ?? currentView
  if (!view) return null
  const { from, to } = view.state.selection.main
  const doc = view.state.doc
  return {
    from,
    to,
    text: doc.sliceString(from, to),
    before: doc.sliceString(Math.max(0, from - contextChars), from),
    after: doc.sliceString(to, Math.min(doc.length, to + contextChars)),
  }
}

/**
 * Replaces the text between `from` and `to`, if it still is `expected`.
 * Returns false when the document has changed in the meantime.
 */
export function replaceRange(
  from: number,
  to: number,
  expected: string,
  insert: string,
  viewArg?: EditorView | null
) {
  const view = viewArg ?? currentView
  if (!view) return false
  const doc = view.state.doc
  if (to > doc.length || doc.sliceString(from, to) !== expected) {
    // the text has moved: look for it
    const index = doc.toString().indexOf(expected)
    if (!expected || index === -1) return false
    from = index
    to = index + expected.length
  }
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.range(from, from + insert.length),
    scrollIntoView: true,
    userEvent: 'input.ai-assist',
  })
  view.focus()
  return true
}

/**
 * Inserts text at `pos` (default: the cursor, replacing the selection).
 */
export function insertText(
  insert: string,
  viewArg?: EditorView | null,
  pos?: number
) {
  const view = viewArg ?? currentView
  if (!view) return false
  const { from, to } =
    pos === undefined ? view.state.selection.main : { from: pos, to: pos }
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true,
    userEvent: 'input.ai-assist',
  })
  view.focus()
  return true
}

/**
 * Inserts text in a new line after the line where `pos` is.
 */
export function insertAfterLine(
  insert: string,
  pos: number,
  viewArg?: EditorView | null
) {
  const view = viewArg ?? currentView
  if (!view) return false
  const line = view.state.doc.lineAt(Math.min(pos, view.state.doc.length))
  return insertText('\n' + insert, view, line.to)
}

/**
 * Replaces `original` (some whole lines of the document) with `replacement`.
 * When `original` appears more than once, the occurrence nearest to
 * `nearLine` is replaced.
 */
export function replaceSnippet(
  original: string,
  replacement: string,
  nearLine = 1,
  viewArg?: EditorView | null
) {
  const view = viewArg ?? currentView
  if (!view || !original) return false
  const doc = view.state.doc
  const text = doc.toString()
  const target = doc.line(Math.min(Math.max(nearLine, 1), doc.lines)).from
  let best = -1
  for (
    let index = text.indexOf(original);
    index !== -1;
    index = text.indexOf(original, index + 1)
  ) {
    if (best === -1 || Math.abs(index - target) < Math.abs(best - target)) {
      best = index
    }
  }
  if (best === -1) return false
  return replaceRange(best, best + original.length, original, replacement, view)
}

/**
 * Waits until the editor shows a document that contains `text` (after
 * opening a document, the editor changes asynchronously).
 */
export async function waitForEditorWith(text: string, timeout = 5000) {
  const start = Date.now()
  for (;;) {
    const view = currentView
    if (view && view.state.doc.toString().includes(text)) {
      return view
    }
    if (Date.now() - start > timeout) {
      return null
    }
    await new Promise(resolve => window.setTimeout(resolve, 100))
  }
}
