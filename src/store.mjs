import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export class InputError extends Error {}

export function clean(value, limit = 2000) {
  return typeof value === "string"
    ? value.normalize("NFC").trim().slice(0, limit)
    : "";
}
export function key(value) {
  return clean(value)
    .toLocaleLowerCase("fr")
    .replace(/[’‘]/gu, "'")
    .replace(/\s+/gu, " ")
    .replace(/[.!?…]+$/u, "")
    .trim();
}
function sourceOf(source, french) {
  const src = source ?? {};
  let url = "";
  try {
    const parsed = new URL(src.url);
    if (
      ["https:", "http:"].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password
    ) {
      // Video IDs are useful. Signed URLs, session parameters and fragments do not belong in notes.
      const videoId = /^(?:(?:www|m|music)\.)?youtube\.com$/iu.test(
        parsed.hostname,
      )
        ? parsed.searchParams.get("v")
        : null;
      parsed.search = "";
      parsed.hash = "";
      if (videoId && /^[\w-]{1,64}$/u.test(videoId))
        parsed.searchParams.set("v", videoId);
      url = parsed.href.slice(0, 3000);
    }
  } catch {}
  return {
    title: clean(src.title, 250) || "Phrase capture",
    line: clean(src.line) || french,
    url,
    at:
      Number.isFinite(src.at) && src.at >= 0
        ? Math.round(src.at * 1000) / 1000
        : null,
  };
}

// A card category becomes an Anki subdeck: up to three "::" segments of letters, digits, spaces and hyphens.
export function validCategory(value) {
  const text = clean(value, 200);
  const segments = text.split("::").map((x) => x.trim());
  return text.length <= 60 &&
    segments.length <= 3 &&
    segments.every((x) => /^[\p{L}\p{N} -]+$/u.test(x))
    ? segments.join("::")
    : "";
}
// Where an entry's meaning came from. The server decides which of these a client may claim.
export const MEANING_SOURCES = ["you", "catalogue", "google", "model"];
const placeholderPrompt = (e) =>
  !e.prompt || e.prompt === e.meaning || e.prompt.startsWith("How would you say");
