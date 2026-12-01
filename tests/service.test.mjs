import { test } from "node:test";
import assert from "node:assert/strict";
import { createService } from "../src/server.mjs";
test("a local session captures notes, keeps sources, rejects other sites and reports unconfigured destinations", async (t) => {
  const service = createService({
    dbPath: ":memory:",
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
