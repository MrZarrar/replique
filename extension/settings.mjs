import { palace } from "./api.mjs";
const el = (id) => document.getElementById(id);
const settings = await chrome.storage.local.get([
  "secret",
  "asb",
  "track",
  "hints",
]);
for (const id of ["secret", "asb", "track"])
  el(id).value = settings[id] ?? el(id).value;
el("hints").checked = !!settings.hints;
document.querySelector("form").onsubmit = async (event) => {
  event.preventDefault();
  await chrome.storage.local.set({
    secret: el("secret").value.trim(),
    asb: el("asb").value.trim(),
    track: Number(el("track").value),
    hints: el("hints").checked,
  });
  try {
    await palace("health");
    el("status").textContent = "Saved. Réplique is reachable.";
  } catch (error) {
    el("status").textContent = "Settings saved. " + error.message;
  }
};