const pending = () => ({ status: "pending", ref: "", error: "" });
export function openCollection(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS phrases (id TEXT PRIMARY KEY, identity TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS imports (id TEXT PRIMARY KEY, hash TEXT NOT NULL, issues TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  const byId = db.prepare("SELECT data FROM phrases WHERE id=?");
  const byIdentity = db.prepare("SELECT data FROM phrases WHERE identity=?");
  const decode = (row) => (row ? JSON.parse(row.data) : null);
  const update = (e) =>
    db
      .prepare("UPDATE phrases SET data=? WHERE id=?")
      .run(JSON.stringify(e), e.id);
  const store = {
    get(id) {
      return decode(byId.get(id));
    },
    list() {
      return db
        .prepare("SELECT data FROM phrases ORDER BY rowid DESC")
        .all()
        .map(decode);
    },
    matching(text) {
      return store.list().filter((e) => key(e.french) === key(text));
    },
    save(input) {
      const french = clean(input.french),
        meaning = clean(input.meaning);
      if (!key(french) || !key(meaning))
        throw new InputError("Include the French and its meaning.");
      const identity = JSON.stringify([key(french), key(meaning)]);
      const source = sourceOf(input.source, french);
      const previous = decode(byIdentity.get(identity));
      if (previous) {
        if (
          previous.examples.some(
            (e) => JSON.stringify(e) === JSON.stringify(source),
          )
        )
          return previous;
        previous.examples.push(source);
        previous.version++;
        for (const target of ["anki", "palace"])
          previous.sync[target].status = "pending";
        update(previous);
        return previous;
      }
      const prompt = clean(input.prompt) || meaning;
      const scenarioFr = clean(input.scenarioFr),
        example = clean(input.example),
        context = clean(input.context);
      const entry = {
        id: randomUUID(),
        french,
        meaning,
        prompt,
        context,
        scenarioFr,
        example,
        readAloud: input.readAloud === true,
        category: validCategory(input.category),
        // A hand-written pack entry already has everything the model would write.
        // Read-aloud notes (sounds) have no situation by design, so notes and an example are enough.
        ...((!placeholderPrompt({ prompt, meaning }) && scenarioFr && example && context) ||
        (input.readAloud === true && example && context)
          ? { enrichedWith: "pack" }
          : {}),
        variants: Array.isArray(input.variants)
          ? input.variants
              .map((x) => clean(x, 250))
              .filter(Boolean)
              .slice(0, 12)
          : [],
        meaningFrom: MEANING_SOURCES.includes(input.meaningFrom)
          ? input.meaningFrom
          : "you",
        scope: input.scope === "line" ? "line" : "expression",
        examples: [source],
        createdAt: new Date().toISOString(),
        version: 1,
        sync: { anki: pending(), palace: pending() },
      };
      db.prepare("INSERT INTO phrases VALUES (?,?,?)").run(
        entry.id,
        identity,
        JSON.stringify(entry),
      );
      return entry;
    },
    // The id stays fixed, so Anki and the Palace update the same note and quote.
    edit(id, input) {
      const current = store.get(id);
      if (!current) throw new InputError("This expression could not be found.");
      const french = clean(input.french) || current.french,
        meaning = clean(input.meaning) || current.meaning;
      if (!key(french) || !key(meaning))
        throw new InputError("Include the French and its meaning.");
      const identity = JSON.stringify([key(french), key(meaning)]);
      const other = decode(byIdentity.get(identity));
      if (other && other.id !== id)
        throw new InputError(
          "Another saved expression already has this French and meaning.",
        );
      Object.assign(current, {
        french,
        meaning,
        prompt: clean(input.prompt) || meaning,
        context: clean(input.context),
        ...Object.fromEntries(
          ["scenarioFr", "example"]
            .filter((k) => typeof input[k] === "string")
            .map((k) => [k, clean(input[k])]),
        ),
        ...(typeof input.readAloud === "boolean" ? { readAloud: input.readAloud } : {}),
        ...(validCategory(input.category) ? { category: validCategory(input.category) } : {}),
        variants: Array.isArray(input.variants)
          ? input.variants
              .map((x) => clean(x, 250))
              .filter(Boolean)
              .slice(0, 12)
          : current.variants,
        enrichedWith: "manual",
        meaningFrom: "manual",
        version: current.version + 1,
      });
      for (const target of ["anki", "palace"])
        current.sync[target].status = "pending";
      db.prepare("UPDATE phrases SET identity=?, data=? WHERE id=?").run(
        identity,
        JSON.stringify(current),
        id,
      );
      return current;
    },
    // Model-written context, prompt and variants. Never touches french or meaning, never overwrites
    // an edited entry, and fills rather than replaces what the entry already has.
    enrich(id, input, choice) {
      const current = store.get(id);
      if (!current || current.enrichedWith) return null;
      const prompt = clean(input.prompt);
      const placeholder = placeholderPrompt(current);
      Object.assign(current, {
        context: current.context || clean(input.context),
        scenarioFr: current.scenarioFr || clean(input.scenarioFr),
        example: current.example || clean(input.example),
        prompt: placeholder && prompt ? prompt : current.prompt,
        variants: [
          ...new Map(
            [...current.variants, ...(input.variants ?? [])]
              .map((x) => clean(x, 250))
              .filter(Boolean)
              .map((x) => [key(x), x]),
          ).values(),
        ].slice(0, 12),
        enrichedWith: choice,
        version: current.version + 1,
      });
      for (const target of ["anki", "palace"])
        current.sync[target].status = "pending";
      update(current);
      return current;
    },
    // The model's check of a Google meaning. Identity is recomputed; a collision with another
    // entry leaves the entry untouched and returns null so the caller counts it as a failed attempt.
    checkMeaning(id, input) {
      const current = store.get(id);
      if (!current || current.meaningFrom !== "google") return null;
      const meaning = clean(input) || current.meaning;
      const identity = JSON.stringify([key(current.french), key(meaning)]);
      const other = decode(byIdentity.get(identity));
      if (other && other.id !== id) return null;
      const changed = key(meaning) !== key(current.meaning);
      if (changed) {
        if (placeholderPrompt(current))
          current.prompt = current.prompt.startsWith("How would you say")
            ? "How would you say \"" + meaning + "\" in French?"
            : meaning;
        current.meaning = meaning;
        current.version++;
        for (const target of ["anki", "palace"])
          current.sync[target].status = "pending";
      }
      current.meaningFrom = "model-checked";
      db.prepare("UPDATE phrases SET identity=?, data=? WHERE id=?").run(
        identity,
        JSON.stringify(current),
        id,
      );
      return current;
    },
    // Counts a failed model check so a Google meaning is not held back for ever.
    failCheck(id) {
      const current = store.get(id);
      if (!current) return;
      current.checks = (current.checks ?? 0) + 1;
      update(current);
    },
    settings() {
      const row = db
        .prepare("SELECT value FROM settings WHERE key=?")
        .get("connections");
      return row ? JSON.parse(row.value) : {};
    },
    saveSettings(value) {
      db.prepare("INSERT OR REPLACE INTO settings VALUES (?,?)").run(
        "connections",
        JSON.stringify(value),
      );
    },
    mark(snapshot, target, status, error = "", ref = "") {
      const current = store.get(snapshot.id);
      if (!current) return;
      current.sync[target] = {
        status: current.version === snapshot.version ? status : "pending",
        error: clean(error, 300),
        ref: ref || current.sync[target].ref,
      };
      update(current);
    },
    token() {
      db.prepare("INSERT OR IGNORE INTO settings VALUES (?,?)").run(
        "extensionToken",
        randomUUID() + randomUUID(),
      );
      return db
        .prepare("SELECT value FROM settings WHERE key=?")
        .get("extensionToken").value;
    },
    imported(id, hash) {
      return (
        db.prepare("SELECT hash FROM imports WHERE id=?").get(id)?.hash === hash
      );
    },
    remember(id, hash, issues) {
      db.prepare("INSERT OR REPLACE INTO imports VALUES (?,?,?)").run(
        id,
        hash,
        JSON.stringify(issues),
      );
    },
    importIssues() {
      return db
        .prepare("SELECT id,issues FROM imports WHERE issues != ?")
        .all("[]")
        .map((r) => ({ id: r.id, issues: JSON.parse(r.issues) }));
    },
    close() {
      db.close();
    },
  };
  return store;
}
