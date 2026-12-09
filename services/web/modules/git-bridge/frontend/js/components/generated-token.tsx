import { CopyToClipboard } from '@/shared/components/copy-to-clipboard'
import '../../stylesheets/git-bridge.scss'

export default function GeneratedToken({ token }: { token: string }) {
  return (
    <div className="git-bridge-copy">
      <code>{token}</code>
      <CopyToClipboard content={token} tooltipId="git-bridge-copy-token" />
    </div>
  )
}
