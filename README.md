# Réplique

Collect the French you encounter in conversations and films. Paste a rough phrase list or click a subtitle while watching. Réplique keeps the original line and its source, explains the expression, and sends it to a French collection in Noctis Thought Palace. Its Anki integration makes scenario cards with audio: hear the French and say what it means, say it from a situation, and read it aloud.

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

Open an expression to see its source and recall prompt. Repeated encounters with the same wording and meaning add sources to the existing entry. Offline lookups use a small built-in French catalogue, your saved meanings and manual input. For contextual explanations and card building, choose a model below.

## Watch with French subtitles

Load the `extension` folder as an unpacked Chrome or Edge extension. Choose **Pair extension** in the phrasebook and paste the key in the extension settings. Turn on the site's French captions and watch as usual. Réplique stays out of the way until you press a shortcut:

- `Alt+S` pauses on the current line and opens a study panel with clickable words. Press it again or Esc to close the panel and carry on playing.
- `Alt+R` replays the current or last line.
- `Alt+Shift+S` saves the whole line to your Palace and shows a short "Saved" toast.

Change the keys at `chrome://extensions/shortcuts`. In the panel you can see the meaning, check usage and variations, replay the line and send it to the Palace. Drag the panel by its title bar, restyle it in settings, or choose **Pop out** to move it to a second monitor. The optional **Replace captions** mode shows Réplique's own clickable subtitle line and hides the site's captions.

The extension works with native text tracks and the visible captions on YouTube, Netflix, Disney+ and Prime Video. For service-specific tracks, install asbplayer separately and connect its extension ID in settings. Its published compatibility list includes YouTube, Crunchyroll and Disney+. This project's end-to-end checks use a local captioned video. [Extension setup](extension/README.md) · [asbplayer compatibility](https://docs.asbplayer.dev/docs/compatibility/)

## Connect your collection

Choose **Connections** in the phrasebook and fill in only the integrations you want. They are saved on this computer, apply straight away, and the dialog reports whether each one answers. Tokens are never shown again after saving. A save is recorded locally first. Each configured destination has its own sync status and retries while the service is running.

The environment variables below do the same job and take precedence over saved values, which suits scripted setups.

| Integration | Environment variables | What it does |
| --- | --- | --- |
| Thought Palace | `PALACE_NOCTIS_URL`, `PALACE_NOCTIS_TOKEN` | Imports phrase dumps and publishes a **French** book with linked expression quotes. The configured core needs Palace write access. |
| Anki Desktop | `PALACE_ANKI_URL` (normally `http://127.0.0.1:8765`), optional `PALACE_ANKI_KEY`, `PALACE_ANKI_DECK` (default `Réplique`) | Uses the running profile's AnkiConnect v6 endpoint. New notes use the **Réplique v2** note type and go into a subdeck of the deck (see [Anki cards](#anki-cards)). Notes made earlier on Palace French v1 stay where they are and keep updating. Later examples update the note in place. |
| Model | `PALACE_TUTOR` (`off`, `local`, `codex:gpt-6-luna`, `codex:gpt-6.1-terra`, `codex:gpt-6.1-sol` or `claude:claude-sonnet-5-5`), `PALACE_MODEL_USES` (a comma list of `context`, `notes`, `check`, `cards`, or `none`; default all four) | Adds context, checks meanings and builds the Anki cards. Defaults to `local` when a local model is set, otherwise `off`. See [Choosing the model](#choosing-the-model). |
| Local model | `PALACE_MODEL_URL` (for example `http://127.0.0.1:1234/v1`), `PALACE_MODEL_NAME` | A loaded LM Studio chat model that supports JSON responses. Used when the model choice is `local`. |
| Google Translate | Optional `PALACE_TRANSLATE_KEY` | A Cloud Translation API key. Without one, lookups use Google's free web endpoint, which is unofficial and can be rate limited. |
| Storage | Optional `PALACE_DATA_PATH` | Defaults to `.palace-french/collection.sqlite` in the user's home folder. |

### Choosing the model

Pick the model in **Connections**. The local LM Studio model, the Codex models (GPT-6 Luna, GPT-6.1 Terra, GPT-6.1 Sol) and Claude Sonnet 5.5 are available. Codex and Claude run through the `codex` and `claude` command line tools you are already signed in to, so they use your ChatGPT or Claude subscription. Réplique never uses an API key for them and does not pass `claude --bare`. Each call runs in an empty temporary folder with no tools, and the prompt travels on standard input.

Google Translate answers first, because it is fast. The model is used only where it adds something, and four switches under **Use the model for** in **Connections** decide where. They all start on once you choose a model and do nothing when the model is off.

| Switch | What the model does |
| --- | --- |
| Explain subtitles in context | A subtitle lookup asks the model by itself when Google returns the text unchanged or nothing and nothing else knows the expression. The study view also gets an **Explain in context** button that sends the neighbouring subtitle lines and the page title. |
| Understand rough notes | Lines Google cannot translate, and lines that look like an English intention, go to the model in one call. The rest of the dump never reaches it. |
| Check Google meanings | The model checks a meaning that came from Google, and corrects it when it is wrong. That card waits for the check before it goes to Anki, or goes out after three failed checks. |
| Write the cards | The model writes a scenario in English, the same scenario in simple French, notes on register and pronunciation, an example sentence and up to six variants, keeping your French and meaning. |

### Anki cards

Each new expression becomes one **Réplique v2** note with up to three cards. **Listen** always exists: it plays the audio and asks what it means and when you would say it. **Say it** exists when the note has a scenario and asks you to say the French out loud. **Read aloud** exists when the entry is marked for it. The note type is created on first sync and its templates and styling are refreshed afterwards.

Every entry has a category such as `2 Everyday::Greetings` (up to three segments of letters, digits, spaces and hyphens, 60 characters at most). Its cards go to `<deck>::<category>`, and cards move when the category changes. Without a category, extension and subtitle captures go to `4 Mined::Subtitles` and everything else to `4 Mined::Chats`. The single-phrase form has an optional subdeck choice.

Audio comes from Google Translate's free text-to-speech endpoint, which is unofficial. It is stored in Anki's media folder once per spelling of the French. If it fails the card still syncs and Anki's built-in text to speech plays instead.

To import a hand-written pack, run the phrasebook and then `node scripts/import-pack.mjs pack.json`. The file is an array of `{ french, meaning, category, scenario, scenarioFr, notes, example, readAloud }`. Entries with a scenario, scenarioFr, notes and example are not rewritten by the model. Running it again does not duplicate entries.

Meanings you typed, catalogue meanings and meanings you edited are never changed by the model. An expression you edit yourself is left alone.

Codex runs with a private, temporary Codex home that holds only your ChatGPT sign-in, so your own `AGENTS.md` instructions and Codex settings are never sent with the French prompts.

From a French room in Noctis Thought Palace the same model, switches and deck settings can be changed remotely. Those fields then show **Set in Noctis**, and an environment variable still wins. Réplique publishes its health back to a hidden Palace entry for Noctis.

For Anki, install the add-on. When cards are waiting and Anki is closed, Réplique starts it (at most once every five minutes) and syncs to AnkiWeb after adding cards, so AnkiMobile gets them. Set `PALACE_ANKI_PATH` for a non-standard install, or `off` to stop the auto-start. Anki owns the review schedule. [AnkiConnect setup](https://github.com/FooSoft/anki-connect#install-and-run)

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
