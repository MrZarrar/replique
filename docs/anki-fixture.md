# Test with a disposable Anki profile

Start a separate Anki desktop instance with its own temporary base directory using Anki's `-b` option. In that instance, create a fresh profile named `PalaceFrenchFixture-local`. Install AnkiConnect into the temporary instance and set its `webBindPort` to `18765`. Restart that instance with the same base directory and leave the fixture profile active throughout the test.

Run from the project directory in PowerShell:

```powershell
$env:ANKI_FIXTURE_PROFILE = 'PalaceFrenchFixture-local'
node tests/anki-fixture.mjs
```

Set `ANKI_FIXTURE_KEY` if the instance requires an API key. The checker defaults to `http://127.0.0.1:18765`. To use another dedicated loopback port, set `ANKI_FIXTURE_URL`. It checks the active profile before each call and requires an empty collection at startup.

The test creates one note with two cards, records one review, edits the meaning and compares both cards' identities and scheduling fields. A passing run prints the IDs. The temporary profile retains the result for inspection. Use a fresh profile for each run.
