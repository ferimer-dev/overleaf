import { Trans } from 'react-i18next'
import { formatTime, relativeDate } from '@/features/utils/format-date'
import { LinkedFileIcon } from '@/features/file-view/components/file-view-icons'
import type { BinaryFile } from '@/features/file-view/types/binary-file'

export function isZoteroFile(file: BinaryFile) {
  return (
    (file.linkedFileData as { provider?: string } | undefined)?.provider ===
    'zotero'
  )
}

export function TPRFileViewInfo({ file }: { file: BinaryFile }) {
  if (!isZoteroFile(file)) {
    return null
  }
  return (
    <p>
      <LinkedFileIcon />
      &nbsp;
      <Trans
        i18nKey="imported_from_zotero_at_date"
        values={{
          formattedDate: formatTime(file.created),
          relativeDate: relativeDate(file.created),
        }}
        shouldUnescape
        tOptions={{ interpolation: { escapeValue: true } }}
      />
    </p>
  )
}
