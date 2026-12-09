import { useTranslation } from 'react-i18next'
import { OLDropdownItem } from '@/shared/components/ol/ol-dropdown-menu'
import getMeta from '@/utils/meta'

export default function ImportFromGithubMenu({
  onClick,
}: {
  onClick: (e: React.MouseEvent) => void
}) {
  const { t } = useTranslation()

  if (!getMeta('ol-ExposedSettings').hasGithubSyncFeature) {
    return null
  }

  return (
    <OLDropdownItem onClick={onClick}>{t('import_from_github')}</OLDropdownItem>
  )
}
