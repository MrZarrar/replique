# Palace French implementation

This is the implementation contract and acceptance guide. Check the current source and verification records for delivered behavior. Proposed endpoints and modules below must be matched to the final implementation before claiming completion.

## Runtime and boundaries

Node.js 22 runs JavaScript ES modules, a loopback HTTP service and built-in SQLite. A vanilla responsive client uses the same service. Keep database files, local configuration, credentials, captured private content and model responses out of Git. No browser dependency on private Noctis packages is required.

Keep four boundaries clear: deterministic capture/review domain logic; SQLite persistence; HTTP and browser UI; optional adapters. The loopback API must authenticate extension writes, check allowed origins and bound request sizes. Bind to loopback by default. A browser extension contains a scoped capture credential supplied during local setup, never a Noctis owner token. Serve source text as escaped text, including subtitles and model output.

## Capture and identity

An expression has a stable ID, French text, approved English meaning, contextual explanation, accepted variants and timestamps. Keep the selected phrase and original subtitle line separately. A citation retains source title, sanitized URL when available, original line, adjacent context and optional track/start/end timestamps. Missing source details remain unknown.

Batch input supports French expressions and explicit meaning/context/variant fields, with a candidate preview before save. Ambiguous language direction and unsupported text become visible issues. The built-in catalogue can fill known expressions. Model suggestions remain editable and distinguishable from source text.

Normalize Unicode NFC, apostrophe shape and repeated whitespace for duplicate lookup; retain original accents and spelling. Match within the French collection and keep phrase/full-line identities distinct. Do not merge different senses solely because the surface text matches. Repeated capture requests return the existing result. New citations attach to the stable expression. Uncertain matches require a visible decision.

SQLite transactions save the expression, citation and recall-card initialization together. Each recall direction has a stable card identity and separate progress. Record ratings as durable events. Editing a meaning, importing an updated Palace entry or merging a confirmed duplicate must preserve review events and due state. An automated answer match provides feedback; the learner's rating controls scheduling.

## asbplayer and extension

Use an approved companion extension and authenticated loopback capture route. Probe the installed upstream interface before enabling commands. The [external API](https://docs.asbplayer.dev/docs/reference/external-api/) includes `client-info`, `rpc.discover`, `get-bound-media`, `get-subtitles`, `mine-subtitle` and `get-mining-history`. Target an explicit media ID. Caption times use milliseconds; `seek-timestamp` uses seconds. A published mining request is an acknowledgement; verify the resulting saved record before reporting capture complete.

Prove one supported browser source first. The website can display retrieved or imported captions for phrase selection. Selection inside the asbplayer overlay requires a verified extension hook; retain copy/paste fallback. The [upstream bridge guide](https://docs.asbplayer.dev/docs/guides/web-socket-server/) is an alternative interface reference.

Main asbplayer source is AGPL. Its generated [external API contract](https://raw.githubusercontent.com/asbplayer/asbplayer/main/external-api/README.md) is Unlicense. Consume the supported interface and record versions/licenses before copying or bundling source.

## Noctis Palace

Use existing routes: `GET /palace/entries`, `GET /palace/entries/:id`, and `POST /commands/palace.save`. Archive/restore use their corresponding command routes. Save requires `entryId`, `idempotencyKey`, `contents`, and the current `expectedHash` for updates. Preserve receipts and handle stale hashes as conflicts. Indexing can remain pending after a successful file save.

Create or select a book titled French Library. A book requires a title. Each learning expression is a `quote` with that book's `bookId`, its French text, approved meaning and context/citations in the body, explicit tags/sensitive/archived values and connections. Preserve the adapter's expression-to-entry mapping so updates reuse the same remote entry. Strict Palace schemas have no native French or flashcard kind.

Inbound capture pages through all entries and accepts exact French-tagged thoughts or quotes attached to the selected French Library book. Filter tags locally: the current API has no dedicated tag query. Track entry UUID/content hash and per-expression receipts. An unchanged source is a no-op. Changed sources produce editable candidates; archived entries stop creating new candidates while existing study history remains. Exclude self-exported unchanged records to avoid import/export loops.

The existing Palace desk already accepts phrase dumps. A direct "Add to French" desk action would require a separate Noctis UI/bridge route change. Until that exists, saving the tagged thought and explicitly importing it is the supported integration target.

Reference companion source: `packages/contracts/src/palace.ts`, `apps/core/src/palace/service.ts`, `apps/core/src/api/http.ts`, `apps/web/src/palace/api.ts`, and `apps/web/src/pages/ThoughtPalace.tsx`.

The companion accepts bearer credentials or browser sessions; cookie mutations need `X-Noctis-CSRF`. Sensitive content also requires an unlocked principal. Keep credentials server-side. Connecting the live companion and its storage requires explicit configuration. Never copy its owner credential into the website or extension.

## Optional adapters

AnkiConnect: use the configured desktop version 6 endpoint and documented action format, keeping the listener local. Create one note with a stable expression ID and two recall templates. Save its note ID, update fields in place and preserve Anki scheduling. A missing remote note produces a repair choice. Treat Anki and local review histories separately. The current [upstream documentation](https://raw.githubusercontent.com/FooSoft/anki-connect/master/README.md) also describes a newer v1 API; implementing that is a separate adapter decision.

Local explanation: accept an explicitly configured OpenAI-compatible base URL/model, such as LM Studio. Send only the selected phrase and bounded context. Provide no tools, credentials or arbitrary file access. Validate returned JSON and treat it as untrusted text. A timeout, unavailable model or malformed reply keeps the manual draft intact. Metered endpoints require separate explicit opt-in and are disabled by default.

## Focused verification

- Capture: mixed batch formats, reversed language pairs, unknown meaning, apostrophes/accents, variants, phrase versus line, replay and multiple citations.
- Review: independent directions, deterministic clock, duplicate rating events and unchanged history after content edits or Palace reimport.
- Adapters: absent client, unsupported asbplayer methods, timestamp units, acknowledgement versus saved record, Palace pagination/hash conflicts/import loops, Anki update identity and model failure.
- HTTP/UI: refused unauthorized writes, origin/size limits, escaped source text, saved/error states and a touch-friendly narrow viewport.

Write a focused failing test before production behavior and verify red/green. Run the repository's targeted tests and applicable syntax/build checks. Exercise the fictional demo in PLAN.md. Record actual commands/results and distinguish mocks, live integrations and physical-device behavior. Commit only the verified slice and preserve unrelated work.
