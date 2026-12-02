# Réplique implementation

## Components

The project uses Node.js 22.23.2 or later, JavaScript ES modules and built-in SQLite, with a vanilla responsive website and a desktop browser extension. Run `npm start` for the loopback service and `npm test` for the focused Node test suite.

| Source | Responsibility |
| --- | --- |
| `src/server.mjs` | Local HTTP API, capture/explanation, import and sync orchestration |
| `src/store.mjs` | SQLite collection, duplicate identity, examples and delivery receipts |
| `src/french.mjs` | Phrase-note parser and built-in French catalogue |
| `src/integrations.mjs` | Noctis Palace and AnkiConnect adapters |
| `src/anki-v2.mjs` | The Réplique v2 note type: fields, templates and styling |
| `src/speech.mjs` | Pronunciation audio from Google's free text-to-speech endpoint |
| `scripts/import-pack.mjs` | Bulk import of a hand-written JSON pack through the local API |
| `src/enrichment.mjs` | Optional text-only tutor: local model, Codex or Claude CLI |
| `src/translate.mjs` | Google Translate lookups |
| `public/` | Collection search, capture forms, pairing and sync status |
| `extension/` | Subtitle capture, contextual selection, overlay and replay |

The service binds to `127.0.0.1`, default port `43117`. Its database and pairing key remain outside the repository. The collection uses an in-memory session token. A separate, persistent pairing key authorises the extension to look up expressions and submit captures. Host and origin checks, JSON content-type checks and a 64 KiB request limit protect the capture boundary. The extension receives the local pairing key, never the Noctis owner token.

## Capture and persistence

`POST /api/capture` parses phrase notes and saves resolved expressions. Issues identify unresolved lines. `POST /api/entries` saves a checked expression. Only the local session token can also send `category`, `scenario` (stored as `prompt`), `scenarioFr`, `notes` (stored as `context`), `example` and `readAloud`; the extension pairing key cannot, and its entries get the subtitles category. An entry saved with a scenario, scenarioFr, notes and example is marked `enrichedWith: "pack"` and skipped by the model. `scripts/import-pack.mjs` posts a pack this way and then calls `/api/sync`; `/api/explain` supplies catalogue, previous-capture or optional tutor results. The website lists/searches captures through `/api/entries` and exposes delivery status and retry controls. `POST /api/entries/edit` changes French, meaning, prompt, context or variants while keeping the entry ID, so Anki and Palace delivery update the same note and quote; an edit that collides with another expression's identity is refused.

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

