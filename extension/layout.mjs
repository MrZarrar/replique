// Pure helpers for the on-page panel and subtitle line. No DOM or chrome.* access, so tests can run them.

export const defaults = {
  mode: "demand", // "demand": nothing on screen until a shortcut. "replace": Réplique draws the subtitles.
  fontSize: 22,
  opacity: 0.92,
  theme: "dark",
  maxWidth: 460,
};

const limits = {
  fontSize: [14, 44],
  opacity: [0.2, 1],
  maxWidth: [240, 900],
};
export const themes = {
  dark: { color: "#fffdf4", rgb: "21,36,32", ctl: "rgba(255,255,255,.1)", edge: "rgba(255,255,255,.28)" },
  light: { color: "#1d2623", rgb: "250,247,239", ctl: "#ffffff", edge: "rgba(0,0,0,.28)" },
  clear: { color: "#ffffff", rgb: null, ctl: "rgba(255,255,255,.14)", edge: "rgba(255,255,255,.35)", shadow: true },
};

export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

export function normalizeSettings(raw = {}) {
  const out = { ...defaults };
  if (raw.mode === "replace" || raw.mode === "demand") out.mode = raw.mode;
  if (raw.theme in themes) out.theme = raw.theme;
  for (const [key, [low, high]] of Object.entries(limits)) {
    const n = Number(raw[key]);
    if (raw[key] != null && raw[key] !== "" && Number.isFinite(n)) out[key] = clamp(n, low, high);
  }
  return out;
}

// Colours for the line or the panel. A transparent theme keeps a light backing on the panel so its fields stay readable.
export function themeVars(settings, kind) {
  const theme = themes[settings.theme] ?? themes.dark;
  const rgb = theme.rgb ?? "10,18,16";
  const alpha = theme.rgb ? settings.opacity : kind === "panel" ? 0.62 : 0;
  return {
    color: theme.color,
    background: alpha > 0 ? `rgba(${rgb},${alpha})` : "transparent",
    solid: `rgb(${rgb})`,
    shadow: theme.shadow ? "0 1px 3px #000, 0 0 8px rgba(0,0,0,.85)" : "none",
    ctl: theme.ctl,
    edge: theme.edge,
  };
}

// Keeps a box fully inside bounds. A box larger than the bounds sits at the top left.
export function clampBox(box, bounds) {
  return {
    ...box,
    left: clamp(box.left, 0, Math.max(0, bounds.width - box.width)),
    top: clamp(box.top, 0, Math.max(0, bounds.height - box.height)),
  };
}

// Positions are stored as the box's top-left corner divided by the player size, so they survive resizing.
export function toFraction(box, bounds) {
  const clamped = clampBox(box, bounds);
  return {
    x: bounds.width ? clamped.left / bounds.width : 0,
    y: bounds.height ? clamped.top / bounds.height : 0,
  };
}

export function fromFraction(fraction, size, bounds) {
  return clampBox(
    { left: fraction.x * bounds.width, top: fraction.y * bounds.height, ...size },
    bounds,
  );
}

const edge = 12;
// Panel: top right of the player unless the learner has moved it. The unmoved panel stops at the vertical centre.
export function panelPlacement(saved, size, bounds) {
  const moved = validFraction(saved);
  const box = moved
    ? fromFraction(saved, size, bounds)
    : clampBox({ left: bounds.width - size.width - edge, top: edge, ...size }, bounds);
  return {
    left: box.left,
    top: box.top,
    maxHeight: Math.max(120, moved ? bounds.height - box.top - edge : bounds.height / 2 - edge),
  };
}

// Subtitle line: bottom centre of the player unless moved.
export function linePlacement(saved, size, bounds) {
  const box = validFraction(saved)
    ? fromFraction(saved, size, bounds)
    : clampBox(
        {
          left: (bounds.width - size.width) / 2,
          top: bounds.height - size.height - Math.max(edge, bounds.height * 0.1),
          ...size,
        },
        bounds,
      );
  return { left: box.left, top: box.top };
}

export function validFraction(value) {
  return (
    !!value &&
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    value.x >= 0 &&
    value.x <= 1 &&
    value.y >= 0 &&
    value.y <= 1
  );
}

export function siteKey(href) {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// Returns a new positions object with one site's panel or line position replaced.
export function withPosition(positions, site, kind, fraction) {
  if (!site || !["panel", "line"].includes(kind) || !validFraction(fraction)) return positions ?? {};
  return {
    ...positions,
    [site]: { ...positions?.[site], [kind]: { x: fraction.x, y: fraction.y } },
  };
}

// The element the overlay must live in. In fullscreen only the fullscreen element and its children are drawn.
// A fullscreen <video> cannot hold children, so the page body is the best remaining choice.
export function overlayParent(doc) {
  const full = doc.fullscreenElement;
  return full && full.tagName !== "VIDEO" ? full : doc.body;
}

export function reparent(host, doc) {
  const parent = overlayParent(doc);
  if (host.parentElement === parent) return false;
  parent.append(host);
  return true;
}

// Site captions are hidden with opacity, never display, so the visible-caption reader still finds their text and boxes.
// Keep these selectors in step with the fallback list in capture.mjs inspectVideo.
export const captionContainers = [
  ".ytp-caption-window-container",
  ".player-timedtext",
  ".dss-subtitle-renderer-cue-window",
  ".dss-hls-subtitle-overlay",
  ".atvwebplayersdk-captions-overlay",
];

export function captionCss(mode) {
  if (mode !== "replace") return "";
  return (
    captionContainers.join(",") +
    "{opacity:0!important;pointer-events:none!important}" +
    "video::cue{opacity:0!important;background:transparent!important;color:transparent!important}"
  );
}

export function popoutBounds(saved) {
  const size = { width: 420, height: 560 };
  const whole = (n) => Number.isFinite(n) && Math.abs(n) < 20000;
  const out = {
    width: whole(saved?.width) ? clamp(Math.round(saved.width), 300, 1400) : size.width,
    height: whole(saved?.height) ? clamp(Math.round(saved.height), 260, 1400) : size.height,
  };
  if (whole(saved?.left) && whole(saved?.top)) {
    out.left = Math.round(saved.left);
    out.top = Math.round(saved.top);
  }
  return out;
}
