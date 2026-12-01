// Run only against a new, disposable Anki profile. See docs/anki-fixture.md.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ankiClient, syncAnki } from "../src/integrations.mjs";

const endpoint = new URL(
  process.env.ANKI_FIXTURE_URL || "http://127.0.0.1:18765",
);
assert.equal(endpoint.protocol, "http:");
assert.equal(endpoint.hostname, "127.0.0.1");
assert.ok(
  endpoint.port && endpoint.port !== "8765",
  "Use a dedicated non-default port",
);
const profile = process.env.ANKI_FIXTURE_PROFILE;
assert.match(profile || "", /^PalaceFrenchFixture-[A-Za-z0-9_-]+$/);
const call = ankiClient(endpoint.href, process.env.ANKI_FIXTURE_KEY);
async function rpc(action, params) {
  assert.equal(
    await call("getActiveProfile", {}),
    profile,
    "Unexpected active Anki profile",
  );
  return call(action, params);
}

assert.deepEqual(
  await rpc("findNotes", { query: "" }),
  [],
  "Use a fresh disposable profile",
);
const entry = {
  id: randomUUID(),
  french: "A demain",
  meaning: "See you tomorrow",
  examples: [],
};
const note = await syncAnki(entry, rpc);
assert.ok(Number.isSafeInteger(note) && note > 0);
async function cards() {
  const ids = await rpc("findCards", { query: "nid:" + note });
  assert.equal(new Set(ids).size, 2);
  const info = await rpc("cardsInfo", { cards: ids });
  assert.equal(info.length, 2);
  assert.ok(info.every((card) => card.note === note));
  return info.sort((a, b) => a.cardId - b.cardId);
}
const initial = await cards();
assert.deepEqual(
  await rpc("answerCards", {
    answers: [{ cardId: initial[0].cardId, ease: 3 }],
  }),
  [true],
);
const schedule = (list) =>
  list.map(({ cardId, reps, lapses, due, interval, factor, queue, type }) => ({
    cardId,
    reps,
    lapses,
    due,
    interval,
    factor,
    queue,
    type,
  }));
const reviewed = schedule(await cards());
assert.equal(reviewed[0].reps, initial[0].reps + 1);
entry.meaning = "See you tomorrow!";
assert.equal(await syncAnki(entry, rpc), note);
assert.deepEqual(schedule(await cards()), reviewed);
const [saved] = await rpc("notesInfo", { notes: [note] });
assert.equal(saved.fields.Meaning.value, entry.meaning);
assert.deepEqual(await rpc("findNotes", { query: "" }), [note]);
console.log(
  JSON.stringify({
    note,
    cards: reviewed.map((card) => card.cardId),
    reviewPreserved: true,
  }),
);
