import { createHash } from "node:crypto";
import { validCategory } from "./store.mjs";
import { ensureV2Model, tapToPlay, v2Css, v2Model } from "./anki-v2.mjs";
export const frenchBookId = "019afe8d-e000-7cc0-87c7-94e3a18ba77a";
// Noctis writes the settings entry; Réplique writes the status entry. Both are archived and managed.
export const settingsEntryId = "019afe8d-e000-7cc0-87c7-94e3a18ba77b";
export const statusEntryId = "019afe8d-e000-7cc0-87c7-94e3a18ba77c";
// Keep the local/Anki identity stable and expose a sortable UUIDv7 to Noctis.
export function palaceEntryId(entry) {
  const stamp = Date.parse(entry.createdAt).toString(16).padStart(12, "0");
  const suffix = entry.id.slice(14);
  return stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + suffix.slice(1);
}
const model = "Palace French v1";
const fields = [
  "PalaceId",
  "French",
  "Meaning",
  "Prompt",
  "Context",
  "Examples",
  "AudioFile",
];
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/gu,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const templates = [
  {
    Name: "Understand French",
    Front: "{{French}}<div>" + tapToPlay + "</div>",
    Back: '{{FrontSide}}<hr id="answer">{{Meaning}}<p>{{Context}}</p>{{Examples}}',
  },
  {
    Name: "Use French",
    Front: "{{Prompt}}",
    Back: '{{FrontSide}}<hr id="answer">{{French}}<div>' + tapToPlay + '</div><p>{{Meaning}}</p>{{Examples}}',
  },
];
export const defaultCategory = "4 Mined::Chats";
const placeholder = (e) =>
  !e.prompt || e.prompt === e.meaning || e.prompt.startsWith("How would you say");
