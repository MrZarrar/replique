import {
  suggestedPhrase,
  selectedScope,
  asbSubtitles,
  timedCue,
  cueContext,
  connectAsb,
  inspectVideo,
  replayVideo,
} from "./capture.mjs";
import { palace, tellTab, showShortcuts, openShortcuts } from "./api.mjs";
import { normalizeSettings } from "./layout.mjs";

const el = (id) => document.getElementById(id);
const status = (text) => {
  el("status").textContent = text;
};
let capture,
  explanation,
  revision = 0;
const settings = await chrome.storage.local.get(["asb", "track", "hints"]);
el("hint").open = !!settings.hints;
el("settings").onclick = () => chrome.runtime.openOptionsPage();

function choose(text) {
  revision++;
  el("expression").value = text;
  explanation = null;
  el("detail").hidden = true;
}

async function current() {
  const version = ++revision;
  capture = null;
  explanation = null;
  el("study").hidden = true;
  status("Reading the current subtitle…");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    func: inspectVideo,
    args: ["fr"],
  });
  const frame = results
    .filter((f) => f.result)
    .sort(
      (a, b) =>
        Number(b.result.playing) - Number(a.result.playing) ||
        b.result.area - a.result.area,
    )[0];
  if (!frame)
    throw Error("Open a desktop video and enable its French subtitles.");
  const video = frame.result;
  let cue = video.line ? { line: video.line, at: video.at } : null;
  let warning = "";
  let around = { before: video.before, after: video.after };
  if (settings.asb) {
    const connection = connectAsb(settings.asb);
    try {
      const subtitles = await asbSubtitles(connection.rpc, settings.track ?? 0);
      const timed = timedCue(subtitles, video.seconds);
      if (timed) {
        cue = timed;
        around = cueContext(subtitles, video.seconds);
      }
    } catch (e) {
      warning = e.message;
    } finally {
      connection.close();
    }
  }
  if (version !== revision) return;
  if (!cue)
    throw Error(
      warning ||
        "No active cue. Pause on a French subtitle, or load a subtitle file in asbplayer.",
    );
  const url = new URL(tab.url || video.frameUrl);
  const sourceUrl = ["https:", "http:"].includes(url.protocol) ? url.href : "";
  capture = {
    ...video,
    ...cue,
    ...around,
    tabId: tab.id,
    frameId: frame.frameId,
    title: tab.title || "Video",
    url: sourceUrl,
  };
  el("line").textContent = cue.line;
  el("lineMeaning").hidden = true;
  choose(
    video.selection && cue.line.includes(video.selection)
      ? video.selection
      : cue.line,
  );
  el("study").hidden = false;
  status(
    warning
      ? "Using visible subtitles. " + warning
      : "Select words in the line or study it whole.",
  );
}

async function explain(route = "explain") {
  const text = el("expression").value.trim();
  selectedScope(text, capture.line);
  const version = ++revision;
  explanation = null;
  el("detail").hidden = true;
  status("Looking up this expression…");
  const scene = {
    before: (capture.before || "").slice(0, 500),
    after: (capture.after || "").slice(0, 500),
    title: (capture.title || "").slice(0, 500),
  };
  const data = await palace(route, {
    text,
    line: capture.line,
    ...(route === "explain/context" && scene),
  });
  if (version !== revision) return;
  explanation = { ...data, selected: text };
  const phrase = suggestedPhrase(data.matchedExpression, text, capture.line);
  el("suggestion").hidden = !phrase;
  el("suggestion").textContent = "Study " + phrase;
  el("suggestion").title = phrase ? data.matchedExpression.meaning || "" : "";
  const previous = data.previous || [];
  el("previous").hidden = !previous.length;
  el("encounter").replaceChildren(
    ...previous.map(
      (item) =>
        new Option(
          [item.meaning, item.example?.line, item.example?.title]
            .filter(Boolean)
            .join(" · "),
          item.id,
        ),
    ),
  );
  el("lineMeaning").textContent = data.lineMeaning || "";
  el("lineMeaning").hidden = !data.lineMeaning;
  el("alternatives").textContent = data.alternatives?.length
    ? "Also: " + data.alternatives.join(", ")
    : "";
  el("alternatives").hidden = !data.alternatives?.length;
  el("meaning").value = data.meaning || "";
  el("context").value = data.context || "";
  el("variants").textContent = data.variants?.length
    ? "Variants: " + data.variants.join(", ")
    : "";
  el("prompt").textContent =
    data.prompt || "Recall the expression from this scene.";
  el("detail").hidden = false;
  status(
    data.known
      ? "Review the details before saving."
      : "Add or check the meaning and usage before saving.",
  );
}

async function save() {
  const french = el("expression").value.trim();
  const scope = selectedScope(french, capture.line);
  const meaning = el("meaning").value.trim();
  if (explanation?.selected !== french || !meaning)
    throw Error("Add a meaning before saving.");
  const { line, title, url, at } = capture;
  await palace("entries", {
    french,
    scope,
    meaning,
    context: el("context").value.trim(),
    prompt: explanation.prompt || "",
    variants: explanation.variants || [],
    // The meaning keeps its origin only when you left it as looked up.
    meaningFrom: meaning === explanation.meaning ? explanation.meaningFrom : "you",
    source: { line, title, url, at },
  });
  status("Saved to Palace.");
}

async function replay() {
  const { tabId, frameId, index, at, sourceId, frameUrl } = capture;
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: replayVideo,
    args: [index, at, sourceId, frameUrl],
  });
  status("Replaying the subtitle.");
}

function action(id, fn) {
  el(id).onclick = async () => {
    el(id).disabled = true;
    try {
      await fn();
    } catch (error) {
      status(error.message);
    } finally {
      el(id).disabled = false;
    }
  };
}
action("overlay", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await tellTab(tab.id, { type: "command", name: "toggle-study" });
  window.close();
});
el("changeKeys").onclick = openShortcuts;
showShortcuts(el("keys"));
// "On demand" draws nothing until a shortcut. "Replace captions" shows Réplique's own subtitle line.
let mode = normalizeSettings(await chrome.storage.local.get("mode")).mode;
const showMode = () => {
  el("mode").textContent =
    mode === "replace" ? "Show site captions again" : "Replace site captions";
};
showMode();
el("mode").onclick = async () => {
  mode = mode === "replace" ? "demand" : "replace";
  await chrome.storage.local.set({ mode });
  showMode();
};
action("capture", current);
action("explain", () => explain());
action("context", () => explain("explain/context"));
action("suggestion", async () => {
  const phrase = suggestedPhrase(
    explanation?.matchedExpression,
    el("expression").value.trim(),
    capture.line,
  );
  if (!phrase) return;
  choose(phrase);
  await explain();
});
action("save", save);
action("example", async () => {
  const { line, title, url, at } = capture;
  await palace("entries", {
    existingId: el("encounter").value,
    source: { line, title, url, at },
  });
  status("Example added to the existing entry.");
});
action("replay", replay);
el("whole").onclick = () => choose(capture.line);
el("expression").oninput = () => choose(el("expression").value);
document.addEventListener("selectionchange", () => {
  const selection = window.getSelection();
  if (
    !selection?.rangeCount ||
    selection.isCollapsed ||
    !el("line").contains(selection.getRangeAt(0).commonAncestorContainer)
  )
    return;
  const text = selection.toString().trim();
  if (text) choose(text);
});
current().catch((error) => status(error.message));
