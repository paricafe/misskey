# Notes and timelines

Notes and timelines lets a user publish notes with public or followers-only visibility, inspect visibility filtering from another account, attach and inspect reactions, verify database state, and delete notes cleanly.

## Sub-features

- `notes-create-public` publishes a public note and returns its generated ID.
- `notes-create-followers` publishes a followers-only note visible to followers and hidden (`isHidden: true`) from non-followers.
- `notes-react-and-readback` adds a reaction and confirms persistence via `notes/show` and PostgreSQL `db-query`.
- `notes-delete` deletes the note and confirms `notes/show` returns `400 NO_SUCH_NOTE`.

## How to get to it (user POV)

- Call `POST /api/notes/create`, `POST /api/notes/show`, `POST /api/notes/reactions/create`, `POST /api/notes/timeline`, and `POST /api/notes/delete`.
- Confirm stored database rows via `db-query`.

## Driving it with control-backend.mjs

Preconditions:

- `<admin-token>` (`proof_admin`) and `<bob-token>` (`proof_bob`) exist from [Auth and tokens](./auth-and-tokens.md), and `proof_bob` follows `proof_admin`.

- **Create public note.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> notes/create --token <admin-token> --body '{"text":"verify-public-note","visibility":"public"}' --evidence .audit/verify-evidence/<run-id>/11-note-pub.json`. Response status is `200` with `createdNote.id`.
- **Create followers note.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> notes/create --token <admin-token> --body '{"text":"verify-followers-note","visibility":"followers"}' --evidence .audit/verify-evidence/<run-id>/12-note-fol.json`. Response status is `200` with `createdNote.id`.
- **Verify visibility read-back.** Run `api --run-id <run-id> notes/show --token <bob-token> --body '{"noteId":"<pub-note-id>"}'`. Status is `200` with matching text. Unauthenticated `notes/show` on `<fol-note-id>` returns `200` with `isHidden: true` and `text: null`.
- **Add reaction and confirm.** Run `api --run-id <run-id> notes/reactions/create --token <bob-token> --body '{"noteId":"<pub-note-id>","reaction":"👍"}'` (`204`), then `notes/show` (`reactions["👍"] === 1`) and `db-query --run-id <run-id> --sql "SELECT id, text, visibility FROM note WHERE id = '<pub-note-id>'"`.
- **Delete note and confirm.** Run `api --run-id <run-id> notes/delete --token <admin-token> --body '{"noteId":"<pub-note-id>"}'` (`204`), then `api --run-id <run-id> notes/show --token <admin-token> --body '{"noteId":"<pub-note-id>"}'` (`400 NO_SUCH_NOTE`).

## Gotchas

- `notes/show` on an existing note that the caller cannot view returns HTTP `200` with `isHidden: true, text: null` rather than `400`; only missing or deleted notes return `400 NO_SUCH_NOTE`.
- Local search uses PostgreSQL `sqlLike` (`searchNoteByLike` fallback) because Meilisearch is disabled in this verification harness.