Anki uses the configured [AnkiConnect version 6 API](https://raw.githubusercontent.com/FooSoft/anki-connect/master/README.md). A note already on the Palace French v1 model (found by PalaceId) is updated in place as v1, in its old deck, and is never converted or moved. Every other entry becomes a note on the Réplique v2 model, found later by its ReplId field. The model has the fields ReplId, French, Audio, Meaning, Scenario, ScenarioFr, Notes, Example, Source and ReadAloud, and the templates Listen, Say it and Read aloud. Say it and Read aloud are wrapped in conditionals on Scenario and ReadAloud, so Anki only makes those cards when the field is filled. The model is created if missing, and otherwise its templates and styling are updated once per connection. An entry's `category` (validated by `validCategory`) picks the deck `<deck>::<category>`, defaulting to `4 Mined::Subtitles` for the paired extension and `4 Mined::Chats` otherwise. When the category of an existing v2 note changes, its cards move with `changeDeck`. Audio is made with `speak(text)` and stored with `storeMediaFile` as `replique-<entry id>-<hash of the French>.mp3`. The filename in the note's Audio field shows whether it is current, so audio is regenerated only when the French changes. A failure leaves Audio empty and the template falls back to Anki's `{{tts}}`. `createService` takes an injectable `speak`; an injected Anki client gets none unless a test passes one. The note type, the PalaceId field, the `.palace-french` data folder and the Noctis managed tag keep the earlier project name so existing collections and review history stay connected. Repeated delivery updates note fields, preserving existing Anki cards and review history. Multiple matching notes produce an error. A missing note is added again. Anki reviews are not imported into this database.

## Model, lookups and remote settings

`makeTutor(choice, settings)` returns `ask(task, input)` for one of `TUTOR_CHOICES`. `local` accepts only a loopback HTTP(S) OpenAI-compatible endpoint and calls `/chat/completions` with a 45 second timeout. `codex:<model>` runs `codex exec --model <model> --skip-git-repo-check -s read-only -o <file> -` and `claude:<model>` runs `claude -p --model <model> --output-format json --tools "" --setting-sources "" --strict-mcp-config --disable-slash-commands --no-session-persistence`. Both start without a shell in a fresh empty temporary folder, take the prompt on standard input only, strip API-key variables from the child environment, never use `--bare`, and are killed with their process tree after 120 seconds. All backends share one prompt and one item validator, so the answer shape is identical. The runner is injectable for tests.

`translate()` calls Cloud Translation v2 when a key is set, otherwise the free web endpoint, and returns the sentence translation with English alternatives. Google goes first and the model is used only where it adds something. Four switches, `uses = { context, notes, check, cards }`, say where. All default to on and are ignored while the model is off. Every entry records `meaningFrom`: `you`, `catalogue`, `google`, `model`, `manual` or `model-checked`. Entries saved before this field count as `you`.

Subtitles. `POST /api/explain` always answers without waiting for the model: catalogue, then Google for the selection and the whole line, then a single previous capture. When `context` is on, a model is set, and still no meaning was found (Google returned the text unchanged, nothing, or failed), the same request asks the model. `POST /api/explain/context` always asks it, is open to the extension pairing key, and needs a model with `context` on (403 otherwise). It takes `{ text, line, before, after, title }`, each string cut to 500 characters, and returns the `explain` shape with `meaningFrom` set to `model`. The model task is "Explain the selected French as used in this scene. Preserve the selected wording." and its input is `{ selected, subtitle, before, after, title }`. The extension takes `before` and `after` from the neighbouring cues of a native track or an asbplayer track. For visible captions the overlay keeps the last five distinct lines it has seen and sends the previous one as `before`.

Rough notes. Typed `= meaning` lines count as `you`, then the catalogue, then Google for up to 30 remaining lines. A reply equal to the line is an echo and counts as unresolved. When `notes` is on, one model call takes the still-unresolved lines and any line that looks like an English intention, as `{ notes }` with one line each. The task is to extract each intended expression, translating English intentions into natural French. Lines still unresolved become issues.

Cards. Reconcile runs in this order: read remote settings, import dumps, enrich, deliver, publish status. Enrichment handles up to 10 entries per round and stops after three failures. For an entry whose meaning is `google`, with `check` on, the task tells the model the English meaning came from machine translation and asks for the natural meaning in context with the French kept exactly. `store.checkMeaning` applies it, recomputes the identity, refuses silently when another entry already has that French and meaning, and sets `model-checked`. With `cards` on, the task asks for a second-person English scenario that does not contain the French (stored as `prompt`), the same scenario in simple A2 French (`scenarioFr`), notes on register and pronunciation (`context`), one example sentence (`example`) and up to six variants, merged by `store.enrich` and recorded in `enrichedWith`. The model input is `{ french, meaning, examples }` with up to three example lines. Meanings that are `you`, `catalogue` or `manual` are never changed. `store.edit` sets `meaningFrom` and `enrichedWith` to `manual`. A Google meaning is held back from Anki while `check` is on and its `checks` counter is below three. Each failed check adds one, so an unreachable model delays the card by three rounds. The website form and the extension may send `meaningFrom` as `catalogue`, `google` or `model`, and anything else is stored as `you`.

Codex isolation. `codex exec` reads `AGENTS.md` and config from `CODEX_HOME`. Each Codex call therefore gets a fresh temporary `CODEX_HOME` (mode 0700) holding a copy of `auth.json` only, plus `--ignore-user-config`. The directory is deleted in a `finally` block. If Codex refreshed the token in the copy and the original has not changed since, the refreshed file is written back, because refresh tokens can rotate.

Noctis writes the managed, archived thought `settingsEntryId` with `{ tutor, deck, uses }`, where `uses` holds the four booleans. A `lookup` value is ignored. Precedence is environment (`PALACE_MODEL_USES` for the switches), then Noctis, then the saved value, and invalid values are ignored. Clients rebuild only when an effective value changes. Réplique writes `statusEntryId` with the effective settings including `uses`, Anki state and entry counts, skipping unchanged writes for ten minutes. Neither entry is imported as a phrase dump.

## Remaining work

Failures retain catalogue/manual paths. Batch capture preserves resolved French and English pairs.

See the README for configuration. Imports are additive. Repeated encounters retain the original meaning and variations. Deploying the service across devices remains future work. Anki schedules reviews.
