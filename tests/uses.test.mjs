import { test } from "node:test";
import assert from "node:assert/strict";
import { openCollection } from "../src/store.mjs";
import { createService } from "../src/server.mjs";
import { settingsEntryId, statusEntryId } from "../src/integrations.mjs";

// Google and the model are injected: no network and no real command line tools.
function stubs(answer = () => []) {
  const asked = [];
  return {
    asked,
    tutor: async (task, input) => {
      asked.push({ task, input });
      return answer(task, input);
    },
    translate: async (text) => {
      if (text === "boom") throw new Error("down");
      if (text.startsWith("echo")) return { meaning: text, alternatives: [] };
      return { meaning: "EN:" + text, alternatives: [] };
    },
  };
}
async function start(options) {
  const service = createService({ dbPath: ":memory:", ...options });
  await service.listen(0);
  const { token, pairingToken } = await (
    await fetch(service.url + "/api/session")
  ).json();
  const send = (path, body, bearer = token) =>
    fetch(service.url + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + bearer,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const call = async (path, body) => (await send(path, body)).json();
  return { service, call, send, pairingToken };
}
function fakePalace() {
  const entries = new Map();
  const api = async (method, path, body) => {
    if (method === "GET" && path.startsWith("/palace/entries/"))
      return entries.get(path.split("/").pop()) ?? null;
    if (method === "GET") return { entries: [...entries.values()] };
    const entry = { id: body.entryId, ...body.contents, contentHash: "h" + entries.size };
    entries.set(body.entryId, entry);
    return { contentHash: entry.contentHash };
  };
  return Object.assign(api, { entries });
}
// `seen` is how many model calls had happened when each note was added.
function fakeAnki(seen = () => 0) {
  const added = [];
  const rpc = async (action, params) => {
    if (action === "modelNames") return ["Palace French v1"];
    if (action === "findNotes") return [];
    if (action === "addNote") {
      added.push({ ...params.note.fields, seen: seen() });
      return added.length;
    }
    return null;
  };
  return Object.assign(rpc, { added });
}
const modelItem = (french, meaning) => ({
  french,
  meaning,
  context: "",
  prompt: "",
  variants: [],
});

test("subtitle lookups answer from Google and ask the model only when Google echoes", async (t) => {
  const s = stubs((task, input) => [modelItem(input.selected, "Scene meaning")]);
  const { service, call } = await start(s);
  t.after(() => service.close());
  let r = await call("/api/explain", { text: "mes clés", line: "Où sont mes clés ?" });
  assert.equal(r.meaning, "EN:mes clés");
  assert.equal(r.meaningFrom, "google");
  r = await call("/api/explain", { text: "Ça marche", line: "Ça marche" });
  assert.equal(r.meaningFrom, "catalogue");
  assert.equal(s.asked.length, 0);
  r = await call("/api/explain", { text: "echo truc", line: "mon echo truc bizarre" });
  assert.equal(s.asked.length, 1);
  assert.equal(r.meaning, "Scene meaning");
  assert.equal(r.meaningFrom, "model");
  assert.equal(r.lineMeaning, "EN:mon echo truc bizarre");
  r = await call("/api/explain", { text: "boom", line: "boom" });
  assert.equal(s.asked.length, 2);
  assert.equal(r.meaningFrom, "model");
});

test("with context switched off an echo stays unanswered and the context route is refused", async (t) => {
  const s = stubs();
  const { service, call, send } = await start({
    ...s,
    env: { PALACE_MODEL_USES: "notes,check,cards" },
  });
  t.after(() => service.close());
  const r = await call("/api/explain", { text: "echo truc", line: "echo truc" });
  assert.equal(s.asked.length, 0);
  assert.equal(r.meaning, "");
  assert.equal(r.meaningFrom, "");
  assert.equal((await send("/api/explain/context", { text: "x", line: "x" })).status, 403);
});

test("Explain in context sends the scene to the model and is open to the pairing key", async (t) => {
  const s = stubs(() => [modelItem("ignored", "In this scene")]);
  const { service, send, pairingToken } = await start(s);
  t.after(() => service.close());
  const r = await send(
    "/api/explain/context",
    {
      text: "ça marche",
      line: "Oui, ça marche.",
      before: "x".repeat(900),
      after: "",
      title: "A video",
    },
    pairingToken,
  );
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.meaning, "In this scene");
  assert.equal(data.meaningFrom, "model");
  assert.equal(data.french, "ça marche");
  const [{ task, input }] = s.asked;
  assert.match(task, /Explain the selected French as used in this scene\. Preserve the selected wording/);
  assert.deepEqual(Object.keys(input), ["selected", "subtitle", "before", "after", "title"]);
  assert.equal(input.before.length, 500);
  assert.equal(input.title, "A video");
  assert.equal((await send("/api/explain/context", { text: "", line: "" })).status, 400);
});

