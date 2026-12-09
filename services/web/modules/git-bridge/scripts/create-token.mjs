// Creates a git authentication token for a user.
//
// Usage (inside the sharelatex container):
//   cd /overleaf/services/web
//   node modules/git-bridge/scripts/create-token.mjs --email=joe@example.com
import minimist from 'minimist'
import { fileURLToPath } from 'node:url'
import UserGetter from '../../../app/src/Features/User/UserGetter.mjs'
import GitBridgeTokenManager from '../app/src/GitBridgeTokenManager.mjs'

const filename = fileURLToPath(import.meta.url)

async function main() {
  const { email } = minimist(process.argv.slice(2), { string: ['email'] })
  if (!email) {
    console.error(`Usage: node ${filename} --email=joe@example.com`)
    process.exit(1)
  }
  const user = await UserGetter.promises.getUserByAnyEmail(email, { _id: 1 })
  if (!user) {
    console.error(`No user found with email ${email}`)
    process.exit(1)
  }
  const { accessToken, token } = await GitBridgeTokenManager.createToken(
    user._id.toString()
  )
  console.log(`Git authentication token for ${email}:

  ${accessToken}

It expires on ${token.expiresAt.toISOString()}. Use the username "git" and
this token as the password when git asks for credentials.`)
}

try {
  await main()
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
