import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import OLButton from '@/shared/components/ol/ol-button'
import { splitAnswer } from '../util'

type CodeAction = {
  label: string
  icon?: string
  onClick: (code: string) => void
}

function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const handleClick = useCallback(() => {
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1500)
      },
      () => {}
    )
  }, [text])
  return (
    <OLButton
      variant="ghost"
      size="sm"
      leadingIcon={copied ? 'check' : 'content_copy'}
      onClick={handleClick}
    >
      {copied ? t('copied') : t('copy')}
    </OLButton>
  )
}

export { CopyButton }

/**
 * Shows a Markdown answer of the assistant: text, and code blocks with
 * buttons to use them.
 */
export default function AiAnswer({
  answer,
  codeActions = [],
  streaming = false,
}: {
  answer: string
  codeActions?: CodeAction[]
  streaming?: boolean
}) {
  const parts = splitAnswer(answer)
  return (
    <div className="ai-assist-answer">
      {parts.map((part, i) =>
        part.type === 'text' ? (
          <div key={i} className="ai-assist-answer-text">
            {part.content.trim()}
          </div>
        ) : (
          <div key={i} className="ai-assist-answer-code">
            <pre>
              <code>{part.content}</code>
            </pre>
            {(part.complete || !streaming) && (
              <div className="ai-assist-answer-code-actions">
                {codeActions.map(action => (
                  <OLButton
                    key={action.label}
                    variant="secondary"
                    size="sm"
                    leadingIcon={action.icon}
                    onClick={() => action.onClick(part.content)}
                  >
                    {action.label}
                  </OLButton>
                ))}
                <CopyButton text={part.content} />
              </div>
            )}
          </div>
        )
      )}
      {streaming && <span className="ai-assist-cursor" aria-hidden="true" />}
    </div>
  )
}
