# Réplique implementation

## Components

The project uses Node.js 22.23.2 or later, JavaScript ES modules and built-in SQLite, with a vanilla responsive website and a desktop browser extension. Run `npm start` for the loopback service and `npm test` for the focused Node test suite.

| Source | Responsibility |
| --- | --- |
| `src/server.mjs` | Local HTTP API, capture/explanation, import and sync orchestration |
| `src/store.mjs` | SQLite collection, duplicate identity, examples and delivery receipts |
| `src/french.mjs` | Phrase-note parser and built-in French catalogue |
| `src/integrations.mjs` | Noctis Palace and AnkiConnect adapters |
| `src/enrichment.mjs` | Optional text-only tutor: local model, Codex or Claude CLI |
| `src/translate.mjs` | Google Translate lookups |
| `public/` | Collection search, capture forms, pairing and sync status |
| `extension/` | Subtitle capture, contextual selection, overlay and replay |

The service binds to `127.0.0.1`, default port `43117`. Its database and pairing key remain outside the repository. The collection uses an in-memory session token. A separate, persistent pairing key authorises the extension to look up expressions and submit captures. Host and origin checks, JSON content-type checks and a 64 KiB request limit protect the capture boundary. The extension receives the local pairing key, never the Noctis owner token.

## Capture and persistence

`POST /api/capture` parses phrase notes and saves resolved expressions. Issues identify unresolved lines. `POST /api/entries` saves a checked expression; `/api/explain` supplies catalogue, previous-capture or optional tutor results. The website lists/searches captures through `/api/entries` and exposes delivery status and retry controls. `POST /api/entries/edit` changes French, meaning, prompt, context or variants while keeping the entry ID, so Anki and Palace delivery update the same note and quote; an edit that collides with another expression's identity is refused.

`GET`/`POST /api/settings` read and save connection settings in the SQLite settings table. Secrets are reported only as set or unset. An environment variable locks its field. Saving rebuilds the clients without a restart, requeues failed deliveries and returns a reachability check for Anki and the Palace (`GET /api/connections` repeats it). These routes need the session token; the extension pairing key cannot reach them.

SQLite stores phrases, import hashes and settings. Duplicate identity is normalized French plus normalized meaning. Normalization preserves accents while folding case, apostrophe shape, repeated spaces and trailing sentence punctuation. Different meanings produce separate items. Scope records phrase versus full line, but scope is not part of duplicate identity.

An identical citation returns the existing item. A different citation appends an example, increments its version and marks both destinations pending. Existing context and variants are retained on this duplicate path rather than merged. Examples contain source line, title, sanitized HTTP(S) URL and optional timestamp in seconds. Local review events and schedules are outside this implementation.

## Subtitle integration

The extension uses asbplayer's approved [external extension interface](https://docs.asbplayer.dev/docs/guides/external-extensions/) to retrieve a configured subtitle track, then matches active cues against the selected video's playback time. Subtitle cue times are milliseconds. It falls back to visible captions when available. Selection and full-line capture keep the source line separately from the selected expression.

The popup allows meaning/context checks before saving. Overlay behavior, replay and browser/frame permissions have separate implementation paths and focused tests. Supported site extraction remains best effort; a source-level integration does not prove compatibility with every streaming service.

Consume upstream interfaces rather than copy its application. Main [asbplayer source](https://github.com/asbplayer/asbplayer) is AGPL; its generated [external API contract](https://raw.githubusercontent.com/asbplayer/asbplayer/main/external-api/README.md) is Unlicense.

## Synchronisation

Configured destinations reconcile at service start, every 60 seconds, after capture/save and through `POST /api/sync`. Local capture remains available when a destination fails. Entries retain per-destination pending/synced/failed states, errors and references. A changed entry version stays pending if a previous-version delivery finishes later.

Noctis export creates a managed book titled French at the adapter's stable book UUID and a linked quote using a stable UUIDv7 derived from the expression. It uses existing authenticated `/palace/entries` reads and `/commands/palace.save` writes with idempotency keys and expected hashes. Unmanaged, archived or externally changed expression entries produce a conflict instead of an overwrite. Credentials remain server-side.

Inbound reconciliation reads paginated French-tagged thoughts and entries linked to the French book. It skips all sensitive, archived and adapter-managed entries. It tracks source entry ID and content hash, records unresolved import issues and skips unchanged sources. Changed content is parsed again; identity matching preserves existing items and adds citations. Imports are additive: remote edits do not delete or replace earlier local expressions. Generic search narrows the thought query; exact tag/book filtering follows locally.

Anki uses the configured [AnkiConnect version 6 API](https://raw.githubusercontent.com/FooSoft/anki-connect/master/README.md). It creates the configured deck (default Réplique) and the Palace French v1 note type with Understand French and Use French templates. Stable PalaceId identifies the note. The note type, the PalaceId field, the `.palace-french` data folder and the Noctis managed tag keep the earlier project name so existing collections and review history stay connected. Repeated delivery updates note fields, preserving existing Anki cards and review history. Multiple matching notes produce an error. A missing note is added again. Anki reviews are not imported into this database.

## Model, lookups and remote settings

`makeTutor(choice, settings)` returns `ask(task, input)` for one of `TUTOR_CHOICES`. `local` accepts only a loopback HTTP(S) OpenAI-compatible endpoint and calls `/chat/completions` with a 45 second timeout. `codex:<model>` runs `codex exec --model <model> --skip-git-repo-check -s read-only -o <file> -` and `claude:<model>` runs `claude -p --model <model> --output-format json --tools "" --setting-sources "" --strict-mcp-config --disable-slash-commands --no-session-persistence`. Both start without a shell in a fresh empty temporary folder, take the prompt on standard input only, strip API-key variables from the child environment, never use `--bare`, and are killed with their process tree after 120 seconds. All backends share one prompt and one item validator, so the answer shape is identical. The runner is injectable for tests.

`translate()` calls Cloud Translation v2 when a key is set, otherwise the free web endpoint, and returns the sentence translation with English alternatives. `explain` answers from the catalogue first. With `lookup` set to `google` it translates the selection and, when different, the whole line. With `tutor` it asks the model. Translation failures keep the catalogue and previous captures.

Reconcile now runs in this order: read remote settings, import dumps, build cards, deliver, publish status. Card building asks the tutor for up to 10 entries without `enrichedWith`, merges only context, prompt and variants through `store.enrich`, and records the choice in `enrichedWith`. `store.edit` sets `enrichedWith` to `manual` so edits are never overwritten. Three failures end the round. Phrase dumps keep the tutor path and send lines still without a meaning (up to 30) to Google Translate.

Noctis writes the managed, archived thought `settingsEntryId` with `{ tutor, lookup, deck }`. Precedence is environment, then Noctis, then the saved value, and invalid values are ignored. Clients rebuild only when an effective value changes. Réplique writes `statusEntryId` with the effective settings, Anki state and entry counts, skipping unchanged writes for ten minutes. Neither entry is imported as a phrase dump.

## Remaining work

Failures retain catalogue/manual paths. Batch capture preserves resolved French and English pairs.

See the README for configuration. Imports are additive. Repeated encounters retain the original meaning and variations. Deploying the service across devices remains future work. Anki schedules reviews.
