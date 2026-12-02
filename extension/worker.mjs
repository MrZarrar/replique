import { palace, tellTab } from "./api.mjs";
import { connectAsb, asbSubtitles } from "./capture.mjs";
import { normalizeSettings, siteKey, withPosition, popoutBounds } from "./layout.mjs";

chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

const prefKeys = ["mode", "fontSize", "opacity", "theme", "maxWidth", "hints", "positions"];

// Shortcuts. A tab that has no Réplique script yet gets one injected (the shortcut grants activeTab).
chrome.commands.onCommand.addListener(async (name, tab) => {
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (tab?.id == null) return;
  try {
    await tellTab(tab.id, { type: "command", name });
  } catch (error) {
    console.warn("Réplique shortcut failed:", error.message);
  }
});

// Settings changes reach open pages live. Content scripts cannot read storage, so the worker tells them.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !prefKeys.some((key) => key in changes)) return;
  for (const tab of await chrome.tabs.query({}))
    chrome.tabs.sendMessage(tab.id, { type: "prefs-changed" }).catch(() => {});
});

// Pop-out windows, one per video tab. The map lives in session storage so it survives the worker sleeping.
const popouts = async () => (await chrome.storage.session.get("popouts")).popouts ?? {};
async function popOut(tabId) {
  const open = await popouts();
  if (open[tabId])
    try {
      await chrome.windows.update(open[tabId], { focused: true });
      return;
    } catch {}
  const { popout } = await chrome.storage.local.get("popout");
  const win = await chrome.windows.create({
    type: "popup",
    url: chrome.runtime.getURL("panel.html?tabId=" + tabId),
    ...popoutBounds(popout),
  });
  await chrome.storage.session.set({ popouts: { ...(await popouts()), [tabId]: win.id } });
}
async function closePopout(tabId) {
  const id = (await popouts())[tabId];
  if (id != null) await chrome.windows.remove(id).catch(() => {});
}
chrome.windows.onRemoved.addListener(async (windowId) => {
  const open = await popouts();
  const tabId = Object.keys(open).find((key) => open[key] === windowId);
  if (tabId == null) return;
  delete open[tabId];
  await chrome.storage.session.set({ popouts: open });
  chrome.tabs.sendMessage(Number(tabId), { type: "popout-closed" }).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => closePopout(tabId));
let boundsTimer;
chrome.windows.onBoundsChanged.addListener((win) => {
  clearTimeout(boundsTimer);
  boundsTimer = setTimeout(async () => {
    if (!Object.values(await popouts()).includes(win.id) || win.state !== "normal") return;
    const { left, top, width, height } = await chrome.windows.get(win.id);
    await chrome.storage.local.set({ popout: { left, top, width, height } });
  }, 400);
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.tab) return;
  // Line updates are for the pop-out window only.
  if (message.type === "line") return;
  async function dispatch() {
    if (message.type === "prefs") {
      const stored = await chrome.storage.local.get(prefKeys);
      return {
        settings: normalizeSettings(stored),
        positions: stored.positions?.[siteKey(sender.url || sender.tab.url)] ?? {},
        hints: !!stored.hints,
      };
    }
    if (message.type === "position") {
      const { positions } = await chrome.storage.local.get("positions");
      const site = siteKey(sender.url || sender.tab.url);
      await chrome.storage.local.set({
        positions: withPosition(positions, site, message.body?.kind, message.body?.fraction),
      });
      return {};
    }
    if (message.type === "popout") return popOut(sender.tab.id).then(() => ({}));
    if (message.type === "popout-close") return closePopout(sender.tab.id).then(() => ({}));
    if (message.type === "tracks") {
      const { asb, track, hints } = await chrome.storage.local.get([
        "asb",
        "track",
        "hints",
      ]);
      if (!asb) return { subtitles: [], hints };
      const [active] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      if (active?.id !== sender.tab.id)
        throw Error("Focus the video and open the study panel again.");
      const connection = connectAsb(asb);
      try {
        return {
          subtitles: await asbSubtitles(connection.rpc, track ?? 0),
          hints,
        };
      } finally {
        connection.close();
      }
    }
    if (message.type === "explain") return palace("explain", message.body);
    if (message.type === "explain-context")
      return palace("explain/context", message.body);
    if (message.type === "save") {
      const body = message.body;
      const url = new URL(sender.tab.url || sender.url);
      body.source.url = ["https:", "http:"].includes(url.protocol)
        ? url.href
        : "";
      body.source.title = sender.tab.title || "Video";
      return palace("entries", body);
    }
    throw Error("Unknown request.");
  }
  dispatch().then(
    (data) => respond({ data }),
    (e) => respond({ error: e.message }),
  );
  return true;
});
