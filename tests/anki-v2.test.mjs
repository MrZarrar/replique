import { test } from "node:test";
import assert from "node:assert/strict";
import { createService } from "../src/server.mjs";
import { syncAnki } from "../src/integrations.mjs";
import { openCollection, validCategory } from "../src/store.mjs";
import { chunks, speak } from "../src/speech.mjs";

// A small stand-in for AnkiConnect: one v2 note at most, v1 notes by id, no network.
function fakeAnki({ models = ["Réplique v2"] } = {}) {
  const state = { calls: [], notes: new Map(), media: new Map(), decks: new Map(), models };
  const rpc = async (action, params) => {
    state.calls.push({ action, params });
    if (action === "modelNames") return state.models;
    if (action === "createModel") {
      state.models = [...state.models, params.modelName];
      return {};
    }
    if (action === "findNotes") {
      if (params.query.includes("Palace French v1")) return [];
      const id = params.query.split("ReplId:")[1];
      return [...state.notes].filter(([, n]) => n.fields.ReplId === id).map(([n]) => n);
    }
    if (action === "addNote") {
      const id = 1000 + state.notes.size;
      state.notes.set(id, { fields: { ...params.note.fields } });
      state.decks.set(id, params.note.deckName);
      return id;
    }
    if (action === "updateNoteFields") {
      Object.assign(state.notes.get(params.note.id).fields, params.note.fields);
      return null;
    }
    if (action === "notesInfo")
      return params.notes.map((id) => ({
        fields: Object.fromEntries(
          Object.entries(state.notes.get(id).fields).map(([k, v]) => [k, { value: v }]),
        ),
      }));
    if (action === "findCards") return [Number(params.query.slice(4)) + 1];
    if (action === "cardsInfo")
      return params.cards.map((c) => ({ cardId: c, deckName: state.decks.get(c - 1) }));
    if (action === "changeDeck") {
      for (const c of params.cards) state.decks.set(c - 1, params.deck);
      return null;
    }
    if (action === "storeMediaFile") {
      state.media.set(params.filename, params.data);
      return params.filename;
    }
    return null;
  };
  return Object.assign(rpc, state, { count: (a) => state.calls.filter((c) => c.action === a).length });
}
const entry = {
  id: "11111111-2222-4333-8444-555555555555",
  french: "Félicitations !",
  meaning: "Congratulations!",
  prompt: "Your cousin texts that she passed her driving test.",
  scenarioFr: "Ta cousine écrit qu'elle a eu son permis.",
  context: "Warm, everyday.",
  example: "Félicitations, tu l'as bien mérité.",
  variants: [],
  readAloud: true,
  examples: [{ title: "Starter pack", line: "Félicitations !" }],
};
const audio = async (text) => Buffer.from("mp3:" + text);

