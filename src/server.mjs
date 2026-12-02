import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openCollection, clean, key, InputError } from "./store.mjs";
import {
  syncAnki,
  syncPalace,
  ankiClient,
  palaceClient,
  visitImports,
  readRemoteSettings,
  publishStatus,
} from "./integrations.mjs";
import { makeTutor, isTutorChoice, TUTOR_CHOICES } from "./enrichment.mjs";
import { translate as googleTranslate } from "./translate.mjs";
import { speak as googleSpeak } from "./speech.mjs";
import { explainFrench, parseDump } from "./french.mjs";

const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/app.js", ["app.js", "application/javascript"]],
  ["/style.css", ["style.css", "text/css"]],
]);
const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const maxInput = 64 * 1024;
const apiError = (status, message) =>
  Object.assign(new Error(message), { status });
async function bodyOf(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    throw apiError(415, "Send JSON.");
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxInput)
      throw apiError(413, "Split this capture into smaller batches.");
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  throw new InputError("Invalid JSON object.");
}

// Connection settings: an environment variable wins over the value saved in the app.
const connectionFields = {
  noctisUrl: "PALACE_NOCTIS_URL",
  noctisToken: "PALACE_NOCTIS_TOKEN",
  ankiUrl: "PALACE_ANKI_URL",
  ankiKey: "PALACE_ANKI_KEY",
  deck: "PALACE_ANKI_DECK",
  modelUrl: "PALACE_MODEL_URL",
  modelName: "PALACE_MODEL_NAME",
  tutor: "PALACE_TUTOR",
  translateKey: "PALACE_TRANSLATE_KEY",
};
const secretFields = new Set(["noctisToken", "ankiKey", "translateKey"]);
// Settings Noctis may change remotely, and the values each one accepts.
const remoteFields = ["tutor", "deck"];
const accepts = (name, value) =>
  !!value && (name === "tutor" ? isTutorChoice(value) : true);

