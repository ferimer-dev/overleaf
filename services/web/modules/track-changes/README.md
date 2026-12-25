# Track changes and comments

Review features for Overleaf Community Edition, like those of overleaf.com and
Server Pro:

- **Track changes**: each user's insertions and deletions are marked with
  their name, for everyone to accept or reject. Turn it on for yourself, for
  every member or for guests (users of a sharing link) from the review panel
  or the _Editing / Reviewing_ menu of the toolbar (Ctrl+Shift+A for
  yourself).
- **Comments**: select text and add a comment; reply, edit, resolve, reopen
  and delete comment threads.
- **Reviewer role**: collaborators who can only suggest changes and comment.
  Track changes is always on for them.

The editor, document-updater, docstore and chat services of CE already store
tracked changes and comment threads. This module adds the web routes that the
review panel uses, and shows the panel in the editor.

## Permissions

| Action                                         | Who                                                    |
| ---------------------------------------------- | ------------------------------------------------------ |
| See comments and changes                       | Anyone who can read the project (not restricted users) |
| Add, reply to, edit (own), delete own comments | Editors and reviewers                                  |
| Resolve or delete a thread                     | Editors, and reviewers for threads they started        |
| Delete another user's message                  | Editors                                                |
| Accept changes, turn track changes on or off   | Editors                                                |
| Reject changes                                 | Editors (it edits the document)                        |

## Configuration (server-ce)

| Variable                         | Description                     |
| -------------------------------- | ------------------------------- |
| `OVERLEAF_TRACK_CHANGES_ENABLED` | `false` hides the review panel. |

Users also need the `trackChanges` feature, which CE gives by default
(`defaultFeatures.trackChanges`).

## Development

```
yarn vitest run modules/track-changes
```
