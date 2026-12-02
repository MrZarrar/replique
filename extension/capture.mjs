export function timedCue(subtitles, seconds) {
  const active = subtitles.filter(
    (s) =>
      s.start <= seconds * 1000 && seconds * 1000 < s.end && s.text?.trim(),
  );
  if (!active.length) return null;
  return {
    line: active.map((s) => s.text.trim()).join(" "),
    at: Math.min(...active.map((s) => s.start)) / 1000,
  };
}

// The cue before and after the active one, for "Explain in context". Each is bounded to 500 characters.
export function cueContext(subtitles, seconds) {
  const ms = seconds * 1000;
  const cues = subtitles
    .filter((s) => s.text?.trim())
    .sort((a, b) => a.start - b.start);
  const at = cues.findIndex((s) => s.start <= ms && ms < s.end);
  const text = (s) => s?.text.trim().slice(0, 500) ?? "";
  return at < 0
    ? { before: "", after: "" }
    : { before: text(cues[at - 1]), after: text(cues[at + 1]) };
}

export function suggestedPhrase(match, text, line) {
  const phrase = match?.french;
  return typeof phrase === "string" &&
    phrase !== text &&
    line.includes(phrase) &&
    phrase.includes(text)
    ? phrase
    : "";
}

export function selectedScope(text, line) {
  if (!text || !line.includes(text))
    throw Error("Select words from the captured line.");
  return text === line ? "line" : "expression";
}

export async function asbSubtitles(rpc, trackNumber) {
  let { state } = await rpc("initialize", {
    name: "Réplique",
    version: "1.0.0",
  });
  for (let tries = 0; state === "pending" && tries < 10; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    ({ state } = await rpc("approval-state", {}));
  }
  if (state !== "approved")
    throw Error("Open asbplayer, approve Réplique, then capture again.");
  const { subtitles } = await rpc("get-subtitles", {
    trackNumbers: [trackNumber],
  });
  return subtitles;
}

export async function readAsb(rpc, seconds, trackNumber) {
  return timedCue(await asbSubtitles(rpc, trackNumber), seconds);
}

export function connectAsb(id) {
  const port = chrome.runtime.connect(id, { name: "asbplayer-external-v1" });
  const pending = new Map();
  port.onMessage.addListener((message) => {
    const call = pending.get(message.id);
    if (call)
      message.error
        ? call.reject(Error(message.error.message))
        : call.resolve(message.result);
  });
  port.onDisconnect.addListener(() => {
    const reason =
      chrome.runtime.lastError?.message || "asbplayer disconnected.";
    for (const call of pending.values()) call.reject(Error(reason));
  });
  return {
    close: () => port.disconnect(),
    rpc(method, params) {
      const requestId = crypto.randomUUID();
      let timer;
      return new Promise((resolve, reject) => {
        pending.set(requestId, { resolve, reject });
        timer = setTimeout(
          () => reject(Error("asbplayer did not respond.")),
          4000,
        );
        port.postMessage({ jsonrpc: "2.0", id: requestId, method, params });
      }).finally(() => {
        clearTimeout(timer);
        pending.delete(requestId);
      });
    },
  };
}

// Injected into each permitted frame by chrome.scripting. Keep this function self-contained.
export function inspectVideo(trackLanguage) {
  const videos = [...document.querySelectorAll("video")];
  const visible = videos
    .map((video, index) => {
      const rect = video.getBoundingClientRect();
      return { video, index, area: rect.width * rect.height };
    })
    .filter((item) => item.area > 0)
    .sort((a, b) => b.area - a.area);
  if (!visible.length) return null;
  const { video, index, area } = visible[0];
  const seconds = video.currentTime;
  const selection = window.getSelection()?.toString().trim() || "";
  const tracks = [...video.textTracks].filter((t) =>
    ["captions", "subtitles"].includes(t.kind),
  );
  const track =
    tracks.find(
      (t) =>
        t.language.toLowerCase().startsWith(trackLanguage) &&
        t.activeCues?.length,
    ) || tracks.find((t) => t.mode === "showing" && t.activeCues?.length);
  const cues = [...(track?.activeCues || [])];
  const pieces = cues
    .map((c) => c.getCueAsHTML?.().textContent || c.text || "")
    .filter(Boolean);
  let line = pieces.join(" ").trim();
  let at = cues.length ? Math.min(...cues.map((c) => c.startTime)) : seconds;
  // Neighbouring cues of a native text track. Visible captions have none; the overlay keeps its own buffer.
  const all = [...(track?.cues || [])];
  const textOf = (c) =>
    (c?.getCueAsHTML?.().textContent || c?.text || "").trim().slice(0, 500);
  const before = cues.length ? textOf(all[all.indexOf(cues[0]) - 1]) : "";
  const after = cues.length ? textOf(all[all.indexOf(cues.at(-1)) + 1]) : "";
  if (!line) {
    const selectors = [
      // YouTube, Netflix, Disney+ and Prime Video, inside the containers layout.mjs hides in replace mode.
      ".ytp-caption-segment",
      ".player-timedtext-text-container",
      ".dss-subtitle-renderer-cue",
      ".atvwebplayersdk-captions-text",
      ".vjs-text-track-display .vjs-text-track-cue",
      ".shaka-text-container .shaka-text-wrapper",
      ".dss-subtitle-container",
    ];
    for (const selector of selectors) {
      line = [...document.querySelectorAll(selector)]
        .filter((el) => el.getClientRects().length)
        .map((el) => el.innerText?.trim())
        .filter(Boolean)
        .join(" ");
      if (line) break;
    }
    at = seconds;
  }
  return {
    index,
    area,
    playing: !video.paused,
    seconds,
    line,
    at,
    before: line ? before : "",
    after: line ? after : "",
    selection,
    sourceId: video.currentSrc,
    frameUrl: location.href,
  };
}

export function replayVideo(index, seconds, sourceId, frameUrl) {
  const video = document.querySelectorAll("video")[index];
  if (!video || video.currentSrc !== sourceId || location.href !== frameUrl)
    throw Error("Capture the new video before replaying.");
  video.currentTime = seconds;
  return video.play().then(() => true);
}
