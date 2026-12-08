# Notes and timelines

Notes and timelines lets users publish notes with distinct visibility scopes, attach polls, add or remove reactions, read timelines, and delete notes cleanly.

## Sub-features

- `notes-visibility` restricts `followers` and `specified` notes from unauthorized viewers.
- `notes-reactions-and-polls` persists normalized reactions and single-choice poll votes.
- `notes-delete` removes a note from `notes/show`, user notes, and public timelines.
- `notes-public-meta-etag` serves `/api/emojis` with `ETag` and honors `If-None-Match` with `304`.

## How to get to it (user POV)

- Publish notes via `POST /api/notes/create` and inspect them via `POST /api/notes/show`.
- Browse local and user notes via `POST /api/notes/local-timeline` and `POST /api/users/notes`.
- React via `POST /api/notes/reactions/create` and `POST /api/notes/reactions/delete`, or vote via `POST /api/notes/polls/vote`.
- Remove a note via `POST /api/notes/delete` and fetch custom emojis via `GET /api/emojis`.

## Driving it with control-backend

Preconditions:

- `doctor --run-id <run-id>` exits `0`.
- Users `note_alice` and `note_bob` are signed up with valid native tokens.

- **Publish public and followers notes.** Run `api --run-id <run-id> notes/create --token <alice_token> --body '{"text":"live-pub-note","visibility":"public"}' --evidence .audit/verify-evidence/<run-id>/notes-create-pub.json` and a second note with `"visibility":"followers"`. Both return `200` with `createdNote.id`.
- **Check visibility isolation.** Run `api --run-id <run-id> notes/show --token <bob_token> --body '{"noteId":"<followers_note_id>"}' --evidence .audit/verify-evidence/<run-id>/notes-hidden.json`. Response is `200` with `"isHidden": true` and `"text": null`.
- **React and verify normalization.** Run `api --run-id <run-id> notes/reactions/create --token <bob_token> --body '{"noteId":"<pub_note_id>","reaction":"❤️"}'`, then `api --run-id <run-id> notes/show --token <bob_token> --body '{"noteId":"<pub_note_id>"}' --evidence .audit/verify-evidence/<run-id>/notes-show-react.json`. `reactions["\u2764"]` equals `1`.
- **Confirm persistence via PostgreSQL read-back.** Run `db-query --run-id <run-id> --sql "SELECT id, text, visibility FROM note WHERE id = '<pub_note_id>';" --evidence .audit/verify-evidence/<run-id>/notes-db.json`. Row exists with matching `text` and `visibility`.
- **Delete note and verify removal.** Run `api --run-id <run-id> notes/delete --token <alice_token> --body '{"noteId":"<pub_note_id>"}'`, then re-run `notes/show` (`400 NO_SUCH_NOTE`).

## Gotchas

- Unauthorized `POST /api/notes/show` on a `followers` or `specified` note returns HTTP `200` with `isHidden: true` and `text: null`, not HTTP `400`.
- Unicode variation selector `\uFE0F` is stripped on non-ZWJ emoji reactions, so sending `"❤️"` records key `"\u2764"`.
- A `POST /api/notes/create` response alone is not full persistence proof; confirm via `notes/show` or `db-query`.
