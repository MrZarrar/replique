# Réplique

Collect the French you encounter in conversations and films. Paste a rough phrase list or click a subtitle while watching. Réplique keeps the original line and its source, explains the expression, and sends it to a French collection in Noctis Thought Palace. Its Anki integration makes two cards from each expression: understand it in French and recall it from an English prompt.

## Try it locally

With Node.js 22.23.2 installed, run:

```sh
git clone https://github.com/MrZarrar/replique.git
cd replique
npm start
```

Open [the phrasebook](http://127.0.0.1:43117). The app has no runtime package dependencies. Try pasting both lines into **Paste notes**:

```text
Je te tiens au courant = I'll keep you posted
Ça te dit ? = Fancy it?
```

Open an expression to see its source and recall prompt. Repeated encounters with the same wording and meaning add sources to the existing entry. Offline lookups use a small built-in French catalogue, your saved meanings and manual input. For open-ended contextual explanations, configure a local model below.

## Watch with French subtitles

Load the `extension` folder as an unpacked Chrome or Edge extension. Choose **Pair extension** in the phrasebook and paste the key in the extension settings. On a desktop video with French captions, enable **Toggle in-player study**. Click a word, drag across an expression or choose **Study full line**. You can see its meaning, check usage and variations, replay the line, and send it to the Palace.

The extension works with native text tracks and selected visible captions. For service-specific tracks, install asbplayer separately and connect its extension ID in settings. Its published compatibility list includes YouTube, Crunchyroll and Disney+. This project's end-to-end checks use a local captioned video. [Extension setup](extension/README.md) · [asbplayer compatibility](https://docs.asbplayer.dev/docs/compatibility/)

## Connect your collection

Choose **Connections** in the phrasebook and fill in only the integrations you want. They are saved on this computer, apply straight away, and the dialog reports whether each one answers. Tokens are never shown again after saving. A save is recorded locally first. Each configured destination has its own sync status and retries while the service is running.

The environment variables below do the same job and take precedence over saved values, which suits scripted setups.

| Integration | Environment variables | What it does |
| --- | --- | --- |
| Thought Palace | `PALACE_NOCTIS_URL`, `PALACE_NOCTIS_TOKEN` | Imports phrase dumps and publishes a **French** book with linked expression quotes. The configured core needs Palace write access. |
| Anki Desktop | `PALACE_ANKI_URL` (normally `http://127.0.0.1:8765`), optional `PALACE_ANKI_KEY`, `PALACE_ANKI_DECK` (default `Réplique`) | Uses the running profile's AnkiConnect v6 endpoint. Notes made in an earlier deck stay there and keep updating. A note has separate comprehension and production cards. Later examples update the note in place. |
| Local tutor | `PALACE_MODEL_URL` (for example `http://127.0.0.1:1234/v1`), `PALACE_MODEL_NAME` | Uses a loaded local chat model supporting JSON responses to explain uncatalogued expressions or interpret rough notes. |
| Storage | Optional `PALACE_DATA_PATH` | Defaults to `.palace-french/collection.sqlite` in the user's home folder. |

For Anki, install the add-on and keep the intended desktop profile open. Anki owns the review schedule. [AnkiConnect setup](https://github.com/FooSoft/anki-connect#install-and-run)

To keep the bridge running, run `scripts/install-startup.ps1` once in PowerShell. It starts Réplique minimised when you sign in to Windows. Delete `Réplique.lnk` from `shell:startup` to undo it.

Open an expression and choose **Edit** to correct its meaning, recall prompt, usage or variants. The Anki note and Palace quote update in place, so review history is kept.

To capture **inside Noctis**, write a thought, add the tag `french`, and save it. While the bridge is running, it checks the Palace at startup, after local saves and every minute. Imports skip sensitive and archived entries. You can also add a quote to the **French** book once the bridge has created it. On an iPad with access to your existing Noctis instance, this same tagged-thought workflow gives you a manual capture route. In-video study currently targets desktop browsers.

## Development

```sh
npm test
npm ci
npx playwright install chromium
npm run test:browser
```

The browser test starts a disposable phrasebook on port 43117. Stop the normal phrasebook first. To verify the companion against a built Noctis OS checkout, run `node tests/noctis-fixture.mjs <checkout>`. It starts an isolated core with temporary notes and a fresh database. Anki has a separate opt-in fixture that checks both card IDs and scheduling across an update. [Anki fixture instructions](docs/anki-fixture.md)

[Project plan](docs/PLAN.md) · [Implementation](docs/IMPLEMENTATION.md)
