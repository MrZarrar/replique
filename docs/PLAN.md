# Palace French plan

Build a French collection around Noctis Thought Palace, contextual subtitles and two-way recall. This is the delivery target. Each implemented slice needs its own recorded verification before it is described as delivered.

## Learning flow

Paste a natural batch of French expressions, optionally with translations, context and variants. Preview separate candidates and correct uncertain meanings before saving. A built-in expression catalogue provides a useful offline starting point. Optional local model enrichment produces editable suggestions.

On desktop, reuse free asbplayer for browser subtitles. Select a phrase from contextual captions and save the phrase or complete line with its citation. Keep both values separately. Imported captions and pasted lines provide the website fallback, including on iPad.

Review French to meaning and meaning to French. Keep progress separately for each direction. Repeated captures add citations or variants while preserving the item and its review history. Distinct meanings remain distinguishable. A content correction must preserve prior ratings and schedules.

## Integration and cost

Use Node.js 22, JavaScript ES modules, built-in SQLite and a vanilla responsive website. The local server owns durable state. No metered API or hosted account is required by default.

[asbplayer](https://docs.asbplayer.dev/) is the preferred desktop subtitle tool. Connect an approved companion extension to its [external API](https://docs.asbplayer.dev/docs/reference/external-api/), then send capture data to the authenticated loopback service. Streaming-site compatibility depends on the installed version and source. A subtitle-selection bridge needs a real end-to-end check.

Noctis stores a French Library book with one linked quote per expression. Import French-tagged thoughts and quotes linked to that book into the standalone collection, keeping stable source IDs. Save new or updated expressions through its authenticated Palace API.

Optional [AnkiConnect](https://raw.githubusercontent.com/FooSoft/anki-connect/master/README.md) integration targets the configured desktop version 6 API. Update stable notes so Anki retains its own review history. A local OpenAI-compatible server, such as LM Studio, can suggest explanations without tools. Both integrations require explicit configuration and stay optional.

## Delivery checks

1. Batch capture, validation, deduplication and persistent collection.
2. Contextual subtitle capture through the extension and website fallback.
3. Independent recall directions with history preserved after edits and recapture.
4. Palace round trip, optional Anki export and local-model enrichment.

Demo with fictional material: save "avoir beau" from "J'ai beau essayer, je n'y arrive pas", then save the full line separately. Capture the phrase again from a second source. Show one expression with both citations. Batch-add "ça marche" and "j'en ai marre", correct a meaning, then review both recall directions. Reimport a Palace thought and demonstrate that review history survives. Run the same capture/review flow at an iPad viewport size.

Record fixture tests separately from live asbplayer, Anki, Noctis and physical iPad evidence. A local website cannot read captions inside other apps. An iPad cannot reach the desktop through its own loopback address; remote access requires a separately secured deployment. Cross-device sync and universal streaming support are outside the initial acceptance target.
