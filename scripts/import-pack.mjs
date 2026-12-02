// Usage: node scripts/import-pack.mjs <file.json> [base url]
// Reads an array of { french, meaning, category, scenario, scenarioFr, notes, example, readAloud },
// saves each entry through the running phrasebook, then asks it to sync. Safe to run again:
// the same French and meaning is never saved twice.
import { readFileSync } from "node:fs";

const [file, base = "http://127.0.0.1:43117"] = process.argv.slice(2);
if (!file) {
  console.error("Usage: node scripts/import-pack.mjs <file.json> [base url]");
  process.exit(2);
}
const pack = JSON.parse(readFileSync(file, "utf8"));
if (!Array.isArray(pack)) throw new Error("The file must hold a JSON array.");
// A Node fetch sends no Origin header, which the local server accepts.
const { token } = await (await fetch(base + "/api/session")).json();
const post = async (path, body) => {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "HTTP " + response.status);
  return data;
};
const known = new Set(
  (await (await fetch(base + "/api/entries", { headers: { authorization: "Bearer " + token } })).json())
    .entries.map((e) => e.id),
);
const failed = [];
let saved = 0,
  present = 0;
for (const [i, item] of pack.entries()) {
  try {
    const { entry } = await post("/api/entries", {
      ...item,
      meaningFrom: "you",
      source: { title: "Starter pack" },
    });
    if (known.has(entry.id)) present++;
    else saved++;
    known.add(entry.id);
  } catch (error) {
    failed.push("#" + (i + 1) + " " + (item?.french ?? "?") + ": " + error.message);
  }
}
let synced = "sync not run";
try {
  await post("/api/sync", {});
  synced = "sync finished";
} catch (error) {
  synced = "sync failed: " + error.message;
}
console.log(`saved ${saved}, already present ${present}, failed ${failed.length}; ${synced}`);
for (const line of failed) console.log("  " + line);