test("the context route needs a model", async (t) => {
  const { service, send } = await start({ translate: stubs().translate });
  t.after(() => service.close());
  assert.equal((await send("/api/explain/context", { text: "x", line: "x" })).status, 403);
});

test("rough notes go to Google first and the model sees only unresolved lines, once", async (t) => {
  const s = stubs(() => [
    modelItem("echo une tournure singulière", "an unusual turn"),
    modelItem("J'ai besoin d'une pause", "I need a break"),
  ]);
  const { service, call } = await start(s);
  t.after(() => service.close());
  const text = [
    "Je suis ravi = I am delighted",
    "Ça marche",
    "I need a break",
    "bonjour à tous",
    "echo une tournure singulière",
    "boom",
  ].join("\n");
  const result = await call("/api/capture", { text });
  assert.equal(s.asked.length, 1);
  assert.equal(
    s.asked[0].input.notes,
    "echo une tournure singulière\nboom\nI need a break",
  );
  const by = Object.fromEntries(result.entries.map((e) => [e.french, e.meaningFrom]));
  assert.deepEqual(by, {
    "Je suis ravi": "you",
    "Ça marche": "catalogue",
    "bonjour à tous": "google",
    "echo une tournure singulière": "model",
    "J'ai besoin d'une pause": "model",
  });
  assert.equal(result.issues.length, 1);
  assert.match(result.issues[0], /boom/);
});

test("rough notes skip the model when the notes switch is off", async (t) => {
  const s = stubs();
  const { service, call } = await start({
    ...s,
    env: { PALACE_MODEL_USES: "context,check,cards" },
  });
  t.after(() => service.close());
  const result = await call("/api/capture", { text: "Ça marche\nI need a break\nboom" });
  assert.equal(s.asked.length, 0);
  assert.equal(result.entries.length, 1);
  assert.equal(result.issues.length, 2);
});

test("the model corrects only Google meanings, and the client can only claim a lookup source", async (t) => {
  const anki = fakeAnki();
  const s = stubs(() => [
    { ...modelItem("Ça pousse", "It grows"), context: "Casual", prompt: "Say it grows." },
  ]);
  const { service, call } = await start({ ...s, anki });
  t.after(() => service.close());
  const make = async (french, meaning, meaningFrom) =>
    (await call("/api/entries", { french, meaning, meaningFrom })).entry;
  const google = await make("Ça pousse", "It pushes", "google");
  const odd = await make("Bonjour", "Hello", "something-else");
  const claimed = await make("Salut", "Hi", "manual");
  assert.equal(google.meaningFrom, "google");
  assert.equal(odd.meaningFrom, "you");
  assert.equal(claimed.meaningFrom, "you");
  await call("/api/sync", {});
  const list = (await call("/api/entries")).entries;
  const checked = list.find((e) => e.id === google.id);
  assert.equal(checked.meaning, "It grows");
  assert.equal(checked.meaningFrom, "model-checked");
  assert.equal(list.find((e) => e.id === odd.id).meaning, "Hello");
  assert.ok(anki.added.some((f) => f.French === "Ça pousse" && f.Meaning === "It grows"));
  assert.ok(!anki.added.some((f) => f.Meaning === "It pushes"));
  assert.equal(anki.added.length, 3);
  const edited = await call("/api/entries/edit", { id: odd.id, meaning: "Hi there" });
  assert.equal(edited.entry.meaningFrom, "manual");
});

