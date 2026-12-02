import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { makeTutor, TUTOR_CHOICES } from "../src/enrichment.mjs";
import { translate } from "../src/translate.mjs";
import { createService } from "../src/server.mjs";
import { settingsEntryId, statusEntryId } from "../src/integrations.mjs";

const items = {
  items: [
    {
      french: "Ça marche",
      meaning: "That works",
      context: "Casual agreement",
      prompt: "A friend proposes 8 pm. You agree.",
      variants: ["Ça roule", 7],
    },
  ],
};
const fence = "`".repeat(3);

test("makeTutor validates the choice and reads Codex and Claude answers", async () => {
  assert.deepEqual(
    TUTOR_CHOICES.map((c) => c.id),
    [
      "off",
      "local",
      "codex:gpt-6-luna",
      "codex:gpt-6.1-terra",
      "codex:gpt-6.1-sol",
      "claude:claude-sonnet-5-5",
    ],
  );
  assert.equal(makeTutor("off"), null);
  assert.equal(makeTutor("gpt-9"), null);
  assert.equal(makeTutor("local", {}), null);
  assert.equal(
    typeof makeTutor("local", {
      modelUrl: "http://127.0.0.1:1/v1",
      modelName: "m",
    }),
    "function",
  );

  const calls = [];
  const codex = makeTutor("codex:gpt-6.1-terra", {
    find: () => "codex.exe",
    run: async (file, args, options) => {
      calls.push({ file, args, ...options });
      writeFileSync(
        args[args.indexOf("-o") + 1],
        fence + "json\n" + JSON.stringify(items) + "\n" + fence,
      );
      return { code: 0, stdout: "", stderr: "" };
    },
  });
  const [item] = await codex("Explain.", { selected: "ça marche" });
  assert.equal(item.meaning, "That works");
  assert.deepEqual(item.variants, ["Ça roule"]);
  const [call] = calls;
  assert.deepEqual(call.args.slice(0, 4), [
    "exec",
    "--model",
    "gpt-6.1-terra",
    "--skip-git-repo-check",
  ]);
  assert.ok(call.args.includes("read-only") && call.args.at(-1) === "-");
  // Codex gets a private CODEX_HOME with only the sign-in, never the owner's instructions.
  assert.ok(call.args.includes("--ignore-user-config"));
  assert.ok(call.env.CODEX_HOME && call.env.CODEX_HOME !== process.env.CODEX_HOME);
  assert.equal(existsSync(call.env.CODEX_HOME), false);
  assert.match(call.input, /ça marche/);
  assert.equal(existsSync(call.cwd), false);

  let claudeCall;
  const claude = makeTutor("claude:claude-sonnet-5-5", {
    find: () => "claude.exe",
    run: async (file, args, options) => {
      claudeCall = { args, ...options };
      return {
        code: 0,
        stderr: "",
        stdout: JSON.stringify({
          result: "Here you go: " + JSON.stringify(items),
        }),
      };
    },
  });
  assert.equal(
    (await claude("Explain.", { selected: "x" }))[0].french,
    "Ça marche",
  );
  const { args } = claudeCall;
  assert.ok(args.includes("--output-format") && args.includes("json"));
  assert.ok(!args.includes("--bare"));
  assert.deepEqual(args.slice(args.indexOf("--tools"), args.indexOf("--tools") + 2), [
    "--tools",
    "",
  ]);
  assert.equal(claudeCall.timeoutMs, 120000);

  await assert.rejects(
    makeTutor("claude:claude-sonnet-5-5", {
      find: () => "claude.exe",
      run: async () => ({ code: 1, stdout: "", stderr: "not logged in" }),
    })("x", {}),
    /Claude failed/,
  );
});

test("translate parses the free endpoint and the keyed endpoint", async () => {
  const requests = [];
  const free = async (url, init) => {
    requests.push({ url, init });
    return {
      ok: true,
      json: async () => [
        [
          ["Where are ", "Où sont "],
          ["my keys?", "mes clés ?"],
        ],
        [["noun", ["key", "keys", "Where are my keys?"], []]],
        "fr",
      ],
    };
  };
  const result = await translate("Où sont mes clés ?", { fetchImpl: free });
  assert.equal(result.meaning, "Where are my keys?");
  assert.deepEqual(result.alternatives, ["key", "keys"]);
  assert.match(
    requests[0].url,
    /^https:\/\/translate\.googleapis\.com\/translate_a\/single\?client=gtx&sl=fr&tl=en/,
  );
  assert.equal(requests[0].init.redirect, "error");

  const keyed = await translate("Bonjour", {
    apiKey: "k",
    fetchImpl: async (url, init) => {
      assert.equal(
        url,
        "https://translation.googleapis.com/language/translate/v2",
      );
      assert.deepEqual(JSON.parse(init.body), {
        q: "Bonjour",
        source: "fr",
        target: "en",
        format: "text",
      });
      return {
        ok: true,
        json: async () => ({
          data: { translations: [{ translatedText: "Hello" }] },
        }),
      };
    },
  });
  assert.deepEqual(keyed, { meaning: "Hello", alternatives: [] });
});

