// Content script. Loaded on the supported sites, or injected on demand by a shortcut or the popup.
// On demand it draws nothing. In "replace" mode it draws Réplique's own subtitle line and hides the site's captions.
(() => {
  if (globalThis.palaceFrench) return;
  globalThis.palaceFrench = true;

  const url = (file) => chrome.runtime.getURL(file);
  const hasVideo = () =>
    [...document.querySelectorAll("video")].some((v) => {
      const r = v.getBoundingClientRect();
      return r.width * r.height > 0;
    });
  let capture, layout, view;
  let settings, positions, hints;
  let host, root, study, panel, lineBox, toastBox, wordsLine;
  let bank = [],
    current = null,
    panelOpen = false,
    poppedOut = false,
    wasPlaying = false,
    session = null,
    dragging = "",
    timer,
    toastTimer,
    shownLine = "",
    sentLine = "";
  // Distinct caption lines seen while the page plays: the "previous line" for visible captions.
  let seen = [];

  const call = async (type, body) => {
    const response = await chrome.runtime.sendMessage({ type, body });
    if (response?.error) throw Error(response.error);
    return response?.data;
  };
  const page = () => ({
    title: document.title.slice(0, 500),
    url: ["https:", "http:"].includes(location.protocol) ? location.href : "",
  });

  async function loadPrefs() {
    const data = await call("prefs");
    settings = layout.normalizeSettings(data.settings);
    positions = data.positions || {};
    hints = !!data.hints;
    applyStyle();
    study?.setHints(hints);
  }

  // Site captions stay readable to capture.mjs because they are only made transparent.
  function applyStyle() {
    let rule = document.getElementById("replique-captions");
    const css = layout.captionCss(settings.mode);
    if (!css) return rule?.remove();
    if (!rule) {
      rule = document.createElement("style");
      rule.id = "replique-captions";
      (document.head || document.documentElement).append(rule);
    }
    rule.textContent = css;
  }

  function build() {
    host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;z-index:2147483647;display:block;pointer-events:none;";
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${view.studyCss}
      :host{--bg-line:transparent}
      #panel{position:absolute;display:flex;flex-direction:column;pointer-events:auto;background:var(--bg);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.45),0 0 0 1px var(--edge);backdrop-filter:blur(10px);overflow:hidden}
      #grip{display:flex;align-items:center;gap:6px;padding:8px 10px 6px 14px;cursor:grab;touch-action:none;user-select:none;font-weight:600;font-size:13px}
      #grip b{flex:1;letter-spacing:.02em}
      #grip button{padding:1px 8px;font-size:12px}
      #body{overflow:auto;padding:0 14px 12px;min-height:0}
      #line{position:absolute;display:flex;align-items:center;gap:8px;pointer-events:auto;width:max-content;text-align:center;background:var(--bg-line);color:var(--fg);text-shadow:var(--shadow);padding:4px 12px 4px 6px;border-radius:10px;font:var(--fs)/1.4 Georgia,serif}
      #line .handle{align-self:stretch;width:12px;cursor:grab;touch-action:none;opacity:.55;background:radial-gradient(currentColor 1.2px,transparent 1.6px) 0 0/6px 6px}
      #toast{position:absolute;left:50%;top:14px;transform:translateX(-50%);background:rgba(21,36,32,.95);color:#fffdf4;font:14px/1.3 system-ui,sans-serif;padding:7px 14px;border-radius:999px;box-shadow:0 4px 16px rgba(0,0,0,.4);max-width:90%;text-align:center}
    </style>
    <div id="line" hidden><span class="handle" id="lineGrip" aria-label="Move subtitles"></span><span class="words" id="lineWords" lang="fr"></span></div>
    <main id="panel" class="card" aria-label="Réplique study subtitles" hidden>
      <div id="grip"><b>Réplique</b><button id="popout">Pop out</button><button id="close" aria-label="Close study subtitles">×</button></div>
      <div id="body">${view.studyMarkup}</div>
    </main>
    <div id="toast" role="status" hidden></div>`;
    panel = root.getElementById("panel");
    lineBox = root.getElementById("line");
    toastBox = root.getElementById("toast");
    wordsLine = root.getElementById("lineWords");
    for (const type of ["keydown", "keyup", "keypress"])
      host.addEventListener(type, (e) => e.key !== "Escape" && e.stopPropagation());
    study = view.createStudy(root, {
      call,
      title: () => document.title,
      control(action, cue) {
        const video = session?.video || current?.video;
        if (!video) return;
        if (action === "pause") video.pause();
        if (action === "replay") {
          video.currentTime = cue.at;
          return video.play();
        }
      },
      back: () => closePanel(true),
    });
    study.setHints(hints);
    const trusted = (id, handler) =>
      root.getElementById(id).addEventListener("click", (e) => e.isTrusted && handler());
    trusted("close", () => closePanel(true));
    trusted("popout", () => popOut().catch((e) => toast(e.message)));
    // Clicking a word of the always-on line opens the panel on that word.
    wordsLine.addEventListener("mouseup", (e) => {
      if (!e.isTrusted) return;
      const text = view.pickedText(e, root);
      if (text) openPanel(text).catch((error) => toast(error.message));
    });
    drag(root.getElementById("grip"), panel, "panel");
    drag(root.getElementById("lineGrip"), lineBox, "line");
  }

  const placed = { panel: null, line: null };
  function bounds() {
    const box = (session?.video || current?.video)?.getBoundingClientRect();
    return box && { width: box.width, height: box.height, left: box.left, top: box.top };
  }
  function drag(handle, target, kind) {
    handle.addEventListener("pointerdown", (e) => {
      if (!e.isTrusted || e.target.closest("button") || (e.pointerType === "mouse" && e.button !== 0)) return;
      const start = { x: e.clientX, y: e.clientY, ...placed[kind] };
      handle.setPointerCapture(e.pointerId);
      dragging = kind;
      const move = (ev) => {
        const b = bounds();
        if (!b) return;
        const box = layout.clampBox(
          {
            left: start.left + ev.clientX - start.x,
            top: start.top + ev.clientY - start.y,
            width: target.offsetWidth,
            height: target.offsetHeight,
          },
          b,
        );
        placed[kind] = { left: box.left, top: box.top };
        target.style.left = box.left + "px";
        target.style.top = box.top + "px";
        positions = { ...positions, [kind]: layout.toFraction(box, b) };
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        dragging = "";
        if (positions[kind]) call("position", { kind, fraction: positions[kind] }).catch(() => {});
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }

  function place() {
    const b = bounds();
    if (!b) return;
    Object.assign(host.style, {
      left: b.left + "px",
      top: b.top + "px",
      width: b.width + "px",
      height: b.height + "px",
    });
    const size = (el) => ({ width: el.offsetWidth, height: el.offsetHeight });
    const width = Math.max(160, Math.min(settings.maxWidth, b.width - 16)) + "px";
    for (const [kind, el, vars] of [
      ["panel", panel, layout.themeVars(settings, "panel")],
      ["line", lineBox, layout.themeVars(settings, "line")],
    ]) {
      if (el.hidden) continue;
      const set = (name, value) => el.style.setProperty(name, value);
      set("--fg", vars.color);
      set("--ctl", vars.ctl);
      set("--edge", vars.edge);
      set("--shadow", vars.shadow);
      set("--bg-solid", vars.solid);
      set("--fs", settings.fontSize + "px");
      set(kind === "panel" ? "--bg" : "--bg-line", vars.background);
      if (kind === "panel") el.style.width = width;
      else el.style.maxWidth = width;
      if (dragging === kind) continue;
      const placement =
        kind === "panel"
          ? layout.panelPlacement(positions[kind], size(el), b)
          : layout.linePlacement(positions[kind], size(el), b);
      if (placement.maxHeight) el.style.maxHeight = placement.maxHeight + "px";
      const fitted = kind === "panel" ? layout.panelPlacement(positions[kind], size(el), b) : placement;
      placed[kind] = { left: fitted.left, top: fitted.top };
      el.style.left = fitted.left + "px";
      el.style.top = fitted.top + "px";
    }
    toastBox.style.setProperty("--fs", "14px");
  }

  // Newest-last list of lines. The first sighting fixes a line's start time, which replay uses.
  function remember(cue) {
    if (seen.at(-1)?.line !== cue.line) seen = [...seen, { ...cue }].slice(-6);
  }

  function grab() {
    const snap = capture.inspectVideo("fr");
    if (!snap) return null;
    const video = document.querySelectorAll("video")[snap.index];
    const timed = capture.timedCue(bank, snap.seconds);
    let cue = timed
      ? { ...timed, ...capture.cueContext(bank, snap.seconds) }
      : snap.line
        ? { line: snap.line, at: snap.at, before: snap.before, after: snap.after }
        : null;
    // A visible caption has no start time. Use the moment it first appeared.
    const first = !timed && cue && seen.findLast((s) => s.line === cue.line);
    if (first) cue.at = first.at;
    if (cue && !cue.before && seen.length > 1 && seen.at(-1)?.line === cue.line) cue.before = seen.at(-2).line;
    return { snap, video, cue };
  }

  function tick() {
    if (!chrome.runtime?.id) return dispose();
    if (document.hidden) return;
    current = grab();
    if (current?.cue) {
      remember(current.cue);
      if (poppedOut && sentLine !== current.cue.line) {
        sentLine = current.cue.line;
        chrome.runtime.sendMessage({ type: "line", cue: current.cue, page: page() }).catch(() => {});
      }
    }
    if (
      panelOpen &&
      current &&
      session.source !== current.snap.sourceId + "|" + current.snap.frameUrl
    )
      closePanel(false);
    if (panelOpen && current?.cue) study.setCue(current.cue);
    render();
  }

  function render() {
    if (!host) return;
    const cue = current?.cue;
    const showLine = settings.mode === "replace" && !panelOpen && !poppedOut && !!cue;
    lineBox.hidden = !showLine;
    if (showLine && shownLine !== cue.line) {
      shownLine = cue.line;
      view.renderWords(wordsLine, cue.line);
    }
    panel.hidden = !panelOpen;
    const visible = showLine || panelOpen || !toastBox.hidden;
    if (!visible || !bounds()) return host.remove();
    layout.reparent(host, document);
    place();
  }

  async function openPanel(word) {
    const g = grab();
    if (!g) throw Error("Open a video first.");
    current = g;
    const cue = g.cue || seen.at(-1) || null;
    if (!panelOpen) {
      wasPlaying = !poppedOut && !g.video.paused;
      session = { video: g.video, source: g.snap.sourceId + "|" + g.snap.frameUrl };
    }
    g.video.pause();
    panelOpen = true;
    study.seed(seen);
    study.open(cue);
    render();
    refreshBank();
    if (word && cue) await study.study(word);
  }

  function closePanel(resume) {
    panelOpen = false;
    study?.reset();
    finishSession(resume);
    render();
  }
  function finishSession(resume) {
    const video = session?.video;
    if (resume && wasPlaying && video?.paused) video.play().catch(() => {});
    wasPlaying = false;
    session = null;
  }

  async function popOut() {
    await call("popout");
    poppedOut = true;
    sentLine = "";
    panelOpen = false;
    study.reset();
    render();
  }

  function refreshBank() {
    call("tracks").then(
      (data) => {
        bank = data.subtitles;
        study.setHints(!!data.hints);
      },
      (error) => study.setNotice(error.message),
    );
  }

  function toast(text) {
    if (!toastBox) return;
    toastBox.textContent = String(text).slice(0, 140);
    toastBox.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastBox.hidden = true;
      render();
    }, 2000);
    render();
  }

  async function saveLine() {
    try {
      const cue = grab()?.cue;
      if (!cue) throw Error("No subtitle on screen.");
      const found = await call("explain", { text: cue.line, line: cue.line });
      const meaning = (found.meaning || "").trim();
      if (!meaning) throw Error("No meaning found. Open the study panel to add one.");
      await call("save", {
        french: cue.line,
        meaning,
        context: found.context || "",
        variants: found.variants || [],
        prompt: found.prompt || "",
        meaningFrom: found.meaningFrom,
        scope: "line",
        source: { line: cue.line, at: cue.at },
      });
      toast("Saved");
    } catch (error) {
      toast(error.message);
    }
  }

  function replayLine() {
    const g = grab();
    const cue = g?.cue || seen.at(-1);
    const video = g?.video;
    if (!video || !cue) return toast("No subtitle to replay.");
    video.currentTime = cue.at;
    video.play().catch(() => {});
  }

  async function runCommand(name) {
    await ready;
    try {
      if (name === "toggle-study") {
        if (poppedOut) return call("popout-close");
        return panelOpen ? closePanel(true) : await openPanel();
      }
      if (name === "replay-line") return replayLine();
      if (name === "save-line") return await saveLine();
    } catch (error) {
      toast(error.message);
    }
  }

  async function control(message) {
    await ready;
    if (message.action === "line") {
      const cue = (current?.cue || seen.at(-1)) ?? null;
      return { cue, page: page() };
    }
    const video = current?.video;
    if (!video) return { ok: false };
    if (message.action === "pause") video.pause();
    if (message.action === "play") await video.play().catch(() => {});
    if (message.action === "replay" && Number.isFinite(message.at)) {
      video.currentTime = message.at;
      await video.play().catch(() => {});
    }
    return { ok: true };
  }

  // Registered before the modules load so a shortcut pressed right after injection is not lost.
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === "prefs-changed") {
      ready.then(loadPrefs).then(render, () => {});
      return;
    }
    if (message.type === "popout-closed") {
      ready.then(() => {
        poppedOut = false;
        finishSession(true);
        render();
      });
      return;
    }
    // Only frames that hold a video answer, so the sender can tell when there is nothing to act on.
    if (!hasVideo()) return;
    if (message.type === "command") {
      runCommand(message.name);
      respond({ ok: true });
      return;
    }
    if (message.type === "control") {
      control(message).then(respond);
      return true;
    }
  });

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !panelOpen) return;
      e.preventDefault();
      e.stopPropagation();
      closePanel(true);
    },
    true,
  );
  document.addEventListener("fullscreenchange", () => render());

  function dispose() {
    clearInterval(timer);
    host?.remove();
    document.getElementById("replique-captions")?.remove();
  }

  const ready = (async () => {
    [capture, layout, view] = await Promise.all([
      import(url("capture.mjs")),
      import(url("layout.mjs")),
      import(url("studyview.mjs")),
    ]);
    await loadPrefs().catch(() => {
      settings = layout.normalizeSettings();
      positions = {};
    });
    build();
    timer = setInterval(() => {
      try {
        tick();
      } catch (error) {
        if (!chrome.runtime?.id) dispose();
      }
    }, 300);
  })();
})();
