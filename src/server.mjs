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
  lookup: "PALACE_LOOKUP",
  translateKey: "PALACE_TRANSLATE_KEY",
};
const secretFields = new Set(["noctisToken", "ankiKey", "translateKey"]);
// Settings Noctis may change remotely, and the values each one accepts.
const remoteFields = ["tutor", "lookup", "deck"];
const accepts = (name, value) =>
  !!value &&
  (name === "tutor"
    ? isTutorChoice(value)
    : name === "lookup"
      ? ["google", "tutor"].includes(value)
      : true);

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
    lookup: values.lookup === "tutor" ? "tutor" : "google",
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
  env = {},
  launchAnki,
} = {}) {
  if (!dbPath) dbPath = join(homedir(), ".palace-french", "collection.sqlite");
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const store = openCollection(dbPath),
    pairingToken = store.token();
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
  function effective(saved = store.settings()) {
    const values = Object.fromEntries(
      Object.keys(connectionFields).map((name) => [name, pick(name, saved).value]),
    );
    values.tutor ||= values.modelUrl && values.modelName ? "local" : "off";
    values.lookup ||= "google";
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
  let { anki, palace, tutor, lookup, translate, deck } = {
    ...connect(effective()),
    ...overrides,
  };
  function describeSettings() {
    const saved = store.settings(),
      shown = effective(saved);
    return Object.fromEntries(
      Object.keys(connectionFields).map((name) => {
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
    );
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
    const next = { ...connect(effective(saved)), ...overrides };
    store.saveSettings(saved);
    ({ anki, palace, tutor, lookup, translate, deck } = next);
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
  async function capture(text, source = { title: "Phrase notes" }) {
    if (typeof text !== "string" || !text.trim())
      throw new InputError("Paste one or more phrases.");
    let { items, issues } = parseDump(text);
    let tutorFailed = false;
    if (
      tutor &&
      (issues.length || !items.length || items.some((x) => !x.meaning))
    ) {
      try {
        const generated = await tutor(
          'Extract each intended expression from the notes, translating English-only intentions into natural conversational French. Return {"items":[...]}.',
          { notes: text },
        );
        const resolved = items.filter((item) => item.meaning);
        const resolvedKeys = new Set(resolved.map((item) => key(item.french)));
        const additions = generated.filter(
          (item) => !resolvedKeys.has(key(item.french)),
        );
        if (additions.length) {
          const addedKeys = new Set(additions.map((item) => key(item.french)));
          items = [
            ...resolved,
            ...additions,
            ...items.filter(
              (item) => !item.meaning && !addedKeys.has(key(item.french)),
            ),
          ];
          if (!resolved.length && !items.some((item) => !item.meaning))
            issues = [];
        }
      } catch {
        tutorFailed = true;
      }
    }
    // Lines still without a meaning (no tutor, or it failed) go to Google Translate.
    const missing = items.filter((item) => !item.meaning).slice(0, 30);
    await Promise.allSettled(
      missing.map(async (item) => {
        const { meaning } = await translate(item.french);
        if (meaning && key(meaning) !== key(item.french)) {
          item.meaning = meaning;
          item.prompt = 'How would you say "' + meaning + '" in French?';
        }
      }),
    );
    if (tutorFailed && items.some((item) => !item.meaning))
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
    const view = () => JSON.stringify(remoteFields.map((n) => effective()[n]));
    const before = view();
    remote = next;
    if (view() !== before)
      ({ anki, palace, tutor, lookup, translate, deck } = {
        ...connect(effective()),
        ...overrides,
        palace,
      });
  }
  // Ask the model to fill context, recall prompt and variants for entries it has not seen.
  async function enrichEntries() {
    const choice = effective().tutor;
    let failures = 0;
    for (const entry of store
      .list()
      .filter((e) => !e.enrichedWith)
      .slice(0, 10)) {
      if (closed || failures >= 3) break;
      try {
        const [item] = await tutor(
          "Keep the given French and its meaning exactly. Write short usage context or register, a recall prompt that elicits the French without revealing it, and up to 6 variants with meanings. Return {\"items\":[one item]}.",
          {
            french: entry.french,
            meaning: entry.meaning,
            examples: entry.examples.slice(0, 3).map((e) => e.line),
          },
        );
        if (item) store.enrich(entry.id, item, choice);
      } catch {
        failures++;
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
        lookup: choices.lookup,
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
    if (tutor) await enrichEntries();
    if (anki && store.list().some((e) => e.sync.anki.status !== "synced"))
      await ensureAnki();
    let ankiAdded = 0;
    for (const entry of store.list()) {
      for (const [target, client, send] of [
        ["palace", palace, syncPalace],
        ["anki", anki, syncAnki],
      ]) {
        if (!client || entry.sync[target].status === "synced") continue;
        try {
          const ref = await send(entry, client, deck);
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
  async function explain(text, line) {
    if (!clean(text)) throw new InputError("Select an expression to look up.");
    let result = explainFrench(text, line);
    const previous = store.matching(text);
    let lineMeaning = "",
      alternatives = [];
    if (lookup === "tutor" && tutor) {
      try {
        const [value] = await tutor(
          'Explain the selected French in this subtitle. Preserve the selected wording. Return {"items":[one item]}.',
          { selected: text, subtitle: line },
        );
        if (value) result = { ...result, ...value, french: clean(text) };
      } catch {
        /* The dictionary and previous captures remain available. */
      }
    } else if (lookup === "google") {
      const whole = clean(line) && key(line) !== key(text);
      const [picked, full] = await Promise.all([
        translate(text).catch(() => null),
        whole ? translate(line).catch(() => null) : null,
      ]);
      if (!result.meaning && picked?.meaning) result.meaning = picked.meaning;
      alternatives = picked?.alternatives ?? [];
      lineMeaning = full?.meaning ?? "";
    }
    if (!result.meaning && previous.length === 1) {
      const { meaning, context, prompt, variants } = previous[0];
      result = { ...result, meaning, context, prompt, variants };
    }
    return {
      ...result,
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
        !["GET /api/health", "POST /api/explain", "POST /api/entries"].includes(
          req.method + " " + path,
        )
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
