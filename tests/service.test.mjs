import { test } from "node:test";
import assert from "node:assert/strict";
import { createService } from "../src/server.mjs";
test("a local session captures notes, keeps sources, rejects other sites and reports unconfigured destinations", async (t) => {
  const service = createService({
    dbPath: ":memory:",
    translate: async () => {
      throw new Error("offline");
    },
    tutor: async () => [
      { french: "Ça marche", meaning: "an invented gloss" },
      { french: "Où sont mes clés ?", meaning: "Where are my keys?" },
    ],
  });
  await service.listen(0);
  t.after(() => service.close());
  const base = service.url;
  const get = (path) => fetch(base + path);
  assert.equal((await get("/")).status, 200);
  assert.equal((await get("/api/entries")).status, 401);
  assert.equal(
    (
      await fetch(base + "/api/session", {
        headers: { Origin: "https://example.org" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(base + "/api/session", {
        headers: {
          Origin: "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        },
      })
    ).status,
    403,
  );
  const { token, pairingToken } = await (await get("/api/session")).json();
  assert.ok(pairingToken && token !== pairingToken);
  assert.equal(
    (
      await fetch(base + "/api/entries", {
        headers: { authorization: "Bearer " + pairingToken },
      })
    ).status,
    403,
  );
  const post = (path, body) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  let r = await post("/api/capture", {
    text: "Ça marche = that works\nBonjour = Hello",
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).entries.length, 2);
  r = await post("/api/explain", {
    text: "Ça marche",
    line: "Oui, ça marche.",
  });
  const details = await r.json();
  assert.ok(details.previous.length);
  r = await post("/api/capture", {
    text: "Ça marche = that works\nOù sont mes clés ?",
  });
  const mixed = await r.json();
  assert.ok(
    mixed.entries.some(
      (e) => e.french === "Ça marche" && e.meaning === "that works",
    ),
  );
  assert.ok(!mixed.entries.some((e) => e.meaning === "an invented gloss"));
  r = await post("/api/entries", {
    existingId: details.previous[0].id,
    source: { line: "Ça marche !", title: "Another scene" },
  });
  const attached = (await r.json()).entry;
  assert.equal(attached.id, details.previous[0].id);
  assert.equal(attached.examples.length, 2);
  r = await post("/api/sync", {});
  assert.equal((await r.json()).entries.length, 3);
});

test("connections save without exposing secrets, honour the environment, and edits keep the entry id", async (t) => {
  const service = createService({
    dbPath: ":memory:",
    translate: async () => {
      throw new Error("offline");
    },
    env: { PALACE_ANKI_DECK: "From env" },
  });
  await service.listen(0);
  t.after(() => service.close());
  const { token } = await (await fetch(service.url + "/api/session")).json();
  const call = async (path, body) => {
    const r = await fetch(service.url + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + token,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, data: await r.json() };
  };
  let r = await call("/api/settings", { noctisUrl: "ftp://nope" });
  assert.equal(r.status, 400);
  r = await call("/api/settings", {
    noctisUrl: "http://127.0.0.1:9",
    noctisToken: "secret-owner-token",
    deck: "Ignored",
  });
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.data).includes("secret-owner-token"));
  assert.deepEqual(r.data.settings.noctisToken, { set: true, locked: false });
  assert.deepEqual(r.data.settings.deck, {
    value: "From env",
    locked: true,
    source: "env",
  });
  assert.match(r.data.checks.palace, /^error/);
  r = await call("/api/settings", { noctisToken: "" });
  assert.equal(r.data.settings.noctisToken.set, true);
  r = await call("/api/settings", { clear: ["noctisToken"] });
  assert.equal(r.data.settings.noctisToken.set, false);

  const saved = await call("/api/entries", {
    french: "Ça marche",
    meaning: "a wrong gloss",
    source: { line: "Ça marche." },
  });
  await call("/api/entries", { french: "Bonjour", meaning: "Hello" });
  const { id } = saved.data.entry;
  r = await call("/api/entries/edit", {
    id,
    meaning: "That works",
    variants: ["Ça roule", ""],
  });
  assert.equal(r.data.entry.id, id);
  assert.equal(r.data.entry.meaning, "That works");
  assert.equal(r.data.entry.prompt, "That works");
  assert.deepEqual(r.data.entry.variants, ["Ça roule"]);
  assert.equal(r.data.entry.version, 2);
  r = await call("/api/entries/edit", {
    id,
    french: "Bonjour",
    meaning: "hello",
  });
  assert.equal(r.status, 400);
});

test("starts Anki when cards are waiting and it is closed, then syncs to AnkiWeb", async (t) => {
  let open = false,
    launches = 0;
  const calls = [];
  const anki = async (action) => {
    calls.push(action);
    if (!open) throw new Error("connection refused");
    if (action === "modelNames") return ["Palace French v1"];
    if (action === "findNotes") return [];
    if (action === "addNote") return 42;
    return null;
  };
  const service = createService({
    dbPath: ":memory:",
    anki,
    translate: async () => ({ meaning: "", alternatives: [] }),
    launchAnki: () => {
      launches++;
      open = true;
    },
  });
  await service.listen(0);
  t.after(() => service.close());
  const { token } = await (await fetch(service.url + "/api/session")).json();
  await fetch(service.url + "/api/entries", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ french: "Ça marche", meaning: "That works" }),
  });
  const r = await fetch(service.url + "/api/sync", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: "{}",
  });
  const { entries } = await r.json();
  assert.equal(launches, 1);
  assert.equal(entries[0].sync.anki.status, "synced");
  assert.ok(calls.includes("sync"));
});
