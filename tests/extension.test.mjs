import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  defaults,
  normalizeSettings,
  themeVars,
  clampBox,
  toFraction,
  fromFraction,
  panelPlacement,
  linePlacement,
  siteKey,
  withPosition,
  overlayParent,
  reparent,
  captionCss,
  captionContainers,
  popoutBounds,
} from "../extension/layout.mjs";
import {
  timedCue,
  selectedScope,
  suggestedPhrase,
  readAsb,
} from "../extension/capture.mjs";

test("asbplayer approval and timed French track capture", async () => {
  const methods = [];
  const rpc = async (method, params) => {
    methods.push(method);
    if (method === "initialize") return { state: "approved" };
    assert.deepEqual(params, { trackNumbers: [1] });
    return {
      subtitles: [
        { text: "Avant", start: 0, end: 1000, track: 1 },
        { text: "Ça marche.", start: 1000, end: 4200, track: 1 },
      ],
    };
  };
  const cue = await readAsb(rpc, 2, 1);
  assert.deepEqual(methods, ["initialize", "get-subtitles"]);
  assert.deepEqual(cue, { line: "Ça marche.", at: 1 });
  assert.equal(timedCue([{ text: "ici", start: 0, end: 1000 }], 1), null);
  assert.equal(selectedScope("marche", cue.line), "expression");
  assert.equal(selectedScope(cue.line, cue.line), "line");
  assert.throws(() => selectedScope("ailleurs", cue.line));
});
test("phrase suggestions preserve the matching subtitle text", () => {
  const match = { french: "Ça marche", meaning: "that works" };
  assert.equal(suggestedPhrase(match, "marche", "Ça marche."), "Ça marche");
  assert.equal(suggestedPhrase(match, "Ça marche", "Ça marche."), "");
  assert.equal(suggestedPhrase(match, "marche", "Tout marche bien."), "");
});

const manifest = JSON.parse(
  readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"),
);

test("the manifest wires the three shortcuts, the content script and the shared modules", () => {
  assert.deepEqual(Object.keys(manifest.commands), [
    "toggle-study",
    "replay-line",
    "save-line",
  ]);
  assert.equal(manifest.commands["toggle-study"].suggested_key.default, "Alt+S");
  assert.equal(manifest.commands["replay-line"].suggested_key.default, "Alt+R");
  assert.equal(
    manifest.commands["save-line"].suggested_key.default,
    "Alt+Shift+S",
  );
  for (const command of Object.values(manifest.commands))
    assert.ok(command.description);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"]);
  const [script] = manifest.content_scripts;
  assert.deepEqual(script.js, ["overlay.js"]);
  for (const host of ["netflix", "primevideo", "youtube", "disneyplus"]) {
    assert.ok(
      script.matches.some((m) => m.includes(host)),
      host,
    );
    assert.ok(
      manifest.host_permissions.some((m) => m.includes(host)),
      host,
    );
  }
  const shared = manifest.web_accessible_resources[0].resources;
  for (const file of ["capture.mjs", "layout.mjs", "studyview.mjs"])
    assert.ok(shared.includes(file));
  assert.equal(manifest.host_permissions.includes("<all_urls>"), false);
});

test("site captions are hidden only in replace mode and only with opacity", () => {
  assert.equal(captionCss("demand"), "");
  assert.equal(captionCss(undefined), "");
  const css = captionCss("replace");
  for (const selector of [
    ".ytp-caption-window-container",
    ".player-timedtext",
    ".dss-subtitle-renderer-cue-window",
    ".dss-hls-subtitle-overlay",
    ".atvwebplayersdk-captions-overlay",
    "video::cue",
  ])
    assert.ok(css.includes(selector), selector);
  assert.ok(css.includes("opacity:0"));
  assert.equal(/display\s*:\s*none|visibility\s*:\s*hidden/.test(css), false);
  // The visible-caption reader looks inside these containers, so each platform's reader selector must stay listed.
  const reader = readFileSync(
    new URL("../extension/capture.mjs", import.meta.url),
    "utf8",
  );
  for (const selector of [
    ".ytp-caption-segment",
    ".player-timedtext-text-container",
    ".dss-subtitle-renderer-cue",
    ".atvwebplayersdk-captions-text",
  ])
    assert.ok(reader.includes('"' + selector + '"'), selector);
  assert.equal(captionContainers.length, 5);
});

test("settings are normalized and themes give readable colours", () => {
  assert.deepEqual(normalizeSettings(), defaults);
  assert.equal(defaults.mode, "demand");
  const odd = normalizeSettings({
    mode: "x",
    theme: "neon",
    fontSize: "500",
    opacity: -1,
    maxWidth: "abc",
  });
  assert.deepEqual(odd, { ...defaults, fontSize: 44, opacity: 0.2 });
  assert.equal(
    normalizeSettings({ mode: "replace", theme: "light" }).mode,
    "replace",
  );
  assert.equal(
    themeVars({ theme: "dark", opacity: 0.5 }, "line").background,
    "rgba(21,36,32,0.5)",
  );
  const clear = { theme: "clear", opacity: 1 };
  assert.equal(themeVars(clear, "line").background, "transparent");
  assert.notEqual(themeVars(clear, "line").shadow, "none");
  assert.notEqual(themeVars(clear, "panel").background, "transparent");
});

