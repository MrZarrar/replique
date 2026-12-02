// Pop-out study window. It follows one tab's current line through messages from that tab's content script.
import { createStudy, studyCss, studyMarkup } from "./studyview.mjs";
import { normalizeSettings, themeVars } from "./layout.mjs";
import { palace } from "./api.mjs";

const tabId = Number(new URLSearchParams(location.search).get("tabId"));
const stored = await chrome.storage.local.get([
  "mode",
  "fontSize",
  "opacity",
  "theme",
  "maxWidth",
  "hints",
]);
const settings = normalizeSettings(stored);
// The window is opaque. A transparent theme falls back to the dark card.
const vars = themeVars({ ...settings, opacity: 1, theme: settings.theme === "clear" ? "dark" : settings.theme }, "panel");
const style = document.createElement("style");
style.textContent =
  studyCss +
  `html,body{margin:0;height:100%}
  body{background:var(--bg);padding:12px 14px;overflow:auto;--fg:${vars.color};--bg:${vars.background};--bg-solid:${vars.solid};--ctl:${vars.ctl};--edge:${vars.edge};--shadow:none;--fs:${settings.fontSize}px}
  #follow{font-size:12px;opacity:.7;margin:0 0 4px}`;
document.head.append(style);
document.querySelector("main").innerHTML =
  `<p id="follow">Following the video. Close this window to return to normal.</p>` + studyMarkup;

let page = { title: "Video", url: "" };
const tell = (message) => chrome.tabs.sendMessage(tabId, message);
const study = createStudy(document, {
  title: () => page.title,
  async call(type, body) {
    if (type === "explain") return palace("explain", body);
    if (type === "explain-context") return palace("explain/context", body);
    if (type === "save")
      return palace("entries", {
        ...body,
        source: { ...body.source, url: page.url, title: page.title },
      });
    throw Error("Unknown request.");
  },
  control(action, cue) {
    return tell({ type: "control", action, at: cue?.at }).catch(() =>
      study.status("The video tab is not reachable."),
    );
  },
  back() {
    study.reset();
    return tell({ type: "control", action: "play" }).catch(() => {});
  },
});
study.setHints(settings.hints);

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || sender.tab?.id !== tabId) return;
  if (message.type !== "line") return;
  page = message.page ?? page;
  study.setCue(message.cue);
});

try {
  const reply = await tell({ type: "control", action: "line" });
  if (reply?.page) page = reply.page;
  study.open(reply?.cue ?? null);
} catch {
  study.open(null);
  study.setNotice("Open the video tab, then pop the panel out again.");
}
