# Réplique plan

Réplique collects conversational French from notes and browser subtitles, keeps the original context, and delivers expressions to Noctis Thought Palace and Anki. It runs locally with Node.js, SQLite and a responsive website.

## Implemented workflow

Paste phrase notes, translations and variants into the website, or enter one expression with its English meaning. A built-in catalogue fills familiar expressions. Unresolved lines produce issues. Batch capture saves resolved items directly; it has no separate approval preview.

The desktop extension captures a subtitle, lets the learner select a phrase or the full line, explains it through the local service, and saves the checked meaning with a citation. asbplayer is the preferred subtitle source when configured. Visible captions provide a fallback. The extension also provides a study overlay and replay controls.

The collection stores meanings, usage, recall prompts, variants and source examples. Configured integrations synchronise automatically. Noctis receives a book titled French and linked expression quotes. Anki receives two card templates: understand the French and produce it from an English prompt. Anki owns review and scheduling.

## Scope and limits

Everything works without a metered API. Optional local model enrichment uses a loopback OpenAI-compatible server, such as LM Studio, with text messages and no tools. External integrations require configuration; the default service keeps captures locally.

The website is responsive, while the service binds to desktop loopback. iPad use requires a separately secured remote-access arrangement. Pasting a line is the website fallback; browser extension capture and access to captions inside other apps have separate compatibility limits.

Connections are saved from the website and existing expressions can be edited. Future work includes a batch approval preview, backup tooling and a deliberate cross-device access design. There is no local spaced-repetition scheduler or bidirectional Anki review synchronisation.

## Demonstration

Capture "ça marche" from a fictional subtitle, check the meaning, and save the full source line. Capture the same expression and meaning from a second source: its stable item gains another citation. Save the complete line separately when its wording differs. Import a French-tagged Palace thought, synchronise the collection, and show the two Anki recall templates. Repeat synchronisation to demonstrate stable note identity.

Use repository tests for deterministic behavior. Record live asbplayer, Noctis and Anki checks separately from fixtures and browser-layout checks. Availability in source establishes implementation; live delivery requires its own evidence.