function v1Fields(entry) {
  return {
    PalaceId: entry.id,
    French: escape(entry.french),
    Meaning: escape(entry.meaning),
    Prompt: escape(entry.prompt || entry.meaning),
    Context: escape(
      [entry.context, ...(entry.variants ?? [])].filter(Boolean).join(" · "),
    ),
    Examples: entry.examples
      .map((e) => escape(e.line) + "<br><small>" + escape(e.title) + "</small>")
      .join("<hr>"),
  };
}
// A new subdeck starts on Anki's Default options preset (10 new cards a day). Give it the parent's preset.
// Best effort: an older AnkiConnect without these actions must not stop the card from being saved.
async function shareParentOptions(rpc, parent, child) {
  if (parent === child) return;
  try {
    const [from, to] = [await rpc("getDeckConfig", { deck: parent }), await rpc("getDeckConfig", { deck: child })];
    if (from?.id && to?.id !== from.id)
      await rpc("setDeckConfigId", { decks: [child], configId: from.id });
  } catch {}
}
// The audio file name carries a hash of the French, so audio is made once and again only after an edit.
function audioFileFor(entry) {
  return (
    "replique-" +
    entry.id +
    "-" +
    createHash("sha256").update(entry.french).digest("hex").slice(0, 8) +
    ".mp3"
  );
}
async function storeAudio(rpc, entry, speak) {
  if (!speak) return false;
  try {
    await rpc("storeMediaFile", {
      filename: audioFileFor(entry),
      data: (await speak(entry.french)).toString("base64"),
    });
    return true;
  } catch {
    return false;
  }
}
// Notes made before audio existed (Palace French v1) keep their review history: the note type gains an
// AudioFile field and a tap-to-play button instead of the notes being converted. Done once per connection.
const v1Prepared = new WeakSet();
async function prepareV1(rpc) {
  if (v1Prepared.has(rpc)) return;
  v1Prepared.add(rpc);
  try {
    const names = (await rpc("modelFieldNames", { modelName: model })) ?? fields;
    if (!names.includes("AudioFile"))
      await rpc("modelFieldAdd", { modelName: model, fieldName: "AudioFile", index: names.length });
    await rpc("updateModelTemplates", {
      model: {
        name: model,
        templates: Object.fromEntries(templates.map((t) => [t.Name, { Front: t.Front, Back: t.Back }])),
      },
    });
    await rpc("updateModelStyling", {
      model: {
        name: model,
        css:
          ".card {font-family: sans-serif; font-size: 22px; text-align: center;} small {opacity:.8;} " +
          v2Css
            .split(/\r?\n/u)
            .filter((l) => l.startsWith(".say"))
            .join(" "),
      },
    });
  } catch {}
}
// New notes use the Réplique v2 model. Notes already on Palace French v1 keep updating there.
export async function syncAnki(entry, rpc, deck = "Réplique", speak = null) {
  const old = await rpc("findNotes", {
    query: 'note:"' + model + '" PalaceId:' + entry.id,
  });
  if (old.length > 1)
    throw new Error(
      "Multiple Anki notes match this phrase. Resolve the duplicate and retry.",
    );
  if (old.length) {
    await rpc("createDeck", { deck });
    await prepareV1(rpc);
    const [info] = (await rpc("notesInfo", { notes: [old[0]] })) ?? [];
    const file = audioFileFor(entry);
    const AudioFile =
      info?.fields?.AudioFile?.value === file || (await storeAudio(rpc, entry, speak)) ? file : "";
    await rpc("updateNoteFields", {
      note: { id: old[0], fields: { ...v1Fields(entry), AudioFile } },
    });
    return old[0];
  }
  const target = deck + "::" + (validCategory(entry.category) || defaultCategory);
  await rpc("createDeck", { deck: target });
  await shareParentOptions(rpc, deck, target);
  await ensureV2Model(rpc);
  const matches = await rpc("findNotes", {
    query: 'note:"' + v2Model + '" ReplId:' + entry.id,
  });
  if (matches.length > 1)
    throw new Error(
      "Multiple Anki notes match this phrase. Resolve the duplicate and retry.",
    );
  const file = audioFileFor(entry);
  const tag = "[sound:" + file + "]";
  let Audio = "";
  if (matches.length) {
    const [info] = (await rpc("notesInfo", { notes: [matches[0]] })) ?? [];
    if (info?.fields?.Audio?.value === tag) Audio = tag;
  }
  // Audio is a bonus. Without it the card falls back to Anki's own text to speech.
  if (!Audio && (await storeAudio(rpc, entry, speak))) Audio = tag;
  const fields = {
    ReplId: entry.id,
    French: escape(entry.french),
    Audio,
    // The Read card plays this only when tapped, so it needs the bare file name, not a [sound:] tag.
    AudioFile: Audio ? file : "",
    Meaning: escape(entry.meaning),
    Scenario: placeholder(entry) ? "" : escape(entry.prompt),
    ScenarioFr: escape(entry.scenarioFr),
    Notes: escape(
      [entry.context, ...(entry.variants ?? [])].filter(Boolean).join(" · "),
    ),
    Example: escape(entry.example),
    Source: escape(
      [...new Set(entry.examples.map((e) => e.title).filter(Boolean))].join(" · "),
    ),
    ReadAloud: entry.readAloud ? "1" : "",
  };
  if (matches.length) {
    const id = matches[0];
    await rpc("updateNoteFields", { note: { id, fields } });
    const cards = (await rpc("findCards", { query: "nid:" + id })) ?? [];
    const info = cards.length ? ((await rpc("cardsInfo", { cards })) ?? []) : [];
    const moved = info.filter((c) => c.deckName !== target).map((c) => c.cardId);
    if (moved.length) await rpc("changeDeck", { cards: moved, deck: target });
    return id;
  }
  return await rpc("addNote", {
    note: {
      deckName: target,
      modelName: v2Model,
      fields,
      tags: ["replique"],
      options: { allowDuplicate: false },
    },
  });
}

export function ankiClient(url, apiKey) {
  return async (action, params) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      body: JSON.stringify({
        action,
        params,
        version: 6,
        ...(apiKey ? { key: apiKey } : {}),
      }),
      signal: AbortSignal.timeout(6500),
    });
    if (!response.ok)
      throw new Error("AnkiConnect returned HTTP " + response.status);
    const data = await response.json();
    if (data.error || !Object.hasOwn(data, "result"))
      throw new Error(String(data.error || "Invalid AnkiConnect response"));
    return data.result;
  };
}