test("boxes are clamped inside the player and positions persist as fractions", () => {
  const bounds = { width: 1000, height: 500 };
  const size = { width: 300, height: 100 };
  assert.deepEqual(clampBox({ left: -50, top: 900, ...size }, bounds), {
    left: 0,
    top: 400,
    ...size,
  });
  assert.equal(clampBox({ left: 900, top: 0, ...size }, bounds).left, 700);
  assert.equal(
    clampBox({ left: 40, top: 40, width: 2000, height: 900 }, bounds).left,
    0,
  );
  const fraction = toFraction({ left: 500, top: 250, ...size }, bounds);
  assert.deepEqual(fraction, { x: 0.5, y: 0.5 });
  assert.deepEqual(fromFraction(fraction, size, bounds), {
    left: 500,
    top: 250,
    ...size,
  });
  // A smaller player (windowed after fullscreen) pulls the saved box back inside.
  assert.deepEqual(
    fromFraction({ x: 0.9, y: 0.9 }, size, { width: 400, height: 200 }),
    { left: 100, top: 100, ...size },
  );
  const positions = withPosition(
    { "youtube.com": { line: { x: 0.1, y: 0.8 } } },
    "youtube.com",
    "panel",
    { x: 0.7, y: 0.05 },
  );
  assert.deepEqual(positions["youtube.com"], {
    line: { x: 0.1, y: 0.8 },
    panel: { x: 0.7, y: 0.05 },
  });
  const same = {};
  assert.equal(withPosition(same, "youtube.com", "panel", { x: 2, y: 0 }), same);
  assert.equal(withPosition(same, "", "panel", { x: 0, y: 0 }), same);
  assert.equal(withPosition(same, "a.com", "other", { x: 0, y: 0 }), same);
  assert.equal(siteKey("https://www.netflix.com/watch/1"), "netflix.com");
  assert.equal(siteKey("not a url"), "");
});

test("the default panel sits top right above the vertical centre and the line sits low", () => {
  const bounds = { width: 1200, height: 700 };
  const panel = panelPlacement(undefined, { width: 460, height: 200 }, bounds);
  assert.equal(panel.left, 1200 - 460 - 12);
  assert.equal(panel.top, 12);
  assert.ok(
    panel.maxHeight <= bounds.height / 2,
    "compact panel stops at the centre",
  );
  const moved = panelPlacement(
    { x: 0.1, y: 0.4 },
    { width: 460, height: 200 },
    bounds,
  );
  assert.equal(moved.top, 280);
  assert.ok(moved.maxHeight > bounds.height / 2 - 100);
  const line = linePlacement(undefined, { width: 600, height: 50 }, bounds);
  assert.equal(line.left, 300);
  assert.ok(line.top > bounds.height / 2);
  assert.deepEqual(
    linePlacement({ x: 0, y: 0 }, { width: 600, height: 50 }, bounds),
    { left: 0, top: 0 },
  );
});

test("the overlay moves into the fullscreen element and back", () => {
  const make = () => {
    const el = { parentElement: null, children: [], tagName: "DIV" };
    el.append = (child) => {
      const old = child.parentElement;
      if (old) old.children.splice(old.children.indexOf(child), 1);
      child.parentElement = el;
      el.children.push(child);
    };
    return el;
  };
  const body = make();
  const player = make();
  const host = make();
  const doc = { body, fullscreenElement: null };
  assert.equal(overlayParent(doc), body);
  assert.equal(reparent(host, doc), true);
  assert.equal(host.parentElement, body);
  assert.equal(reparent(host, doc), false);
  doc.fullscreenElement = player;
  assert.equal(reparent(host, doc), true);
  assert.equal(host.parentElement, player);
  assert.deepEqual(body.children, []);
  doc.fullscreenElement = null;
  reparent(host, doc);
  assert.equal(host.parentElement, body);
  // A fullscreen video cannot hold children.
  doc.fullscreenElement = { tagName: "VIDEO" };
  assert.equal(overlayParent(doc), body);
});

test("pop-out bounds fall back to a small window and keep a saved placement", () => {
  assert.deepEqual(popoutBounds(undefined), { width: 420, height: 560 });
  assert.deepEqual(
    popoutBounds({ left: 2100.4, top: -30, width: 500, height: 640 }),
    { left: 2100, top: -30, width: 500, height: 640 },
  );
  assert.deepEqual(
    popoutBounds({ left: "x", top: 1, width: 10, height: 1900 }),
    { width: 300, height: 1400 },
  );
});
