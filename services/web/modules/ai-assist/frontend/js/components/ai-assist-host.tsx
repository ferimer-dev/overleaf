import { useCallback, useState } from 'react'
import useEventListener from '@/shared/hooks/use-event-listener'
import { isEnabled } from '../api'
import { SelectionInfo } from '../editor-bridge'
import AiSelectionModal from './ai-selection-modal'

export const OPEN_SELECTION_EVENT = 'ai-assist:open-selection'

export function openSelectionModal(selection: SelectionInfo) {
  window.dispatchEvent(
    new CustomEvent<SelectionInfo>(OPEN_SELECTION_EVENT, { detail: selection })
  )
}

/**
 * Rendered with the source editor: shows the assistant modal for the
 * selected text. It lives here, and not in the floating menu, because the
 * floating menu disappears when the selection changes.
 */
function AiAssistHost() {
  const [selection, setSelection] = useState<SelectionInfo | null>(null)

  useEventListener(
    OPEN_SELECTION_EVENT,
    useCallback((event: Event) => {
      setSelection((event as CustomEvent<SelectionInfo>).detail)
    }, [])
  )

  const handleHide = useCallback(() => setSelection(null), [])

  if (!selection) {
    return null
  }
  return <AiSelectionModal selection={selection} onHide={handleHide} />
}

export default function AiAssistHostWrapper() {
  if (!isEnabled()) {
    return null
  }
  return <AiAssistHost />
}