function fakePalace(seed = {}) {
  const entries = new Map(Object.entries(seed));
  const saves = [];
  const api = async (method, path, body) => {
    if (method === "GET" && path.startsWith("/palace/entries/"))
      return entries.get(path.split("/").pop()) ?? null;
    if (method === "GET")
      return { entries: [...entries.values()], nextCursor: undefined };
    saves.push(body);
    const entry = {
      id: body.entryId,
      ...body.contents,
      contentHash: "h" + saves.length,
    };
    entries.set(body.entryId, entry);
    return { contentHash: entry.contentHash };
  };
  return Object.assign(api, { entries, saves });
}
const settingsEntry = (body) => ({
  id: settingsEntryId,
  kind: "thought",
  archived: true,
  tags: ["replique-settings", "palace-french-managed"],
  body: JSON.stringify(body),
  contentHash: "s1",
});
async function start(options) {
  const service = createService({
    dbPath: ":memory:",
    translate: async () => ({ meaning: "", alternatives: [] }),
    ...options,
  });
  await service.listen(0);
  const { token } = await (await fetch(service.url + "/api/session")).json();
  const call = async (path, body) => {
    const r = await fetch(service.url + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + token,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return r.json();
  };
  return { service, call };
}

test("remote settings: environment beats Noctis beats the saved value, and invalid values are ignored", async (t) => {
  const palace = fakePalace();
  const { service, call } = await start({
    palace,
    env: { PALACE_TUTOR: "off" },
  });
  t.after(() => service.close());
  await call("/api/settings", { lookup: "google", deck: "Saved deck" });
  palace.entries.set(
    settingsEntryId,
    settingsEntry({
      tutor: "codex:gpt-6.1-sol",
      lookup: "tutor",
      deck: "From Noctis",
    }),
  );
  await call("/api/sync", {});
  let { settings, choices } = await call("/api/settings");
  assert.equal(choices.length, 6);
  assert.deepEqual(settings.tutor, {
    value: "off",
    locked: true,
    source: "env",
  });
  // The retired lookup setting is accepted and ignored.
  assert.equal(settings.lookup, undefined);
  assert.deepEqual(settings.deck, {
    value: "From Noctis",
    locked: true,
    source: "noctis",
  });
  assert.equal((await call("/api/status")).tutor, false);

  palace.entries.set(
    settingsEntryId,
    settingsEntry({ uses: "nonsense", deck: "" }),
  );
  await call("/api/sync", {});
  settings = (await call("/api/settings")).settings;
  assert.equal(settings.uses.locked, false);
  assert.deepEqual(settings.deck, { value: "Saved deck", locked: false });
});

test("Réplique publishes its status and skips unchanged writes", async (t) => {
  const palace = fakePalace();
  const { service, call } = await start({ palace });
  t.after(() => service.close());
  await call("/api/entries", { french: "Bonjour", meaning: "Hello" });
  await call("/api/sync", {});
  const status = palace.entries.get(statusEntryId);
  assert.equal(status.archived, true);
  assert.deepEqual(status.tags, ["replique-status", "palace-french-managed"]);
  const body = JSON.parse(status.body);
  assert.equal(body.entries, 1);
  assert.equal(body.anki, "off");
  assert.equal(body.tutor, "off");
  const writes = () =>
    palace.saves.filter((s) => s.entryId === statusEntryId).length;
  const before = writes();
  await call("/api/sync", {});
  assert.equal(writes(), before);
  // Neither special entry is imported as a phrase dump.
  const { entries } = await call("/api/entries");
  assert.ok(entries.every((e) => e.french === "Bonjour"));
});

test("card building keeps french and meaning and skips edited entries", async (t) => {
  let asked = 0;
  const tutor = async () => {
    asked++;
    return [
      {
        french: "CHANGED",
        meaning: "changed",
        context: "Usage note",
        prompt: "Say it.",
        variants: ["Ça roule"],
      },
    ];
  };
  const { service, call } = await start({
    tutor,
    env: { PALACE_TUTOR: "claude:claude-sonnet-5-5" },
  });
  t.after(() => service.close());
  const plain = (
    await call("/api/entries", { french: "Ça marche", meaning: "That works" })
  ).entry;
  const edited = (
    await call("/api/entries", { french: "Bonjour", meaning: "Hello" })
  ).entry;
  await call("/api/entries/edit", {
    id: edited.id,
    meaning: "Hi",
    context: "mine",
  });
  await call("/api/sync", {});
  const list = (await call("/api/entries")).entries;
  const a = list.find((e) => e.id === plain.id),
    b = list.find((e) => e.id === edited.id);
  assert.equal(a.french, "Ça marche");
  assert.equal(a.meaning, "That works");
  assert.equal(a.context, "Usage note");
  assert.equal(a.prompt, "Say it.");
  assert.deepEqual(a.variants, ["Ça roule"]);
  assert.equal(a.enrichedWith, "claude:claude-sonnet-5-5");
  assert.equal(a.version, 2);
  assert.equal(b.enrichedWith, "manual");
  assert.equal(b.context, "mine");
  assert.deepEqual(b.variants, []);
  assert.equal(asked, 1);
  await call("/api/sync", {});
  assert.equal(asked, 1);
});

test("subtitle lookups and phrase dumps use Google Translate", async (t) => {
  const { service, call } = await start({
    translate: async (text) => {
      if (text === "boom") throw new Error("down");
      return { meaning: "EN:" + text, alternatives: ["alt"] };
    },
  });
  t.after(() => service.close());
  const r = await call("/api/explain", {
    text: "mes clés",
    line: "Où sont mes clés ?",
  });
  assert.equal(r.meaning, "EN:mes clés");
  assert.equal(r.lineMeaning, "EN:Où sont mes clés ?");
  assert.deepEqual(r.alternatives, ["alt"]);
  const known = await call("/api/explain", {
    text: "Ça marche",
    line: "Ça marche",
  });
  assert.equal(known.meaning, "that works");
  assert.equal(known.lineMeaning, "");
  const dump = await call("/api/capture", { text: "Où sont mes clés ?\nboom" });
  assert.deepEqual(
    dump.entries.map((e) => e.meaning),
    ["EN:Où sont mes clés ?"],
  );
  assert.equal(dump.issues.length, 1);
  assert.match(dump.issues[0], /boom/);
});