test("the v2 model has Listen, Say it and Read aloud with conditional fronts", async () => {
  const rpc = fakeAnki({ models: [] });
  await syncAnki(entry, rpc, "Réplique", audio);
  const model = rpc.calls.find((c) => c.action === "createModel").params;
  assert.deepEqual(model.inOrderFields, [
    "ReplId", "French", "Audio", "Meaning", "Scenario", "ScenarioFr", "Notes", "Example", "Source", "ReadAloud", "AudioFile",
  ]);
  const [listen, say, read, text] = model.cardTemplates;
  assert.deepEqual([listen.Name, say.Name, read.Name, text.Name], ["Listen", "Say it", "Read aloud", "Read"]);
  // The Read card plays only on a tap: no [sound:] field on it, just the bare file name.
  assert.match(text.Front, /^\{\{\^ReadAloud\}\}.*data-file="\{\{AudioFile\}\}".*\{\{\/ReadAloud\}\}$/u);
  assert.doesNotMatch(text.Front + text.Back, /\{\{Audio\}\}|tts fr_FR/u);
  assert.match(listen.Front, /\{\{#Audio\}\}\{\{Audio\}\}\{\{\/Audio\}\}\{\{\^Audio\}\}\{\{tts fr_FR:French\}\}\{\{\/Audio\}\}/u);
  assert.match(say.Front, /^\{\{#Scenario\}\}.*\{\{hint:ScenarioFr\}\}.*Say it out loud in French\.<\/div>\{\{\/Scenario\}\}$/u);
  assert.match(read.Front, /^\{\{#ReadAloud\}\}.*Read it out loud, then check\.<\/div>\{\{\/ReadAloud\}\}$/u);
  assert.match(model.css, /\.night_mode/u);
  // An existing model gets its templates and styling refreshed, once per connection.
  assert.equal(rpc.count("updateModelTemplates"), 0);
  const existing = fakeAnki();
  await syncAnki({ ...entry, id: "other" }, existing, "Réplique", audio);
  await syncAnki({ ...entry, id: "third" }, existing, "Réplique", audio);
  assert.equal(existing.count("createModel"), 0);
  assert.equal(existing.count("updateModelTemplates"), 1);
  assert.equal(existing.count("updateModelStyling"), 1);
  assert.deepEqual(
    Object.keys(existing.calls.find((c) => c.action === "updateModelTemplates").params.model.templates),
    ["Listen", "Say it", "Read aloud", "Read"],
  );
});

test("a category becomes a subdeck of the base deck and bad ones fall back", async () => {
  assert.equal(validCategory("2 Everyday::Greetings"), "2 Everyday::Greetings");
  assert.equal(validCategory("Café-bar"), "Café-bar");
  for (const bad of ["a::b::c::d", "x".repeat(61), "Bad/Slash", "a::", "::a", "Hi!"])
    assert.equal(validCategory(bad), "", bad);
  const deckOf = async (category, base) => {
    const rpc = fakeAnki();
    await syncAnki({ ...entry, category }, rpc, base, audio);
    return rpc.calls.find((c) => c.action === "addNote").params.note.deckName;
  };
  assert.equal(await deckOf("2 Everyday::Greetings"), "Réplique::2 Everyday::Greetings");
  assert.equal(await deckOf("2 Everyday::Greetings", "French"), "French::2 Everyday::Greetings");
  assert.equal(await deckOf("Bad/Slash"), "Réplique::4 Mined::Chats");
  assert.equal(await deckOf(undefined), "Réplique::4 Mined::Chats");
});

test("a changed category moves the note's cards and nothing else", async () => {
  const rpc = fakeAnki();
  const id = await syncAnki({ ...entry, category: "2 Everyday::Greetings" }, rpc, "Réplique", audio);
  await syncAnki({ ...entry, category: "2 Everyday::Greetings" }, rpc, "Réplique", audio);
  assert.equal(rpc.count("changeDeck"), 0);
  await syncAnki({ ...entry, category: "3 Work::Email" }, rpc, "Réplique", audio);
  const move = rpc.calls.find((c) => c.action === "changeDeck").params;
  assert.deepEqual(move, { cards: [id + 1], deck: "Réplique::3 Work::Email" });
  assert.equal(rpc.count("addNote"), 1);
});

test("a note already on the v1 model keeps updating there and is never moved", async () => {
  const calls = [];
  const rpc = async (action, params) => {
    calls.push({ action, params });
    return action === "findNotes" && params.query.includes("Palace French v1") ? [71] : null;
  };
  assert.equal(await syncAnki({ ...entry, category: "3 Work::Email" }, rpc, "Réplique", audio), 71);
  const update = calls.find((c) => c.action === "updateNoteFields");
  assert.equal(update.params.note.id, 71);
  assert.equal(update.params.note.fields.PalaceId, entry.id);
  const names = calls.map((c) => c.action);
  for (const never of ["addNote", "createModel", "changeDeck"])
    assert.ok(!names.includes(never), never);
  // Old notes keep their history but gain recorded audio and a tap-to-play button.
  assert.ok(names.includes("storeMediaFile"));
  assert.match(update.params.note.fields.AudioFile, /^replique-.+\.mp3$/u);
  const templates = calls.find((c) => c.action === "updateModelTemplates").params.model.templates;
  assert.match(templates["Understand French"].Front, /data-file="\{\{AudioFile\}\}"/u);
});

test("audio is stored once and made again only when the French changes", async () => {
  const spoken = [];
  const say = async (text) => {
    spoken.push(text);
    return Buffer.from("mp3:" + text);
  };
  const rpc = fakeAnki();
  const id = await syncAnki(entry, rpc, "Réplique", say);
  assert.equal(rpc.count("storeMediaFile"), 1);
  const [name] = [...rpc.media.keys()];
  assert.match(name, /^replique-11111111-2222-4333-8444-555555555555-[0-9a-f]{8}\.mp3$/u);
  assert.equal(rpc.notes.get(id).fields.Audio, "[sound:" + name + "]");
  assert.equal(Buffer.from(rpc.media.get(name), "base64").toString(), "mp3:Félicitations !");
  await syncAnki({ ...entry, meaning: "Well done!" }, rpc, "Réplique", say);
  assert.deepEqual(spoken, ["Félicitations !"]);
  await syncAnki({ ...entry, french: "Bravo !" }, rpc, "Réplique", say);
  assert.deepEqual(spoken, ["Félicitations !", "Bravo !"]);
  assert.equal(rpc.media.size, 2);
  assert.match(rpc.notes.get(id).fields.Audio, /^\[sound:replique-.*\.mp3\]$/u);
  assert.notEqual(rpc.notes.get(id).fields.Audio, "[sound:" + name + "]");
});

test("a speech failure still adds the card and leaves Audio empty for the tts fallback", async () => {
  const rpc = fakeAnki();
  const id = await syncAnki(entry, rpc, "Réplique", async () => {
    throw new Error("rate limited");
  });
  assert.equal(rpc.notes.get(id).fields.Audio, "");
  assert.equal(rpc.count("storeMediaFile"), 0);
  assert.equal(rpc.notes.get(id).fields.ReadAloud, "1");
  assert.equal(rpc.notes.get(id).fields.Scenario, entry.prompt);
});

test("a placeholder prompt gives no Scenario, so there is no Say it card", async () => {
  const rpc = fakeAnki();
  const id = await syncAnki({ ...entry, prompt: 'How would you say "x" in French?' }, rpc, "Réplique", audio);
  assert.equal(rpc.notes.get(id).fields.Scenario, "");
});

test("speech splits long text into pieces of at most 200 characters and joins the audio", async () => {
  const long = Array.from({ length: 9 }, (_, i) => "Phrase numéro " + i + " avec quelques mots de plus.").join(" ");
  const parts = chunks(long);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 200));
  assert.equal(parts.join(" "), long);
  assert.equal(chunks("x".repeat(450)).length, 3);
  const urls = [];
  const bytes = await speak(long, async (url, init) => {
    urls.push(url);
    assert.equal(init.redirect, "error");
    assert.match(init.headers["user-agent"], /Mozilla/u);
    return new Response(Buffer.from("A"));
  });
  assert.equal(bytes.toString(), "A".repeat(parts.length));
  assert.match(urls[0], /^https:\/\/translate\.google\.com\/translate_tts\?ie=UTF-8&tl=fr&client=tw-ob&q=/u);
  await assert.rejects(speak("Bonjour", async () => new Response("no", { status: 429 })));
});

test("store marks complete pack entries and the model never rewrites them", async (t) => {
  const asked = [];
  const rpc = fakeAnki();
  const service = createService({
    dbPath: ":memory:",
    anki: rpc,
    speak: audio,
    translate: async () => ({ meaning: "", alternatives: [] }),
    tutor: async (task, input) => {
      asked.push(input.french);
      return [{ french: input.french, meaning: input.meaning, context: "N", prompt: "S", scenarioFr: "F", example: "E", variants: [] }];
    },
    env: { PALACE_TUTOR: "local" },
  });
  await service.listen(0);
  t.after(() => service.close());
  const { token, pairingToken } = await (await fetch(service.url + "/api/session")).json();
  const post = (path, body, bearer = token) =>
    fetch(service.url + path, {
      method: "POST",
      headers: { authorization: "Bearer " + bearer, "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => r.json());
  const pack = await post("/api/entries", {
    french: "Félicitations !",
    meaning: "Congratulations!",
    category: "2 Everyday::Greetings",
    scenario: "Your cousin passed her test.",
    scenarioFr: "Ta cousine a eu son permis.",
    notes: "Warm.",
    example: "Félicitations !",
    readAloud: true,
    source: { title: "Starter pack" },
  });
  assert.equal(pack.entry.enrichedWith, "pack");
  assert.equal(pack.entry.prompt, "Your cousin passed her test.");
  assert.equal(pack.entry.context, "Warm.");
  assert.equal(pack.entry.category, "2 Everyday::Greetings");
  const bare = await post("/api/entries", { french: "À tout à l'heure", meaning: "See you later" });
  assert.equal(bare.entry.enrichedWith, undefined);
  // The paired extension cannot write card fields and lands in the subtitles deck.
  const sub = await post(
    "/api/entries",
    { french: "Ça marche", meaning: "Fine by me", category: "9 Hack", scenarioFr: "x", example: "y", readAloud: true },
    pairingToken,
  );
  assert.equal(sub.entry.category, "4 Mined::Subtitles");
  assert.equal(sub.entry.readAloud, false);
  assert.equal(sub.entry.scenarioFr, "");
  await post("/api/sync", {});
  assert.deepEqual(asked.sort(), ["Ça marche", "À tout à l'heure"].sort());
  const decks = rpc.calls.filter((c) => c.action === "addNote").map((c) => c.params.note.deckName).sort();
  assert.deepEqual(decks, [
    "Réplique::2 Everyday::Greetings",
    "Réplique::4 Mined::Chats",
    "Réplique::4 Mined::Subtitles",
  ]);
  // Saving the same phrase again does not duplicate it.
  const again = await post("/api/entries", { french: "Félicitations !", meaning: "Congratulations!", source: { title: "Starter pack" } });
  assert.equal(again.entry.id, pack.entry.id);
});

test("store keeps new card fields on edit and on the first save only", () => {
  const db = openCollection(":memory:");
  const saved = db.save({ french: "Salut", meaning: "Hi", category: "Bad/Slash", readAloud: "yes" });
  assert.equal(saved.category, "");
  assert.equal(saved.readAloud, false);
  const edited = db.edit(saved.id, { meaning: "Hi", category: "2 Everyday::Greetings", scenarioFr: "Tu croises un ami.", readAloud: true });
  assert.equal(edited.category, "2 Everyday::Greetings");
  assert.equal(edited.scenarioFr, "Tu croises un ami.");
  assert.equal(edited.readAloud, true);
  db.close();
});

test("a new subdeck takes the parent deck's options preset", async () => {
  const configs = new Map([["Réplique", { id: 7 }]]);
  const rpc = fakeAnki();
  const wrapped = async (action, params) => {
    if (action === "getDeckConfig") return configs.get(params.deck) ?? { id: 1 };
    if (action === "setDeckConfigId") configs.set(params.decks[0], { id: params.configId });
    return rpc(action, params);
  };
  await syncAnki(entry, wrapped, "Réplique", audio);
  assert.equal(rpc.count("setDeckConfigId"), 1);
  assert.deepEqual(rpc.calls.find((c) => c.action === "setDeckConfigId").params, {
    decks: ["Réplique::4 Mined::Chats"],
    configId: 7,
  });
  await syncAnki({ ...entry, category: "4 Mined::Chats" }, wrapped, "Réplique", audio);
  assert.equal(rpc.count("setDeckConfigId"), 1, "a deck already on the parent's preset is left alone");
});
