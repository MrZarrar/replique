import { palace, showShortcuts, openShortcuts } from "./api.mjs";
import { normalizeSettings } from "./layout.mjs";
const el = (id) => document.getElementById(id);
const settings = await chrome.storage.local.get([
  "secret",
  "asb",
  "track",
  "hints",
  "mode",
  "fontSize",
  "opacity",
  "theme",
  "maxWidth",
]);
for (const id of ["secret", "asb", "track"])
  el(id).value = settings[id] ?? el(id).value;
el("hints").checked = !!settings.hints;
const style = ["mode", "theme", "fontSize", "opacity", "maxWidth"];
const look = normalizeSettings(settings);
for (const id of style) el(id).value = look[id];
const chosen = () =>
  normalizeSettings(Object.fromEntries(style.map((id) => [id, el(id).value])));
// Style choices are saved as they change so open videos update at once.
for (const id of style)
  el(id).addEventListener("input", () =>
    chrome.storage.local.set(chosen()),
  );
el("resetPosition").onclick = async () => {
  await chrome.storage.local.remove("positions");
  el("status").textContent = "Positions reset.";
};
el("changeKeys").onclick = openShortcuts;
showShortcuts(el("keys"));
document.querySelector("form").onsubmit = async (event) => {
  event.preventDefault();
  await chrome.storage.local.set({
    secret: el("secret").value.trim(),
    asb: el("asb").value.trim(),
    track: Number(el("track").value),
    hints: el("hints").checked,
    ...chosen(),
  });
  try {
    await palace("health");
    el("status").textContent = "Saved. Réplique is reachable.";
  } catch (error) {
    el("status").textContent = "Settings saved. " + error.message;
  }
};
