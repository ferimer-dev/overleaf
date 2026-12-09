# Git integration for Overleaf Community Edition

This module adds the web side of the git integration, which upstream only
ships with Server Pro. Together with `services/git-bridge` (the Java service
that speaks the git protocol), it lets users `git clone`, `git pull` and
`git push` their projects.

## What the module provides

- **Snapshot API** used by the git-bridge (`/api/v0/docs/:project_id/...`):
  - `GET /api/v0/docs/:id`: latest history version of the project
  - `GET /api/v0/docs/:id/saved_vers`: project history labels, each label
    becomes its own commit
  - `GET /api/v0/docs/:id/snapshots/:version`: files at a version (text
    content without tracked deletions, binary files as signed URLs)
  - `POST /api/v0/docs/:id/snapshots`: push. Changes are applied in the
    background with the same code as Dropbox/GitHub sync (`UpdateMerger`),
    and the result is posted back to the git-bridge.
- **Git authentication tokens** (`olp_…`), stored hashed in the
  `oauthAccessTokens` collection, plus `GET /oauth/token/info`, which the
  git-bridge uses to validate them.
- **UI**: a "Git" card in the editor's Integrations panel (clone URL and
  token generation) and a token management widget in Account settings.
- A command line script to create tokens:
  `node modules/git-bridge/scripts/create-token.mjs --email=joe@example.com`

Read access to a project allows clone/pull, write access is required to push.

## Deployment

Both containers must be on the same Docker network.

1. Build the images:

   ```sh
   # git-bridge
   docker build -t overleaf-git-bridge services/git-bridge

   # Overleaf CE with this module (the frontend has to be rebuilt)
   cd server-ce
   OVERLEAF_BASE_TAG=sharelatex/sharelatex-base:latest \
   OVERLEAF_TAG=overleaf-ce-git:latest OVERLEAF_BRANCH=overleaf-ce-git:branch \
     make build-community
   ```

2. Run the git-bridge:

   ```sh
   docker run -d --name git-bridge --network overleaf \
     -v git_bridge_data:/data/git-bridge \
     -e GIT_BRIDGE_API_BASE_URL=http://sharelatex/api/v0 \
     -e GIT_BRIDGE_OAUTH2_SERVER=http://sharelatex \
     -e GIT_BRIDGE_POSTBACK_BASE_URL=http://git-bridge:8000 \
     -e GIT_BRIDGE_ROOT_DIR=/data/git-bridge \
     overleaf-git-bridge
   ```

3. Run Overleaf (container name `sharelatex`) with:

   ```
   GIT_BRIDGE_ENABLED=true
   GIT_BRIDGE_HOST=git-bridge          # default
   GIT_BRIDGE_PORT=8000                # default
   OVERLEAF_SITE_URL=https://overleaf.example.com
   ```

   Nginx inside the container then proxies `/git/` to the git-bridge, and
   the clone URL shown to users is `${OVERLEAF_SITE_URL}/git/<project id>`.
   Set `OVERLEAF_GIT_BRIDGE_PUBLIC_BASE_URL` to use a different public URL.

Optional settings: `GIT_BRIDGE_MAX_TOKENS_PER_USER` (default 10) and
`GIT_BRIDGE_TOKEN_LIFETIME_DAYS` (default 365).

## Using it

```sh
git clone https://overleaf.example.com/git/<project id>
# Username: git
# Password: <git authentication token>
```

Store the token with a git credential helper to avoid typing it each time.
Only the `master` branch can be pushed, and force pushes are rejected.