// What the model is used for. Google answers first; each switch lets the model add something.
const USES = ["context", "notes", "check", "cards"];
const allUses = () => Object.fromEntries(USES.map((name) => [name, true]));
// An object of booleans (saved or from Noctis) or a comma list such as "context,check" or "none".
// Null when the value says nothing usable. Missing names in an object count as on.
function parseUses(value) {
  if (typeof value === "string") {
    const words = value.toLowerCase().split(/[\s,]+/u).filter(Boolean);
    if (!words.length) return null;
    if (words.includes("none") && words.length === 1)
      return Object.fromEntries(USES.map((name) => [name, false]));
    if (!words.some((word) => USES.includes(word))) return null;
    return Object.fromEntries(USES.map((name) => [name, words.includes(name)]));
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (!USES.some((name) => typeof value[name] === "boolean")) return null;
  return Object.fromEntries(
    USES.map((name) => [name, value[name] !== false]),
  );
}

export function connect(values) {
  for (const [name, label] of [
    ["noctisUrl", "The Noctis address"],
    ["ankiUrl", "The AnkiConnect address"],
  ]) {
    if (!values[name]) continue;
    let url;
    try {
      url = new URL(values[name]);
    } catch {}
    if (!url || !["http:", "https:"].includes(url.protocol))
      throw new InputError(label + " needs an http or https address.");
  }
  let tutor = null;
  try {
    tutor = makeTutor(values.tutor, values);
  } catch (e) {
    throw new InputError(e.message);
  }
  return {
    anki: values.ankiUrl ? ankiClient(values.ankiUrl, values.ankiKey) : null,
    palace:
      values.noctisUrl && values.noctisToken
        ? palaceClient(values.noctisUrl, values.noctisToken)
        : null,
    tutor,
    uses: values.uses ?? allUses(),
    translate: (text) => googleTranslate(text, { apiKey: values.translateKey }),
    deck: values.deck || undefined,
  };
}

export function createService({
  dbPath,
  anki: ankiOverride,
  palace: palaceOverride,
  tutor: tutorOverride,
  translate: translateOverride,
  deck: deckOverride,
  speak: speakOverride,
  env = {},
  launchAnki,
} = {}) {
  if (!dbPath) dbPath = join(homedir(), ".palace-french", "collection.sqlite");
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const store = openCollection(dbPath),
    pairingToken = store.token();
  // Card audio comes from Google's free TTS. An injected Anki stands in for a test, so it gets no audio.
  const speak = speakOverride !== undefined ? speakOverride : ankiOverride ? null : googleSpeak;
  const fromEnv = (name) => clean(env[connectionFields[name]] ?? "", 4000);
  // Settings Noctis last published. Environment wins over Noctis, Noctis wins over the saved value.
  let remote = {};
  function pick(name, saved) {
    const fromEnvironment = fromEnv(name);
    if (accepts(name, fromEnvironment))
      return { value: fromEnvironment, source: "env" };
    if (remote[name]) return { value: remote[name], source: "noctis" };
    const local = clean(saved[name] ?? "", 4000);
    return { value: accepts(name, local) ? local : "", source: "local" };
  }
  // Same precedence for the model uses: environment, then Noctis, then the saved value.
  function pickUses(saved) {
    const fromEnvironment = parseUses(env.PALACE_MODEL_USES);
    if (fromEnvironment) return { value: fromEnvironment, source: "env" };
    if (remote.uses) return { value: remote.uses, source: "noctis" };
    const local = parseUses(saved.uses);
    return { value: local ?? allUses(), source: "local", set: !!local };
  }
  function effective(saved = store.settings()) {
    const values = Object.fromEntries(
      Object.keys(connectionFields).map((name) => [name, pick(name, saved).value]),
    );
    values.tutor ||= values.modelUrl && values.modelName ? "local" : "off";
    values.uses = pickUses(saved).value;
    return values;
  }
  // Clients passed in directly (tests and fixtures) take precedence over settings.
  const overrides = Object.fromEntries(
    Object.entries({
      anki: ankiOverride,
      palace: palaceOverride,
      tutor: tutorOverride,
      translate: translateOverride,
      deck: deckOverride,
    }).filter(([, value]) => value !== undefined),
  );
  let { anki, palace, tutor, uses, translate, deck } = {
    ...connect(effective()),
    ...overrides,
  };
  function describeSettings() {
    const saved = store.settings(),
      shown = effective(saved);
    const picked = pickUses(saved);
    return Object.fromEntries([
      ...Object.keys(connectionFields).map((name) => {
        const { value: picked, source } = pick(name, saved);
        const locked = source !== "local";
        const value = locked || secretFields.has(name) ? picked : shown[name];
        return [
          name,
          secretFields.has(name)
            ? { set: !!value, locked, ...(locked && { source }) }
            : { value, locked, ...(locked && { source }) },
        ];
      }),
      [
        "uses",
        {
          value: picked.value,
          locked: picked.source !== "local",
          ...(picked.source !== "local" && { source: picked.source }),
        },
      ],
    ]);
  }
  async function updateSettings(body) {
    const saved = { ...store.settings() };
    const clear = Array.isArray(body.clear) ? body.clear : [];
    for (const name of Object.keys(connectionFields)) {
      if (pick(name, saved).source !== "local") continue;
      const value = clean(body[name] ?? "", 4000);
      if (value && !secretFields.has(name) && !accepts(name, value))
        throw new InputError("Choose one of the listed options for " + name + ".");
      if (secretFields.has(name)) {
        if (clear.includes(name)) delete saved[name];
        else if (value) saved[name] = value;
      } else if (typeof body[name] === "string") {
        if (value) saved[name] = value;
        else delete saved[name];
      }
    }
    // A legacy "lookup" value is ignored: Google always answers first now.
    const wanted = parseUses(body.uses);
    if (wanted && pickUses(saved).source === "local") saved.uses = wanted;
    const next = { ...connect(effective(saved)), ...overrides };
    store.saveSettings(saved);
    ({ anki, palace, tutor, uses, translate, deck } = next);
    for (const entry of store.list())
      for (const target of ["anki", "palace"])
        if (entry.sync[target].status === "failed")
          store.mark(entry, target, "pending", entry.sync[target].error);
    schedule();
    return {
      settings: describeSettings(),
      choices: TUTOR_CHOICES,
      checks: await checkConnections(),
    };
  }
  const check = async (client, probe) => {
    if (!client) return "off";
    try {
      await probe(client);
      return "connected";
    } catch (e) {
      return "error: " + clean(e.message, 200);
    }
  };
  async function checkConnections() {
    return {
      anki: await check(anki, (rpc) => rpc("version", {})),
      palace: await check(palace, (api) =>
        api("GET", "/palace/entries?limit=1"),
      ),
      tutor: tutor ? "configured" : "off",
    };
  }
  const token = randomBytes(32).toString("hex");
  let running = null,
    timer,
    closed = false,
    dirty = false,
    lastImportError = "";
  // Rough notes: your own "= meaning", then the catalogue, then Google for each remaining line.
  // The model only sees what is still unresolved, plus lines that look like an English intention.
  async function capture(text, source = { title: "Phrase notes" }) {
    if (typeof text !== "string" || !text.trim())
      throw new InputError("Paste one or more phrases.");
    let { items, issues, intentions } = parseDump(text);
    const unresolved = () => items.filter((item) => !item.meaning);
    const googled = async (item) => {
      const { meaning } = await translate(item.french);
      if (meaning && key(meaning) !== key(item.french)) {
        item.meaning = meaning;
        item.meaningFrom = "google";
        item.prompt = 'How would you say "' + meaning + '" in French?';
      }
    };
    await Promise.allSettled(unresolved().slice(0, 30).map(googled));
    let tutorFailed = false;
    if (tutor && uses.notes && (unresolved().length || intentions.length)) {
      try {
        const generated = await tutor(
          'Extract each intended expression from the notes, translating English-only intentions into natural conversational French. Return {"items":[...]}.',
          {
            notes: [
              ...unresolved().map((item) => item.french),
              ...intentions.map((x) => x.text),
            ].join("\n"),
          },
        );
        const waiting = new Map(unresolved().map((x) => [key(x.french), x]));
        const taken = new Set(items.map((x) => key(x.french)));
        const added = [];
        for (const g of generated) {
          const item = waiting.get(key(g.french));
          if (item)
            Object.assign(item, {
              meaning: g.meaning,
              context: item.context || g.context,
              prompt: g.prompt || item.prompt,
              variants: [
                ...new Map(
                  [...item.variants, ...(g.variants ?? [])].map((v) => [key(v), v]),
                ).values(),
              ],
              meaningFrom: "model",
            });
          else if (!taken.has(key(g.french)))
            added.push({ ...g, meaningFrom: "model" });
        }
        items = [...items, ...added];
        // The model took the English lines. Keep their issues only when it gave nothing back.
        if (generated.length) {
          const handled = new Set(intentions.map((x) => x.issue));
          issues = issues.filter((issue) => !handled.has(issue));
        }
      } catch {
        tutorFailed = true;
      }
    }
    if (tutorFailed && unresolved().length)
      issues.push(
        "The model is unavailable. Add an English meaning to unresolved lines.",
      );
    const entries = [];
    for (const item of items) {
      if (!item.meaning) {
        issues.push("Add a meaning for “" + item.french + "”.");
        continue;
      }
      entries.push(
        store.save({
          ...item,
          source: {
            ...source,
            ...item.source,
            line: item.source?.line || item.french,
          },
        }),
      );
    }
    return { entries, issues };
  }

  // Pull the settings Noctis published. Rebuild the clients only when an effective value changes.
  async function refreshRemote() {
    if (!palace) {
      remote = {};
      return;
    }
    let data;
    try {
      data = await readRemoteSettings(palace);
    } catch {
      return; // Keep the last known values while the Palace is unreachable.
    }
    const next = {};
    for (const name of remoteFields) {
      const value = clean(data?.[name] ?? "", 200);
      if (accepts(name, value)) next[name] = value;
    }
    const wanted = parseUses(data?.uses);
    if (wanted && typeof data.uses === "object") next.uses = wanted;
    const view = () =>
      JSON.stringify([...remoteFields.map((n) => effective()[n]), effective().uses]);
    const before = view();
    remote = next;
    if (view() !== before)
      ({ anki, palace, tutor, uses, translate, deck } = {
        ...connect(effective()),
        ...overrides,
        palace,
      });
  }
  // A Google-made meaning waits for the model's check before it becomes an Anki card. After three
  // failed checks it goes out anyway, so an unreachable model cannot hold cards for ever.
  const awaitingCheck = (e) =>
    !!tutor && uses.check && e.meaningFrom === "google" && (e.checks ?? 0) < 3;
  // The model checks Google's meaning and writes usage, recall prompt and variants, as switched on.
  async function enrichEntries() {
    if (!tutor || !(uses.check || uses.cards)) return;
    const choice = effective().tutor;
    let failures = 0;
    const todo = store
      .list()
      .filter((e) => awaitingCheck(e) || (uses.cards && !e.enrichedWith))
      .slice(0, 10);
    for (const entry of todo) {
      if (closed || failures >= 3) break;
      const check = awaitingCheck(entry);
      const cards = uses.cards && !entry.enrichedWith;
      try {
        const [item] = await tutor(
          [
            check
              ? "The English meaning below came from machine translation and may be wrong or too literal. Give the natural English meaning of the French in context. Keep the French exactly."
              : "Keep the given French and its meaning exactly.",
            cards
              ? 'Write a scenario card for it. prompt: the English scenario, one or two sentences in the second person, a concrete situation that names who you are talking to and the feeling or intent, never containing or translating the French words (for example "Your cousin texts that she passed her driving test. You are genuinely thrilled for her."). scenarioFr: the same situation in simple everyday French at A2 level, also without the target phrase. context: notes on register, when native speakers use it, and one pronunciation tip where the spelling misleads (silent letters, liaison). example: one natural French sentence using it. variants: up to 6 related French expressions with meanings. Return {"items":[one item]}.'
              : 'Return {"items":[one item]} with the French and its meaning.',
          ].join(" "),
          {
            french: entry.french,
            meaning: entry.meaning,
            examples: entry.examples.slice(0, 3).map((e) => e.line),
          },
        );
        if (!item) throw new Error("The model returned nothing.");
        const checked = !check || store.checkMeaning(entry.id, item.meaning);
        if (cards) store.enrich(entry.id, item, choice);
        if (!checked) throw new Error("The corrected meaning is already saved.");
      } catch {
        failures++;
        if (check) store.failCheck(entry.id);
      }
    }
  }
  async function publishHealth() {
    const configured = ["palace", "anki"].filter((t) => ({ palace, anki })[t]);
    const entries = store.list();
    const count = (status) =>
      entries.filter((e) => configured.some((t) => e.sync[t].status === status))
        .length;
    const choices = effective();
    try {
      await publishStatus(palace, {
        tutor: choices.tutor,
        uses: choices.uses,
        deck: deck || "Réplique",
        anki: await check(anki, (rpc) => rpc("version", {})),
        entries: entries.length,
        pending: count("pending"),
        failed: count("failed"),
        unresolved: store.importIssues().length,
      });
    } catch {
      /* Health is best effort and must not stall sync. */
    }
  }
  // Anki only takes cards while it is open, so start it when cards are waiting.
  // One attempt per five minutes: a profile picker or a missing add-on must not
  // turn into a loop of new windows.
  let lastLaunch = 0;
  async function ensureAnki() {
    try {
      await anki("version", {});
      return true;
    } catch {}
    if (!launchAnki || Date.now() - lastLaunch < 5 * 60000) return false;
    lastLaunch = Date.now();
    try {
      launchAnki();
    } catch {
      return false;
    }
    for (let waited = 0; waited < 60000 && !closed; waited += 2000) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        await anki("version", {});
        return true;
      } catch {}
    }
    return false;
  }
  async function reconcile() {
    lastImportError = "";
    await refreshRemote();
    if (palace)
      try {
        await visitImports(palace, async (e) => {
          if (store.imported(e.id, e.contentHash)) return;
          const result = await capture(e.body, {
            title: e.title || "Thought Palace",
          });
          store.remember(e.id, e.contentHash, result.issues);
        });
      } catch (e) {
        lastImportError = e.message;
      }
    await enrichEntries();
    if (
      anki &&
      store
        .list()
        .some((e) => e.sync.anki.status !== "synced" && !awaitingCheck(e))
    )
      await ensureAnki();
    let ankiAdded = 0;
    for (const entry of store.list()) {
      for (const [target, client, send] of [
        ["palace", palace, syncPalace],
        ["anki", anki, syncAnki],
      ]) {
        if (!client || entry.sync[target].status === "synced") continue;
        if (target === "anki" && awaitingCheck(entry)) continue;
        try {
          const ref = await send(entry, client, deck, speak);
          store.mark(entry, target, "synced", "", String(ref));
          if (target === "anki") ankiAdded++;
        } catch (error) {
          store.mark(entry, target, "failed", error.message);
        }
      }
    }
    // Push new cards to AnkiWeb so AnkiMobile has them. Without an AnkiWeb login this fails harmlessly.
    if (ankiAdded)
      try {
        await anki("sync", {});
      } catch {}
    if (palace) await publishHealth();
  }
  function sync() {
    dirty = true;
    if (!running)
      running = (async () => {
        do {
          dirty = false;
          await reconcile();
        } while (dirty && !closed);
      })().finally(() => {
        running = null;
      });
    return running;
  }
  function schedule() {
    if (anki || palace)
      void sync().catch(() => {
        lastImportError = "Synchronisation interrupted.";
      });
  }
  const contextTask =
    'Explain the selected French as used in this scene. Preserve the selected wording. Return {"items":[one item]}.';
  // Google answers fast. The model is asked only when Google adds nothing and "context" is on,
  // or when the learner presses Explain in context (`scene` is set then).
  async function explain(text, line, scene = null) {
    if (!clean(text)) throw new InputError("Select an expression to look up.");
    let result = explainFrench(text, line);
    let meaningFrom = result.meaning ? "catalogue" : "";
    const previous = store.matching(text);
    const whole = clean(line) && key(line) !== key(text);
    const ask = () =>
      tutor(contextTask, {
        selected: text,
        subtitle: line,
        before: scene?.before ?? "",
        after: scene?.after ?? "",
        title: scene?.title ?? "",
      });
    const [picked, full, asked] = await Promise.all([
      translate(text).catch(() => null),
      whole ? translate(line).catch(() => null) : null,
      scene ? ask().catch(() => null) : null,
    ]);
    if (scene && !asked?.[0])
      throw apiError(502, "The model could not explain this line. Try again.");
    // A Google answer equal to the selection is an echo, not a meaning.
    const google =
      picked?.meaning && key(picked.meaning) !== key(text) ? picked.meaning : "";
    if (!result.meaning && google) {
      result.meaning = google;
      meaningFrom = "google";
    }
    const alternatives = picked?.alternatives ?? [],
      lineMeaning = full?.meaning ?? "";
    if (!result.meaning && previous.length === 1) {
      const { meaning, context, prompt, variants } = previous[0];
      result = { ...result, meaning, context, prompt, variants };
      meaningFrom = previous[0].meaningFrom ?? "you";
    }
    let value = asked?.[0];
    if (!scene && !result.meaning && tutor && uses.context)
      value = (await ask().catch(() => null))?.[0];
    if (value) {
      result = { ...result, ...value, french: clean(text) };
      meaningFrom = "model";
    }
    return {
      ...result,
      meaningFrom,
      lineMeaning,
      alternatives,
      known: previous.some((e) => key(e.meaning) === key(result.meaning)),
      previous: previous.map((e) => ({
        id: e.id,
        meaning: e.meaning,
        example: e.examples[0],
      })),
    };
  }
  const server = createServer(async (req, res) => {
    const json = (status, data) => {
      res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(data));
    };
    try {
      const host = req.headers.host,
        port = server.address().port,
        origin = req.headers.origin;
      if (!["localhost:" + port, "127.0.0.1:" + port].includes(host))
        throw apiError(403, "Use the local application address.");
      const path = new URL(req.url, "http://" + host).pathname;
      const localOrigin = "http://" + host;
      const extension =
        typeof origin === "string" &&
        /^(?:chrome|moz)-extension:\/\/[\w-]+$/u.test(origin);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      );
      res.setHeader("Referrer-Policy", "no-referrer");
      if (
        origin &&
        origin !== localOrigin &&
        !(extension && path.startsWith("/api/") && path !== "/api/session")
      )
        throw apiError(403, "This origin cannot access the collection.");
      if (extension) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type",
        );
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          return res.end();
        }
      }
      if (req.method === "GET" && assets.has(path)) {
        const [file, type] = assets.get(path);
        const contents = readFileSync(join(publicDir, file));
        res.writeHead(200, { "content-type": type + "; charset=utf-8" });
        return res.end(contents);
      }
      if (path === "/api/session" && req.method === "GET") {
        if (
          ![undefined, "same-origin", "none"].includes(
            req.headers["sec-fetch-site"],
          )
        )
          throw apiError(403, "Open the local app to pair.");
        return json(200, { token, pairingToken });
      }
      if (!path.startsWith("/api/")) throw apiError(404, "Unknown path.");
      const paired = req.headers.authorization === "Bearer " + pairingToken;
      if (!paired && req.headers.authorization !== "Bearer " + token)
        throw apiError(401, "Pair this client in the local app.");
      if (
        paired &&
        ![
          "GET /api/health",
          "POST /api/explain",
          "POST /api/explain/context",
          "POST /api/entries",
        ].includes(req.method + " " + path)
      )
        throw apiError(
          403,
          "This action is available in the local collection.",
        );
      if (req.method === "GET") {
        if (path === "/api/entries")
          return json(200, { entries: store.list() });
        if (path === "/api/health") return json(200, { ok: true });
        if (path === "/api/settings")
          return json(200, {
            settings: describeSettings(),
            choices: TUTOR_CHOICES,
          });
        if (path === "/api/connections")
          return json(200, { checks: await checkConnections() });
        if (path === "/api/status")
          return json(200, {
            anki: !!anki,
            palace: !!palace,
            tutor: !!tutor,
            importError: lastImportError,
            unresolved: store.importIssues(),
          });
      }
      if (req.method === "POST") {
        const body = await bodyOf(req);
        if (path === "/api/entries") {
          let input = body;
          if (body.existingId) {
            const existing = store.get(clean(body.existingId, 100));
            if (!existing)
              throw apiError(404, "This expression could not be found.");
            input = { ...existing, source: body.source };
          }
          // Only a meaning that really came from a lookup may say so; anything else is yours.
          // The extension is paired: its captures are subtitles and it cannot write card fields.
          // Only the local session may send a category, scenario, notes, example or read-aloud flag.
          if (!body.existingId) {
            const { scenario, notes, ...rest } = body;
            input = {
              ...rest,
              meaningFrom: ["catalogue", "google", "model"].includes(
                body.meaningFrom,
              )
                ? body.meaningFrom
                : "you",
              ...(paired
                ? {
                    category: "4 Mined::Subtitles",
                    scenarioFr: "",
                    example: "",
                    readAloud: false,
                  }
                : {
                    prompt: scenario ?? body.prompt,
                    context: notes ?? body.context,
                  }),
            };
          }
          const entry = store.save(input);
          schedule();
          return json(200, { entry });
        }
        if (path === "/api/settings")
          return json(200, await updateSettings(body));
        if (path === "/api/entries/edit") {
          const entry = store.edit(clean(body.id, 100), body);
          schedule();
          return json(200, { entry });
        }
        if (path === "/api/capture") {
          const result = await capture(body.text);
          schedule();
          return json(200, result);
        }
        if (path === "/api/explain")
          return json(200, await explain(clean(body.text), clean(body.line)));
        if (path === "/api/explain/context") {
          if (!tutor)
            throw apiError(403, "Choose a model in Connections to explain in context.");
          if (!uses.context)
            throw apiError(403, "Explaining in context is switched off in Connections.");
          return json(
            200,
            await explain(clean(body.text), clean(body.line), {
              before: clean(body.before, 500),
              after: clean(body.after, 500),
              title: clean(body.title, 500),
            }),
          );
        }
        if (path === "/api/sync") {
          await sync();
          return json(200, {
            entries: store.list(),
            importError: lastImportError,
            unresolved: store.importIssues(),
          });
        }
      }
      throw apiError(404, "Unknown operation.");
    } catch (e) {
      json(e.status || (e instanceof InputError ? 400 : 500), {
        error:
          e.status || e instanceof InputError
            ? e.message
            : "Could not complete this operation.",
      });
    }
  });
  return {
    get url() {
      return "http://127.0.0.1:" + server.address().port;
    },
    async listen(port = 43117) {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", resolve);
      });
      schedule();
      timer = setInterval(schedule, 60000);
      timer.unref();
    },
    async close() {
      closed = true;
      clearInterval(timer);
      await new Promise((r) => server.close(r));
      await running;
      store.close();
    },
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const env = process.env;
  // PALACE_ANKI_PATH points at another Anki install; PALACE_ANKI_PATH=off turns auto-start off.
  const ankiPath =
    env.PALACE_ANKI_PATH ||
    [
      join(env.LOCALAPPDATA || "", "Programs", "Anki", "anki.exe"),
      join(env.ProgramFiles || "", "Anki", "anki.exe"),
    ].find((path) => existsSync(path));
  const app = createService({
    dbPath: env.PALACE_DATA_PATH,
    env,
    ...(ankiPath && ankiPath !== "off" && existsSync(ankiPath)
      ? {
          launchAnki: () =>
            spawn(ankiPath, [], { detached: true, stdio: "ignore" }).unref(),
        }
      : {}),
  });
  await app.listen(Number(env.PORT || 43117));
  console.log("Réplique is ready at " + app.url);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      void app.close();
    });
}
