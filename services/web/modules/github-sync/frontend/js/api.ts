import { getJSON, postJSON, FetchError } from '@/infrastructure/fetch-json'

export type GithubUserStatus = {
  enabled: boolean
  linked: boolean
  login: string | null
  name: string | null
  profileUrl: string | null
}

export type GithubRepository = {
  owner: string
  name: string
  fullName: string
  description: string | null
  private: boolean
  defaultBranch: string
  updatedAt: string
  htmlUrl: string
}

export type GithubCommit = {
  sha: string
  message: string
  author: string | null
  date: string | null
  htmlUrl: string
}

export type GithubProjectStatus =
  | { linked: false }
  | {
      linked: true
      repo: {
        owner: string
        name: string
        fullName: string
        branch: string
        htmlUrl: string
      }
      lastSyncedAt: string
      lastSyncedCommitSha: string
      userLinked: boolean
      remoteCommits?: GithubCommit[]
      diverged?: boolean
      hasLocalChanges?: boolean
      error?: string
    }

export type GithubSyncResult = {
  headSha: string
  applied: string[]
  deleted: string[]
  conflicts: string[]
  pushed: boolean
  changedFiles?: number
  commitSha?: string
}

export const LINK_PATH = '/github-sync/begin-auth'

export function linkPath(redirect?: string) {
  return redirect
    ? `${LINK_PATH}?redirect=${encodeURIComponent(redirect)}`
    : LINK_PATH
}

export function getUserStatus() {
  return getJSON<GithubUserStatus>('/github-sync/status')
}

export function listRepositories() {
  return getJSON<GithubRepository[]>('/github-sync/repos')
}

export function listOrganizations() {
  return getJSON<{ user: string; orgs: string[] }>('/github-sync/orgs')
}

export function importRepository(body: {
  owner: string
  repo: string
  projectName?: string
}) {
  return postJSON<{ projectId: string; skipped: string[] }>(
    '/github-sync/import',
    { body }
  )
}

export function getProjectStatus(projectId: string) {
  return getJSON<GithubProjectStatus>(
    `/project/${projectId}/github-sync/status`
  )
}

export function exportProject(
  projectId: string,
  body: { name: string; description: string; isPrivate: boolean; org?: string }
) {
  return postJSON(`/project/${projectId}/github-sync/export`, { body })
}

export function pullProject(projectId: string) {
  return postJSON<GithubSyncResult>(`/project/${projectId}/github-sync/pull`)
}

export function syncProject(projectId: string, message: string) {
  return postJSON<GithubSyncResult>(`/project/${projectId}/github-sync/sync`, {
    body: { message },
  })
}

export function unlinkProject(projectId: string) {
  return postJSON(`/project/${projectId}/github-sync/unlink`)
}

/**
 * Error code sent by the backend (see GithubSyncErrors.mjs)
 */
export function errorCode(error: unknown): string {
  if (error instanceof FetchError) {
    return error.data?.error || 'unknown'
  }
  return 'unknown'
}
