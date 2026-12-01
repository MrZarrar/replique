import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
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
} from "./integrations.mjs";
import { localTutor } from "./enrichment.mjs";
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

export function createService({ dbPath, anki, palace, tutor, deck } = {}) {
  if (!dbPath) dbPath = join(homedir(), ".palace-french", "collection.sqlite");
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const store = openCollection(dbPath),
    pairingToken = store.token();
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
        issues.push(
          "Local tutor unavailable. Add an English meaning to unresolved lines.",
        );
      }
    }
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

  async function reconcile() {
    lastImportError = "";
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
    for (const entry of store.list()) {
      for (const [target, client, send] of [
        ["palace", palace, syncPalace],
        ["anki", anki, syncAnki],
      ]) {
        if (!client || entry.sync[target].status === "synced") continue;
        try {
          const ref = await send(entry, client, deck);
          store.mark(entry, target, "synced", "", String(ref));
        } catch (error) {
          store.mark(entry, target, "failed", error.message);
        }
      }
    }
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
    if (tutor) {
      try {
        const [value] = await tutor(
          'Explain the selected French in this subtitle. Preserve the selected wording. Return {"items":[one item]}.',
          { selected: text, subtitle: line },
        );
        if (value) result = { ...result, ...value, french: clean(text) };
      } catch {
        /* The dictionary and previous captures remain available. */
      }
    }
    if (!result.meaning && previous.length === 1) {
      const { meaning, context, prompt, variants } = previous[0];
      result = { ...result, meaning, context, prompt, variants };
    }
    return {
      ...result,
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
      if (anki || palace) {
        schedule();
        timer = setInterval(schedule, 60000);
        timer.unref();
      }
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
  const app = createService({
    dbPath: env.PALACE_DATA_PATH,
    anki: env.PALACE_ANKI_URL
      ? ankiClient(env.PALACE_ANKI_URL, env.PALACE_ANKI_KEY)
      : null,
    deck: env.PALACE_ANKI_DECK,
    palace:
      env.PALACE_NOCTIS_URL && env.PALACE_NOCTIS_TOKEN
        ? palaceClient(env.PALACE_NOCTIS_URL, env.PALACE_NOCTIS_TOKEN)
        : null,
    tutor:
      env.PALACE_MODEL_URL && env.PALACE_MODEL_NAME
        ? localTutor(env.PALACE_MODEL_URL, env.PALACE_MODEL_NAME)
        : null,
  });
  await app.listen(Number(env.PORT || 43117));
  console.log("Palace French is ready at " + app.url);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      void app.close();
    });
}
