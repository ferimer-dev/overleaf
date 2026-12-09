import { useTranslation } from 'react-i18next'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from '@/shared/components/ol/ol-button'
import OLSpinner from '@/shared/components/ol/ol-spinner'
import { ToolCall } from '../api'
import { Proposal } from '../hooks/use-agent-tools'

export type ToolStatus = 'running' | 'pending' | 'done' | 'error' | 'rejected'

const LABELS: Record<string, string> = {
  list_files: 'ai_assist_tool_list_files',
  read_file: 'ai_assist_tool_read_file',
  search_project: 'ai_assist_tool_search_project',
  edit_file: 'ai_assist_tool_edit_file',
  create_file: 'ai_assist_tool_create_file',
}

const ICONS: Record<string, string> = {
  list_files: 'folder_open',
  read_file: 'description',
  search_project: 'search',
  edit_file: 'edit',
  create_file: 'note_add',
}

function argument(call: ToolCall, name: string) {
  const value = call.arguments[name]
  return typeof value === 'string' ? value : ''
}

function StatusIcon({ status }: { status: ToolStatus }) {
  switch (status) {
    case 'running':
      return <OLSpinner size="sm" />
    case 'done':
      return <MaterialIcon type="check" className="ai-assist-tool-ok" />
    case 'rejected':
      return <MaterialIcon type="block" className="ai-assist-tool-error" />
    case 'error':
      return <MaterialIcon type="error" className="ai-assist-tool-error" />
    default:
      return null
  }
}

/**
 * A tool called by the model, with the change to accept or reject when it
 * edits the project.
 */
export default function AiToolItem({
  call,
  status,
  detail,
  proposal,
  onDecision,
}: {
  call: ToolCall
  status: ToolStatus
  detail?: string
  proposal?: Proposal
  onDecision?: (accept: boolean) => void
}) {
  const { t } = useTranslation()
  const label = t(LABELS[call.name] || 'ai_assist_tool_unknown', {
    path: argument(call, 'path'),
    query: argument(call, 'query'),
    name: call.name,
  })

  return (
    <div className={`ai-assist-tool ai-assist-tool-${status}`}>
      <div className="ai-assist-tool-header">
        <MaterialIcon type={ICONS[call.name] || 'build'} />
        <span className="ai-assist-tool-label">{label}</span>
        <StatusIcon status={status} />
      </div>
      {detail && status === 'error' && (
        <div className="ai-assist-tool-detail">{detail}</div>
      )}
      {proposal && (
        <div className="ai-assist-proposal">
          {proposal.type === 'edit' ? (
            <>
              {proposal.oldText && (
                <pre className="ai-assist-diff ai-assist-diff-removed">
                  {proposal.oldText}
                </pre>
              )}
              {proposal.newText && (
                <pre className="ai-assist-diff ai-assist-diff-added">
                  {proposal.newText}
                </pre>
              )}
            </>
          ) : (
            <pre className="ai-assist-diff ai-assist-diff-added">
              {proposal.content || t('ai_assist_empty_file')}
            </pre>
          )}
          {status === 'pending' && onDecision && (
            <div className="ai-assist-proposal-actions">
              <OLButton
                variant="secondary"
                size="sm"
                leadingIcon="close"
                onClick={() => onDecision(false)}
              >
                {t('ai_assist_reject')}
              </OLButton>
              <OLButton
                variant="primary"
                size="sm"
                leadingIcon="check"
                onClick={() => onDecision(true)}
              >
                {t('ai_assist_accept')}
              </OLButton>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
