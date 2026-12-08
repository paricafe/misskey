# Notes and timelines

Notes and timelines cover creating `public` and `followers` notes, reading them back over HTTP and PostgreSQL, adding and replacing reactions, and deleting notes cleanly.

## Sub-features

- `notes-create` persists `public` and `followers` notes with server-generated IDs.
- `notes-visibility` exposes `followers` notes to followers and hides them (`isHidden: true`) from non-followers.
- `notes-react` records reactions on a note and updates aggregated `reactions` counts.
- `notes-delete` removes a note and returns `NO_SUCH_NOTE` (`400`) on subsequent `notes/show`.

## How to get to it (user POV)

- An authenticated user posts via `POST /api/notes/create`, inspects a note via `POST /api/notes/show`, reacts via `POST /api/notes/reactions/create`, and deletes via `POST /api/notes/delete`.
- Timelines (`POST /api/notes/local-timeline`, `POST /api/notes/timeline`) list visible notes in reverse chronological order.

## Driving it with control-backend

Preconditions:

- `verify_alice` and `verify_bob` exist with stored token aliases `alice` and `bob`, and `bob` does not follow `alice` yet.

- **Post public note.** Run `control-backend.mjs api notes/create --run-id <run-id> --token-alias alice --json '{"text":"live baseline public note","visibility":"public"}' --expect-status 200 --save <dir>/10-note-pub.json`. Observable result is `200` with `createdNote.id`.
- **Post followers-only note.** Run `control-backend.mjs api notes/create --run-id <run-id> --token-alias alice --json '{"text":"live baseline followers note","visibility":"followers"}' --expect-status 200 --save <dir>/11-note-fol.json`. Observable result is `200`.
- **Verify visibility before follow.** Call `notes/show` on the `followers` note ID as `bob` (`--expect-status 200`): `body.isHidden` is `true` and `body.text` is `null`.
- **React and verify readback.** Call `notes/reactions/create` as `bob` on the `public` note ID (`{"noteId":"<pubId>","reaction":"👍"}`, status `204`), then `notes/show` as `alice` (`body.reactions["👍"] === 1`) and `control-backend.mjs db-check --run-id <run-id> --sql 'SELECT id, reactions::text FROM note WHERE id = '\''<pubId>'\''' --save <dir>/14-db-readback.json`.
- **Delete note and confirm removal.** Call `notes/delete` as `alice` (`{"noteId":"<pubId>"}`, status `204`), then call `notes/show` (`--expect-status 400`, `body.error.code === "NO_SUCH_NOTE"`).

## Gotchas

- `notes/show` on a `followers` or `specified` note hidden from the caller returns HTTP `200` with `isHidden: true` and `text: null`, whereas a deleted or nonexistent note returns HTTP `400` (`NO_SUCH_NOTE`).
- `notes/search` requires the `canSearchNotes` role policy (`RoleService.ts:91` defaults to `false`).
