import { palace } from "./api.mjs";
import { connectAsb, asbSubtitles } from "./capture.mjs";

chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.tab) return;
  async function dispatch() {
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
        throw Error("Focus the video and enable study subtitles again.");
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
