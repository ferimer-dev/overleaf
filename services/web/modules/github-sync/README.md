# GitHub synchronisation for Overleaf Community Edition

Upstream only ships GitHub sync with Server Pro and overleaf.com; Community
Edition keeps the hooks (the `github-sync` feature flag, the
`githubSync*` collections, the "Import from GitHub" slots and the `github`
history origin) but not the module. This module implements it.

## What it does

- **Link a GitHub account** from Account settings (Project synchronisation
  section) through a GitHub OAuth App. The token is stored encrypted in
  `githubSyncUserCredentials`.
- **Export a project** to a new GitHub repository (personal account or an
  organisation, public or private) from the GitHub card in the editor's
  Integrations panel.
- **Import a repository** as a new project from the project list ("New
  project" → "Import from GitHub").
- **Sync** a linked project:
  - _Pull GitHub changes into Overleaf_ applies the commits made in GitHub
    since the last sync.
  - _Push Overleaf changes to GitHub_ pulls first, then commits the project
    on top of the branch head (with the Overleaf user as author) and moves
    the branch.

Changes applied from GitHub show up in the project history with the
"GitHub" origin.

### How changes are merged

The project state (`githubSyncProjectStates`) records the commit the
project was last synced with. Files are compared by their git blob sha:
history-v1 hashes files exactly like git, so binary files don't need to be
downloaded to know whether they changed.

- Changed only in GitHub: applied to the project.
- Changed only in Overleaf: committed on push.
- Changed on both sides: the Overleaf version is kept and the file is listed
  as a conflict. The GitHub version stays in the repository history.
- Deleted in Overleaf but modified in GitHub: the GitHub version is
  restored.

Submodules, symlinks, files larger than the upload limit and paths that are
invalid in Overleaf are not imported, and are kept unchanged on push.
Folders are not tracked by git: empty folders are not pushed, and folders
emptied by deletions in GitHub are removed.

Text files are stored by Overleaf with `\n` line endings. Files with
`\r\n` endings will be committed once with normalised endings.

### Permissions

- Exporting and unlinking a project: project owner (admin).
- Pull and push: anyone with write access who has linked their own GitHub
  account, which must have write access to the repository.
- Status: anyone with read access.

## Configuration

1. Create an OAuth App in GitHub (Settings → Developer settings → OAuth
   Apps) with the **Authorization callback URL**
   `<OVERLEAF_SITE_URL>/github-sync/callback`.
2. Set the following environment variables in the Overleaf container:

| Variable                        | Description                                                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OVERLEAF_GITHUB_CLIENT_ID`     | OAuth App client id. Setting it enables the module.                                                                                              |
| `OVERLEAF_GITHUB_CLIENT_SECRET` | OAuth App client secret.                                                                                                                         |
| `OVERLEAF_GITHUB_TOKEN_SECRET`  | Secret (16+ characters) used to encrypt the GitHub tokens. Defaults to `OVERLEAF_SESSION_SECRET`. Changing it invalidates every linked account. |
| `OVERLEAF_GITHUB_SYNC_ENABLED`  | Optional: `false` disables the module even with a client id.                                                                                    |
| `OVERLEAF_GITHUB_SCOPES`        | Optional, default `repo read:org`. Add `workflow` to allow editing files in `.github/workflows/`.                                               |
| `OVERLEAF_GITHUB_URL`           | Optional, for GitHub Enterprise Server, e.g. `https://github.example.com`.                                                                      |
| `OVERLEAF_GITHUB_API_URL`       | Optional, for GitHub Enterprise Server, e.g. `https://github.example.com/api/v3`.                                                               |

Without a fixed `OVERLEAF_GITHUB_TOKEN_SECRET` or `OVERLEAF_SESSION_SECRET`
the container would generate a new random secret when it is recreated,
and linked accounts would stop working; that's why one of them is required.

## Tests

```
yarn vitest run --project Parallel modules/github-sync
```
