(async () => {
  if (globalThis.palaceFrenchClose) {
    globalThis.palaceFrenchClose();
    return;
  }
  const { inspectVideo, timedCue, cueContext, suggestedPhrase, selectedScope } =
    await import(chrome.runtime.getURL("capture.mjs"));
  const initial = inspectVideo("fr");
  if (!initial) return;
  const host = document.createElement("div");
  host.style.cssText =
    "all:initial;position:fixed;z-index:2147483647;display:block;pointer-events:none;";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    *{box-sizing:border-box} main{background:#152420f2;color:#fffdf4;font:15px/1.4 system-ui,sans-serif;padding:8px 12px;border-radius:9px;pointer-events:auto;max-height:65vh;overflow:auto}
    button{font:inherit;color:inherit;background:#29453b;border:1px solid #769889;border-radius:4px;cursor:pointer;padding:3px 8px}
    #words{font:clamp(18px,2vw,29px)/1.5 Georgia,serif;user-select:text;cursor:text} #words span{cursor:pointer} #words span:hover{text-decoration:underline}
    section{margin:6px 0} #back{float:right} label{display:block;margin:5px 0} input,textarea{width:100%;font:inherit} [hidden]{display:none!important}
  </style><main aria-label="Réplique study subtitles"><button id="back" aria-label="Close study subtitles">×</button>
    <div id="words" lang="fr"></div><section><button id="full">Study full line</button> <button id="replay">Replay</button></section>
    <section id="detail" hidden><strong id="term" lang="fr"></strong> <button id="suggestion" hidden></button><label>Meaning<input id="meaning"></label>
    <label>Usage<textarea id="usage" rows="2"></textarea></label><div id="variants"></div>
    <details id="hint"><summary>Recall hint</summary><span id="prompt"></span></details>
    <div id="previous" hidden><label>Previous encounter<select id="encounter"></select></label><button id="example">Add example</button></div><button id="context">Explain in context</button> <button id="save">Send to Palace</button> <button id="resume">Back to video</button></section>
    <small id="status" role="status"></small></main>`;
  const el = (id) => root.getElementById(id);
  let bank = [],
    captured,
    detail,
    locked = false,
    request = 0,
    last = "",
    closed = false;
  // Distinct caption lines seen while study mode is on: the "before" line for visible captions.
  const seen = [];
  let trackNotice = "";
  const status = (text) => {
    el("status").textContent = text;
  };
  const call = async (type, body) => {
    const response = await chrome.runtime.sendMessage({ type, body });
    if (response.error) throw Error(response.error);
    return response.data;
  };
  function render() {
    const snap = inspectVideo("fr");
    if (
      !snap ||
      snap.frameUrl !== initial.frameUrl ||
      (initial.sourceId && initial.sourceId !== snap.sourceId)
    ) {
      close();
      return;
    }
    const video = document.querySelectorAll("video")[snap.index];
    const box = video.getBoundingClientRect();
    const parent = document.fullscreenElement || document.body;
    if (host.parentElement !== parent) parent.append(host);
    const left = Math.max(5, box.left + 8);
    host.style.left = left + "px";
    host.style.width =
      Math.max(100, Math.min(560, innerWidth - left - 6, box.width - 16)) +
      "px";
    host.style.bottom =
      Math.max(8, innerHeight - box.bottom + Math.min(50, box.height / 8)) +
      "px";
    if (locked) return;
    const timed = timedCue(bank, snap.seconds);
    const cue = timed
      ? { ...timed, ...cueContext(bank, snap.seconds) }
      : snap.line && {
          line: snap.line,
          at: snap.at,
          before: snap.before,
          after: snap.after,
        };
    captured = cue && { ...cue, video };
    const line = captured?.line || "";
    if (line && seen.at(-1) !== line) {
      seen.push(line);
      if (seen.length > 5) seen.shift();
    }
    el("full").disabled = el("replay").disabled = !line;
    if (last === line) return;
    last = line;
    el("words").replaceChildren();
    for (const part of line.split(/(\s+)/u)) {
      if (!part.trim()) {
        el("words").append(part);
        continue;
      }
      const word = document.createElement("span");
      word.textContent = part;
      el("words").append(word);
    }
    status(
      line
        ? "Click a word or drag across an expression."
        : trackNotice || "Waiting for a French subtitle.",
    );
  }
  async function study(text, route = "explain") {
    if (!captured) return;
    selectedScope(text, captured.line);
    const revision = ++request;
    captured.video.pause();
    locked = true;
    detail = null;
    el("suggestion").hidden = true;
    el("detail").hidden = false;
    el("term").textContent = text;
    el("meaning").value =
      el("usage").value =
      el("prompt").textContent =
      el("variants").textContent =
        "";
    el("previous").hidden = true;
    el("save").disabled = true;
    status("Looking up this expression…");
    const scene = {
      before: (captured.before || seen.at(-2) || "").slice(0, 500),
      after: (captured.after || "").slice(0, 500),
      title: document.title.slice(0, 500),
    };
    const data = await call(route, {
      text,
      line: captured.line,
      ...(route === "explain-context" && scene),
    });
    if (revision !== request || closed) return;
    detail = { ...data, french: text };
    const phrase = suggestedPhrase(data.matchedExpression, text, captured.line);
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
    el("meaning").value = data.meaning || "";
    el("usage").value = data.context || "";
    el("prompt").textContent = data.prompt || "";
    el("hint").hidden = !data.prompt;
    el("variants").textContent = data.variants?.length
      ? "Variants: " + data.variants.join(", ")
      : "";
    el("save").disabled = false;
    status(
      data.meaning
        ? "Review and save this expression."
        : "Add a meaning before saving.",
    );
  }
  function trusted(id, event, handler) {
    el(id).addEventListener(event, (e) => {
      if (!e.isTrusted) return;
      Promise.resolve()
        .then(() => handler(e))
        .catch((error) => status(error.message));
    });
  }
  trusted("words", "mouseup", (e) => {
    const selection = root.getSelection?.() || window.getSelection();
    const selected = selection?.toString().trim();
    const word = e.target
      .closest("span")
      ?.textContent.replace(/^[\p{P}]+|[\p{P}]+$/gu, "");
    if (selected || word) return study(selected || word);
  });
  trusted("suggestion", "click", () => {
    const phrase = suggestedPhrase(
      detail?.matchedExpression,
      detail?.french,
      captured.line,
    );
    if (phrase) return study(phrase);
  });
  trusted("full", "click", () => study(captured.line));
  trusted("context", "click", () => {
    if (detail) return study(detail.french, "explain-context");
  });
  trusted("replay", "click", () => {
    captured.video.currentTime = captured.at;
    return captured.video.play();
  });
  trusted("save", "click", async () => {
    if (!detail || !el("meaning").value.trim())
      throw Error("Add a meaning before saving.");
    el("save").disabled = true;
    try {
      await call("save", {
        french: detail.french,
        meaning: el("meaning").value.trim(),
        context: el("usage").value.trim(),
        variants: detail.variants || [],
        prompt: detail.prompt || "",
        meaningFrom:
          el("meaning").value.trim() === detail.meaning
            ? detail.meaningFrom
            : "you",
        scope: selectedScope(detail.french, captured.line),
        source: { line: captured.line, at: captured.at },
      });
      status("Saved to Palace.");
    } catch (error) {
      el("save").disabled = false;
      throw error;
    }
  });
  trusted("example", "click", async () => {
    if (!detail) return;
    await call("save", {
      existingId: el("encounter").value,
      source: { line: captured.line, at: captured.at },
    });
    status("Example added to the existing entry.");
  });
  trusted("resume", "click", () => {
    request++;
    locked = false;
    detail = null;
    last = "";
    el("detail").hidden = true;
    return captured.video.play();
  });
  const timer = setInterval(render, 200);
  function close() {
    closed = true;
    clearInterval(timer);
    host.remove();
    delete globalThis.palaceFrenchClose;
  }
  globalThis.palaceFrenchClose = close;
  trusted("back", "click", close);
  status("Waiting for a French subtitle.");
  render();
  try {
    const data = await call("tracks");
    bank = data.subtitles;
    el("hint").open = !!data.hints;
  } catch (error) {
    trackNotice = error.message;
    status(trackNotice);
  }
})();
