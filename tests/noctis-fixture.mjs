import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createService } from "../src/server.mjs";
import { palaceClient, frenchBookId } from "../src/integrations.mjs";

// Provide a built Noctis OS checkout. All state is temporary and the port is ephemeral.
if (!process.argv[2])
  throw Error("Pass the path to a built Noctis OS checkout.");
const { startCore } = await import(
  pathToFileURL(join(resolve(process.argv[2]), "apps/core/dist/server.js"))
);
const token = randomUUID() + randomUUID();
const fixture = mkdtempSync(join(tmpdir(), "palace-french-test-"));
const core = await startCore({
  config: {
    bindAddress: "127.0.0.1",
    port: 0,
    token,
    databasePath: ":memory:",
    allowedOrigins: [],
    logLevel: "error",
    sessionTtlHours: 1,
  },
  env: { NOCTIS_VAULT_ROOT: fixture, NOCTIS_VAULT_ALLOW_WRITES: "true" },
});
const palace = palaceClient("http://127.0.0.1:" + core.port, token);
const app = createService({ dbPath: ":memory:", palace });
try {
  await palace("POST", "/commands/palace.save", {
    entryId: core.kernel.ids.nextId(),
    idempotencyKey: randomUUID(),
    contents: {
      kind: "thought",
      title: "Study notes",
      body: "Ça marche = that works\nJe te tiens au courant = I'll keep you posted",
      tags: ["french"],
      archived: false,
      sensitive: false,
      connections: [],
    },
  });
  await app.listen(0);
  const session = await (await fetch(app.url + "/api/session")).json();
  const sync = async () =>
    await (
      await fetch(app.url + "/api/sync", {
        method: "POST",
        headers: {
          authorization: "Bearer " + session.token,
          "content-type": "application/json",
        },
        body: "{}",
      })
    ).json();
  const first = await sync();
  assert.equal(first.importError, "");
  assert.equal(first.entries.length, 2);
  for (const entry of first.entries)
    assert.equal(entry.sync.palace.status, "synced", entry.sync.palace.error);
  const quotes = await palace("GET", "/palace/entries?bookId=" + frenchBookId);
  assert.equal(quotes.entries.length, 2);
  assert.equal(
    (await palace("GET", "/palace/entries/" + frenchBookId)).title,
    "French",
  );
  assert.equal((await sync()).entries.length, 2);
  console.log(
    "Verified a tagged Thought Palace dump, two French Library quotes and idempotent resync using an isolated Noctis core.",
  );
} finally {
  await app.close();
  await core.close();
}
