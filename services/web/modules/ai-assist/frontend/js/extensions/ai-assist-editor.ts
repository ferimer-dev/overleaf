import { ViewPlugin } from '@codemirror/view'
import { Extension } from '@codemirror/state'
import { getEditorView, setEditorView } from '../editor-bridge'
import { isEnabled } from '../api'

/**
 * Registers the editor view, for the assistant components rendered outside of
 * the editor.
 */
export const extension = (): Extension => {
  if (!isEnabled()) {
    return []
  }
  return ViewPlugin.define(view => {
    setEditorView(view)
    return {
      destroy() {
        if (getEditorView() === view) {
          setEditorView(null)
        }
      },
    }
  })
}
