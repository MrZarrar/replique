# Desktop subtitle capture

In Chrome or Edge, enable Developer mode on the extensions page, choose **Load unpacked** and select this directory. Pin Palace French. Open its settings, paste the pairing secret from the running local Palace app and save.

For YouTube, Crunchyroll or Disney+, enable French captions and pause on a line. Open Palace French from the toolbar and choose **Toggle in-player study**. Click a word in the study subtitles or drag across a phrase. The video pauses for the explanation. Edit the meaning and usage, replay the cue, or choose **Send to Palace**. **Back to video** resumes playback. Close the strip with its close button. For toolbar-only study, leave the strip closed. Select an expression in the displayed line, type a substring, or choose **Use full line**. Choose **Explain**, check or edit the meaning and usage, then **Send to Palace**. Replay starts at the timestamp in the captured cue. Visible-caption fallbacks start at the moment of capture. The source includes the page title, URL and time in seconds. For a previously saved phrase, select the earlier encounter and choose **Add example** to keep the existing card and attach the new scene.

For the asbplayer workflow, install asbplayer v1.23 or above separately. Copy its extension ID from the browser extensions page into Palace French settings. Load the French track in asbplayer (first track is 0) and choose its track number in Palace French. Approve the connection when asbplayer prompts, then capture again. asbplayer handles site-specific subtitles and local subtitle files. The popup asks for cues loaded in the active tab. Capturing without asbplayer uses active browser text tracks or visible caption elements where available. Platform, account and player changes can affect which tracks are exposed.

Capture requires a desktop browser video. The helper runs on the same computer at port 43117. The extension uses its pairing secret only for the loopback helper. Selecting a line does not save an entry until you press **Send to Palace**. Card creation is handled by Palace.

## Upstream

This independent client uses the documented asbplayer runtime port and JSON-RPC methods `initialize`, `approval-state` and `get-subtitles`. asbplayer is a separately installed AGPL-3.0-or-later project with some MIT-licensed portions. This directory contains no vendored upstream source. [Connection guide](https://docs.asbplayer.dev/docs/guides/external-extensions/) · [Protocol reference](https://docs.asbplayer.dev/docs/reference/external-api/) · [Upstream license](https://github.com/asbplayer/asbplayer/blob/main/LICENSE)

## Browser integration check

With Playwright available to Node and its Chromium installed, run the following from the repository root. Close any Palace helper using port 43117 before starting the check.

    node tests/extension-browser.mjs

The test starts the real helper on loopback with an in-memory SQLite collection and opens a temporary browser profile. It uses the app's pairing dialog, checks the extension key's restricted permissions, captures a timed French cue, attaches another scene to the same expression and reopens the collection in the website. The captioned film is a local fixture.
