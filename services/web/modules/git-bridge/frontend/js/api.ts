import { deleteJSON, getJSON, postJSON } from '@/infrastructure/fetch-json'

export type GitToken = {
  _id: string
  accessTokenPartial: string
  createdAt: string
  expiresAt?: string
  lastUsedAt?: string
}

const BASE_PATH = '/git-bridge/personal-access-tokens'

export function listGitTokens() {
  return getJSON<GitToken[]>(BASE_PATH)
}

export function createGitToken() {
  return postJSON<{ accessToken: string; token: GitToken }>(BASE_PATH)
}

export function deleteGitToken(tokenId: string) {
  return deleteJSON(`${BASE_PATH}/${tokenId}`)
}
