# Zotero

Zotero integration for Overleaf Community Edition.

- **Account linking** (Account settings → Reference managers): with OAuth,
  when a Zotero OAuth application is configured, or by pasting a Zotero API
  key. The key is stored encrypted in `users.refProviders.zotero`.
- **Import references** (file tree → New file → From Zotero): creates a
  linked `.bib` file with the BibTeX or BibLaTeX export of the personal
  library or of a group library. The **Refresh** button of the file view
  downloads it again.

A personal library can only be refreshed by the user who imported it. A group
library can be refreshed by any collaborator who has linked Zotero and is a
member of the group.

Not included: searching the Zotero library from `\cite{}` autocompletion
(Overleaf's "dynamic" reference search), Mendeley and Papers.

## Configuration (server-ce)

| Variable                        | Description                                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `OVERLEAF_ZOTERO_ENABLED`       | `true` enables the module (linking with an API key). `false` disables it.           |
| `OVERLEAF_ZOTERO_CLIENT_KEY`    | Client key of a Zotero OAuth application. Enables the module and OAuth linking.     |
| `OVERLEAF_ZOTERO_CLIENT_SECRET` | Client secret of the OAuth application.                                             |
| `OVERLEAF_ZOTERO_TOKEN_SECRET`  | Secret (16+ characters) to encrypt API keys. Defaults to `OVERLEAF_SESSION_SECRET`. |
| `OVERLEAF_ZOTERO_MAX_ITEMS`     | Largest library that can be imported (default 20000 items).                         |
| `OVERLEAF_ZOTERO_API_URL`       | Zotero API (default `https://api.zotero.org`).                                      |
| `OVERLEAF_ZOTERO_URL`           | Zotero website, for OAuth (default `https://www.zotero.org`).                       |

The OAuth application is registered at <https://www.zotero.org/oauth/apps>
with the callback URL `<OVERLEAF_SITE_URL>/zotero/oauth/callback`.

The token secret must not change: keys encrypted with a previous secret can no
longer be read, and users have to link their account again.

## Development

```
yarn vitest run modules/zotero
```