test("a Google meaning waits for the check, then goes out after three failed checks", async (t) => {
  let s;
  const anki = fakeAnki(() => s.asked.length);
  s = stubs(() => {
    throw new Error("model down");
  });
  const { service, call } = await start({
    ...s,
    anki,
    env: { PALACE_MODEL_USES: "check" },
  });
  t.after(() => service.close());
  const { entry } = await call("/api/entries", {
    french: "Ça pousse",
    meaning: "It pushes",
    meaningFrom: "google",
  });
  await call("/api/entries", { french: "Bonjour", meaning: "Hello" });
  for (let i = 0; i < 8 && anki.added.length < 2; i++) await call("/api/sync", {});
  const by = Object.fromEntries(anki.added.map((f) => [f.French, f.seen]));
  assert.deepEqual(Object.keys(by).sort(), ["Bonjour", "Ça pousse"]);
  // Bonjour is yours and goes out at once. Ça pousse waited for three failed checks.
  assert.ok(by["Bonjour"] < 3);
  assert.equal(by["Ça pousse"], 3);
  const stored = (await call("/api/entries")).entries.find((e) => e.id === entry.id);
  assert.equal(stored.meaning, "It pushes");
  assert.equal(stored.checks, 3);
});

test("a corrected meaning that collides with another entry is refused silently", () => {
  const db = openCollection(":memory:");
  const first = db.save({ french: "Ça pousse", meaning: "It grows" });
  const google = db.save({ french: "Ça pousse", meaning: "It pushes", meaningFrom: "google" });
  assert.equal(db.checkMeaning(google.id, "It grows"), null);
  assert.equal(db.get(google.id).meaning, "It pushes");
  assert.equal(db.get(google.id).meaningFrom, "google");
  const moved = db.checkMeaning(google.id, "It is pushing");
  assert.equal(moved.meaningFrom, "model-checked");
  assert.equal(db.save({ french: "Ça pousse", meaning: "It is pushing" }).id, google.id);
  assert.equal(db.checkMeaning(first.id, "Anything"), null);
  db.close();
});

test("model uses: environment beats Noctis beats the saved value, and they reach the status", async (t) => {
  const palace = fakePalace();
  const { service, call } = await start({ palace, ...stubs() });
  t.after(() => service.close());
  const some = { context: false, notes: true, check: true, cards: true };
  await call("/api/settings", { uses: some });
  assert.deepEqual((await call("/api/settings")).settings.uses, { value: some, locked: false });
  const fromNoctis = { context: true, notes: false, check: false, cards: false };
  palace.entries.set(settingsEntryId, {
    id: settingsEntryId,
    kind: "thought",
    archived: true,
    tags: ["replique-settings", "palace-french-managed"],
    body: JSON.stringify({ uses: fromNoctis }),
    contentHash: "s1",
  });
  await call("/api/sync", {});
  assert.deepEqual((await call("/api/settings")).settings.uses, {
    value: fromNoctis,
    locked: true,
    source: "noctis",
  });
  assert.deepEqual(JSON.parse(palace.entries.get(statusEntryId).body).uses, fromNoctis);

  const env = await start({ ...stubs(), env: { PALACE_MODEL_USES: "check, cards" } });
  t.after(() => env.service.close());
  const saved = await env.call("/api/settings", { uses: some });
  assert.deepEqual(saved.settings.uses, {
    value: { context: false, notes: false, check: true, cards: true },
    locked: true,
    source: "env",
  });
  const none = await start({ ...stubs(), env: { PALACE_MODEL_USES: "none" } });
  t.after(() => none.service.close());
  assert.deepEqual((await none.call("/api/settings")).settings.uses.value, {
    context: false,
    notes: false,
    check: false,
    cards: false,
  });
});
