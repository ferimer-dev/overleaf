import i18n from 'i18next'
import { RailElement } from '@/features/ide-react/util/rail-types'
import { isEnabled } from '../api'
import AiChatPanel from './ai-chat-panel'

// the "workbench" tab is the one of Overleaf's own AI assistant: the rail
// gives it a wider panel
const aiRailEntry: RailElement = {
  key: 'workbench',
  icon: 'smart_toy',
  get title() {
    return i18n.t('ai_assist_title')
  },
  component: <AiChatPanel />,
  hide: () => !isEnabled(),
}

export default aiRailEntry
