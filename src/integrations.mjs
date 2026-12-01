import { createHash } from "node:crypto";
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
    Front: "{{French}}",
    Back: '{{FrontSide}}<hr id="answer">{{Meaning}}<p>{{Context}}</p>{{Examples}}',
  },
  {
    Name: "Use French",
    Front: "{{Prompt}}",
    Back: '{{FrontSide}}<hr id="answer">{{French}}<p>{{Meaning}}</p>{{Examples}}',
  },
];
export async function syncAnki(entry, rpc, deck = "Réplique") {
  await rpc("createDeck", { deck });
  if (!(await rpc("modelNames", {})).includes(model)) {
    await rpc("createModel", {
      modelName: model,
      inOrderFields: fields,
      cardTemplates: templates,
      css: ".card {font-family: sans-serif; font-size: 22px; text-align: center;} small {opacity:.8;}",
      isCloze: false,
    });
  }
  const cmdFields = {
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
  const matches = await rpc("findNotes", {
    query: 'note:"' + model + '" PalaceId:' + entry.id,
  });
  if (matches.length > 1)
    throw new Error(
      "Multiple Anki notes match this phrase. Resolve the duplicate and retry.",
    );
  if (matches.length) {
    await rpc("updateNoteFields", {
      note: { id: matches[0], fields: cmdFields },
    });
    return matches[0];
  }
  return await rpc("addNote", {
    note: {
      deckName: deck,
      modelName: model,
      fields: cmdFields,
      tags: ["palace_french"],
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
