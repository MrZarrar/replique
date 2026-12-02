import { test } from "node:test";
import assert from "node:assert/strict";
import { openCollection } from "../src/store.mjs";
import {
  syncAnki,
  syncPalace,
  frenchBookId,
  visitImports,
  palaceEntryId,
} from "../src/integrations.mjs";

const phrase = {
  french: "Ça marche",
  meaning: "That works",
  source: { title: "Conversation", line: "Oui, ça marche.", at: 0 },
};

test("repeat encounters preserve identity, source and learning history", () => {
  const db = openCollection(":memory:");
  const first = db.save(phrase);
  db.mark(first, "anki", "synced", "", "42");
  assert.equal(db.save(phrase).sync.anki.status, "synced");
  const second = db.save({
    ...phrase,
    french: "ça marche",
    source: { title: "Film", line: "Ça marche !", at: 30 },
  });
  assert.equal(first.id, second.id);
  assert.equal(second.examples.length, 2);
  assert.equal(second.sync.anki.ref, "42");
  assert.equal(second.sync.anki.status, "pending");
  db.mark(first, "anki", "synced", "", "42");
  assert.equal(db.list()[0].sync.anki.status, "pending");
  assert.notEqual(db.save({ ...phrase, meaning: "It functions" }).id, first.id);
  db.close();
});

test("Anki makes three templates and updates the same note on a later encounter", async () => {
  const calls = [];
  let existing = false;
  const rpc = async (action, params) => {
    calls.push({ action, params });
    if (action === "modelNames") return [];
    if (action === "findNotes")
      return existing && params.query.includes("Réplique v2") ? [71] : [];
    if (action === "addNote") {
      existing = true;
      return 71;
    }
    if (action === "modelFieldNames")
      return ["PalaceId", "French", "Meaning", "Prompt", "Context", "Examples"];
    return null;
  };
  const e = {
    ...phrase,
    id: "90ec25d7-1751-416b-bb87-6792ab90aa32",
    prompt: "A plan works for you",
    context: "",
    examples: [phrase.source],
  };
  assert.equal(String(await syncAnki(e, rpc)), "71");
  assert.equal(
    calls.find((x) => x.action === "createModel").params.cardTemplates.length,
    3,
  );
  assert.equal(
    calls.find((x) => x.action === "addNote").params.note.deckName,
    "Réplique::4 Mined::Chats",
  );
  await syncAnki(e, rpc);
  assert.equal(calls.filter((x) => x.action === "addNote").length, 1);
  assert.ok(
    calls.some(
      (x) => x.action === "updateNoteFields" && x.params.note.id === 71,
    ),
  );
});

test("Palace collection uses Library book and linked quotes, skips own published items on import", async () => {
  const calls = [],
    values = new Map();
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === "GET" && path.includes("?"))
      return {
        entries: [
          {
            id: "1",
            kind: "thought",
            tags: ["french"],
            body: "Bonjour",
            contentHash: "h",
          },
          {
            id: "2",
            kind: "quote",
            tags: ["palace-french-managed"],
            bookId: frenchBookId,
            body: "Own",
          },
        ],
      };
    if (method === "GET") return values.get(path.split("/").at(-1)) ?? null;
    values.set(body.entryId, { ...body.contents, contentHash: "b".repeat(64) });
    return { contentHash: "b".repeat(64) };
  };
  const db = openCollection(":memory:");
  const entry = db.save(phrase);
  await syncPalace(entry, api);
  assert.equal(values.get(frenchBookId).kind, "book");
  assert.equal(values.get(palaceEntryId(entry)).bookId, frenchBookId);
  const ids = [];
  await visitImports(api, async (e) => ids.push(e.id));
  assert.deepEqual([...new Set(ids)], ["1"]);
  db.close();
});
