# Desktop subtitle capture

In Chrome or Edge, enable Developer mode on the extensions page, choose **Load unpacked** and select this directory. Pin Réplique. Open its settings, paste the pairing key from the running Réplique phrasebook and save. Réplique runs on YouTube, Crunchyroll, Disney+, Netflix and Prime Video. On other sites a shortcut or the popup still works on the tab you are viewing.

## Watching

Keep the site's own French captions on. In the default **On demand** mode Réplique draws nothing until you press a shortcut. The shortcuts work in fullscreen too.

| Shortcut | Action |
| --- | --- |
| `Alt+S` | Pause, grab the current line (the previous one stays available) and open the study panel. Press it again or Esc to close the panel. Playback resumes if the video was playing before. |
| `Alt+R` | Replay the current or last captured line. |
| `Alt+Shift+S` | Save the whole line to your Palace without opening anything. A toast says "Saved" or shows the error for two seconds. |

The popup and the settings page list the current keys. **Change shortcuts** opens `chrome://extensions/shortcuts`.

In the panel, click a word or drag across an expression. Choose **Study full line** for the whole line, **Explain in context** to ask the model with the neighbouring subtitles and the page title, **Replay** for the cue, **Previous line** for the line before, and **Send to Palace** to save. Edit the meaning and usage first if you like. For a phrase you saved before, select the earlier encounter and choose **Add example** to attach the new scene. **Back to video** closes the panel.

The panel opens at the top right of the player and never starts below the vertical centre. Drag it by its title bar, or the subtitle line by its dotted handle. Positions are remembered per site as fractions of the player. **Reset position** in settings clears them. Settings also hold font size, background opacity, theme (dark, light or transparent with text shadow) and maximum width. They apply to open videos straight away.

**Pop out** opens the study view in its own small window that follows the video's current line, so it can sit on a second monitor. The window remembers its size and position. Close it to return to normal.

### Replace captions mode

Choose **Replace captions** in settings, or switch from the popup. Réplique then shows its own subtitle line. Click a word to open the panel on it. The site's caption layer is made transparent (YouTube, Netflix, Disney+, Prime Video and native text tracks) so two sets of subtitles never show. Réplique still reads the site's captions, so keep them switched on in the player. Switch back to **On demand** if a site's captions are not picked up.

### Toolbar workflow

You can still open Réplique from the toolbar, choose **Capture current subtitle**, select an expression in the line or type a substring, then **Explain** and **Send to Palace**. Replay starts at the timestamp in the captured cue. Visible-caption fallbacks start at the moment the line first appeared. The source includes the page title, URL and time in seconds.

For the asbplayer workflow, install asbplayer v1.23 or above separately. Copy its extension ID from the browser extensions page into Réplique settings. Load the French track in asbplayer (first track is 0) and choose its track number in Réplique. Approve the connection when asbplayer prompts, then capture again. asbplayer handles site-specific subtitles and local subtitle files. The popup asks for cues loaded in the active tab. Capturing without asbplayer uses active browser text tracks or visible caption elements where available. Platform, account and player changes can affect which tracks are exposed.

Capture requires a desktop browser video. The helper runs on the same computer at port 43117. The extension uses its pairing secret only for the loopback helper. Selecting a line does not save an entry until you press **Send to Palace**. Réplique creates the Anki cards.

## Upstream

This independent client uses the documented asbplayer runtime port and JSON-RPC methods `initialize`, `approval-state` and `get-subtitles`. asbplayer is a separately installed AGPL-3.0-or-later project with some MIT-licensed portions. This directory contains no vendored upstream source. [Connection guide](https://docs.asbplayer.dev/docs/guides/external-extensions/) · [Protocol reference](https://docs.asbplayer.dev/docs/reference/external-api/) · [Upstream license](https://github.com/asbplayer/asbplayer/blob/main/LICENSE)

## Browser integration check

With Playwright available to Node and its Chromium installed, run the following from the repository root. Close any Réplique phrasebook using port 43117 before starting the check.

    node tests/extension-browser.mjs

The test starts the real helper on loopback with an in-memory SQLite collection and opens a temporary browser profile. It uses the app's pairing dialog, checks the extension key's restricted permissions, captures a timed French cue, attaches another scene to the same expression and reopens the collection in the website. The captioned film is a local fixture.