export function palaceClient(base, token) {
  return async (method, path, body) => {
    const response = await fetch(base.replace(/\/$/u, "") + path, {
      method,
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(9000),
    });
    if (method === "GET" && response.status === 404 && !path.includes("?"))
      return null;
    if (!response.ok)
      throw new Error("Thought Palace returned HTTP " + response.status);
    return await response.json();
  };
}
const baseContents = { sensitive: false, archived: false, connections: [] };
const managed = "palace-french-managed";
async function savePalace(api, id, contents, expectedHash) {
  const op = createHash("sha256")
    .update(JSON.stringify([id, contents, expectedHash]))
    .digest("hex");
  return await api("POST", "/commands/palace.save", {
    entryId: id,
    contents,
    idempotencyKey: "french-" + op,
    ...(expectedHash ? { expectedHash } : {}),
  });
}
export async function syncPalace(entry, api) {
  const read = (id) => api("GET", "/palace/entries/" + id);
  const book = await read(frenchBookId);
  if (!book)
    await savePalace(api, frenchBookId, {
      ...baseContents,
      kind: "book",
      title: "French",
      body: "Expressions from conversations and subtitles.",
      tags: ["french", managed],
    });
  else if (book.kind !== "book" || book.archived)
    throw new Error("French collection book is archived or unavailable.");
  const remoteId = palaceEntryId(entry);
  const current = await read(remoteId);
  const body = [
    entry.meaning,
    entry.context,
    ...entry.variants,
    "",
    ...entry.examples.map((e) =>
      [e.line, e.title, e.at != null ? e.at + "s" : "", e.url]
        .filter(Boolean)
        .join(" · "),
    ),
  ]
    .filter(Boolean)
    .join("\n");
  const contents = {
    ...baseContents,
    kind: "quote",
    bookId: frenchBookId,
    title: entry.french.slice(0, 200),
    body,
    tags: ["french", managed],
  };
  if (current) {
    if (!current.tags.includes(managed) || current.archived)
      throw new Error(
        "This Palace entry was changed or archived. Review before syncing.",
      );
    const ref = entry.sync.palace.ref;
    const same = Object.entries(contents).every(
      ([k, v]) => JSON.stringify(current[k]) === JSON.stringify(v),
    );
    if (same) return current.contentHash;
    if (!ref || ref !== current.contentHash)
      throw new Error(
        "This entry was edited in the Palace. Its local version has been preserved.",
      );
  }
  return (await savePalace(api, remoteId, contents, current?.contentHash))
    .contentHash;
}
// Remote settings written from Noctis. Null when the entry is missing or its body is not a JSON object.
export async function readRemoteSettings(api) {
  const entry = await api("GET", "/palace/entries/" + settingsEntryId);
  if (!entry) return null;
  try {
    const data = JSON.parse(entry.body);
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  return null;
}
// Health for Noctis. Skips the write when only updatedAt would change within ten minutes.
export async function publishStatus(api, status, now = new Date()) {
  const current = await api("GET", "/palace/entries/" + statusEntryId);
  if (current && !current.tags.includes(managed))
    throw new Error("The Réplique status entry was changed in the Palace.");
  if (current) {
    try {
      const { updatedAt, ...before } = JSON.parse(current.body);
      if (
        now - Date.parse(updatedAt) < 600000 &&
        JSON.stringify(before) === JSON.stringify(status)
      )
        return;
    } catch {}
  }
  await savePalace(
    api,
    statusEntryId,
    {
      ...baseContents,
      archived: true,
      kind: "thought",
      title: "Réplique status",
      body: JSON.stringify({ updatedAt: now.toISOString(), ...status }),
      tags: ["replique-status", managed],
    },
    current?.contentHash,
  );
}
export async function visitImports(api, visit) {
  for (const query of ["kind=thought&query=french", "bookId=" + frenchBookId]) {
    let cursor = "";
    do {
      const page = await api(
        "GET",
        "/palace/entries?limit=100&" +
          query +
          (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      );
      for (const entry of page.entries) {
        if (
          entry.sensitive ||
          entry.archived ||
          entry.tags.includes(managed) ||
          [settingsEntryId, statusEntryId].includes(entry.id)
        )
          continue;
        if (
          entry.tags.some((t) => t.toLowerCase() === "french") ||
          entry.bookId === frenchBookId
        )
          await visit(entry);
      }
      if (cursor && page.nextCursor === cursor)
        throw new Error("Palace pagination did not advance.");
      cursor = page.nextCursor;
    } while (cursor);
  }
}
