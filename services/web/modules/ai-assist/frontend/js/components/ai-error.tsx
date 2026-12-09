import { useTranslation } from 'react-i18next'
import Notification from '@/shared/components/notification'

const MESSAGES: Record<string, string> = {
  ollama_unavailable: 'ai_assist_error_unavailable',
  ollama_timeout: 'ai_assist_error_timeout',
  model_not_found: 'ai_assist_error_model_not_found',
  rate_limited: 'ai_assist_error_rate_limited',
  too_long: 'ai_assist_error_too_long',
  network_error: 'ai_assist_error_network',
  document_changed: 'ai_assist_error_document_changed',
  no_editor: 'ai_assist_error_no_editor',
}

export default function AiError({ code }: { code?: string }) {
  const { t } = useTranslation()
  const key = (code && MESSAGES[code]) || 'ai_assist_error_generic'
  return <Notification type="error" content={t(key)} />
}
