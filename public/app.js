"use strict";
const el = (id) => document.getElementById(id);
let token = "";
let pairingToken = "";
let collection = [];
const storageKey = "palace-french.capture.v1";
let saved = { draft: "", issues: [] };
let importIssues = [];
try {
  const stored = JSON.parse(localStorage.getItem(storageKey));
  if (typeof stored?.draft === "string" && Array.isArray(stored.issues))
    saved = stored;
} catch {}
function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(saved));
  } catch {
    el("feedback").textContent =
      "This browser could not keep the draft. Copy your notes before closing.";
  }
}
el("dump").value = saved.draft;
el("dump").addEventListener("input", () => {
  saved.draft = el("dump").value;
  persist();
});
const missingPhrase = (issue) =>
  /^Add a meaning for “(.+)”\.$/u.exec(issue)?.[1];
function renderReview() {
  const list = el("review-list");
  list.replaceChildren();
  for (const issue of new Set([...saved.issues, ...importIssues])) {
    const french = missingPhrase(issue);
    if (french && collection.some((e) => e.french === french && e.meaning))
      continue;
    const row = node("li");
    if (french) {
      const button = node("button", "Add meaning for " + french, "quiet");
      button.type = "button";
      button.onclick = () => {
        mode(false);
        el("single").reset();
        el("fr").value = french;
        el("en").focus();
      };
      row.append(button);
    } else row.textContent = issue;
    list.append(row);
  }
  el("review").hidden = !list.childElementCount;
}
function node(tag, text, className) {
  const child = document.createElement(tag);
  if (text) child.textContent = text;
  if (className) child.className = className;
  return child;
}
async function api(path, body) {
  const response = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : "Request failed (" + response.status + ").",
    );
  return data;
}
function card(entry) {
  const item = node("article");
  item.lang = "en";
  const heading = node("h3", entry.french);
  heading.lang = "fr";
  item.append(heading, node("p", entry.meaning || "Meaning pending"));
  const details = node("details", null, "metadata");
  details.append(node("summary", "Details and sources"));
  if (entry.context) details.append(node("p", entry.context));
  if (entry.prompt) details.append(node("p", "Recall prompt: " + entry.prompt));
  if (entry.variants?.length)
    details.append(node("p", "Variants: " + entry.variants.join(", ")));
  for (const example of entry.examples || []) {
    const quote = node("blockquote");
    if (example.line) quote.append(node("p", example.line));
    const seconds =
      Number.isFinite(example.at) && example.at >= 0
        ? Math.floor(example.at)
        : null;
    const timestamp =
      seconds === null
        ? ""
        : " · " +
          Math.floor(seconds / 60) +
          ":" +
          String(seconds % 60).padStart(2, "0");
    if (example.title || example.url || timestamp) {
      const source = node(
        "span",
        (example.title || "Original source") + timestamp,
        "source",
      );
      try {
        const url = new URL(example.url);
        const sensitiveUrl =
          url.username ||
          url.password ||
          Array.from(url.searchParams.keys()).some((name) =>
            /token|signature|credential|api[_-]?key|^sig$|^policy$|^key-pair-id$/iu.test(
              name,
            ),
          );
        if (["https:", "http:"].includes(url.protocol) && !sensitiveUrl) {
          if (
            seconds !== null &&
            (/^(?:www\.|m\.|music\.)?youtube\.com$/iu.test(url.hostname) ||
              url.hostname === "youtu.be")
          )
            url.searchParams.set("t", String(seconds) + "s");
          const link = node("a", source.textContent, "source");
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          quote.append(link);
        } else quote.append(source);
      } catch {
        quote.append(source);
      }
    }
    if (quote.childNodes.length) details.append(quote);
  }
  const sync = node("div", null, "meta");
  for (const [key, label] of [
    ["anki", "Anki"],
    ["palace", "Thought Palace"],
  ]) {
    const state = entry.sync?.[key];
    if (state)
      sync.append(
        node(
          "span",
          label +
            ": " +
            (state.status || "pending") +
            (state.error ? " (" + state.error + ")" : ""),
        ),
      );
  }
  details.append(sync);
  const edit = node("button", "Edit", "quiet edit");
  edit.type = "button";
  edit.onclick = () => openEditor(entry);
  details.append(edit);
  item.append(details);
  return item;
}
function render() {
  const query = el("search").value.trim().toLocaleLowerCase();
  const visible = collection.filter((e) =>
    [
      e.french,
      e.meaning,
      e.context,
      ...(e.variants || []),
      ...(e.examples || []).flatMap((x) => [x.title, x.line]),
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(query),
  );
  el("count").textContent = "(" + collection.length + ")";
  el("entries").replaceChildren(...visible.map(card));
  if (!visible.length) {
    const state = node("div", null, "empty");
    state.append(
      node(
        "h3",
        query ? "No matching expressions" : "Your collection is empty",
      ),
      node(
        "p",
        query
          ? "Try another French word, meaning or source."
          : "Save a phrase from your notes or capture a subtitle with the extension.",
      ),
    );
    el("entries").append(state);
  }
}
async function loadEntries() {
  collection = (await api("entries")).entries;
  const chosen = el("cat").value;
  const defaults = ["4 Mined::Chats", "4 Mined::Subtitles"];
  el("cat").replaceChildren(
    ...[
      "",
      ...new Set([...defaults, ...collection.map((e) => e.category).filter(Boolean)]),
    ].map((value) => new Option(value || "Default (4 Mined::Chats)", value)),
  );
  el("cat").value = chosen;
  render();
  renderReview();
}
async function status() {
  try {
    const state = await api("status");
    el("status").textContent =
      "Anki " +
      (state.anki ? "configured" : "off") +
      " · Thought Palace " +
      (state.palace ? "configured" : "off");
    importIssues = (state.unresolved || []).flatMap(
      (entry) => entry.issues || [],
    );
    if (state.importError)
      importIssues.unshift("Last import: " + state.importError);
    renderReview();
  } catch {
    el("status").textContent = "Sync status unavailable";
  }
}
function mode(notes) {
  el("notes").hidden = !notes;
  el("single").hidden = notes;
  el("notes-mode").setAttribute("aria-pressed", String(notes));
  el("phrase-mode").setAttribute("aria-pressed", String(!notes));
}
el("notes-mode").onclick = () => mode(true);
el("phrase-mode").onclick = () => mode(false);
el("search").oninput = render;
function bind(id, event, work) {
  el(id).addEventListener(event, async (e) => {
    e.preventDefault();
    const button = e.submitter || el(id);
    button.disabled = true;
    try {
      await work();
    } catch (error) {
      el("feedback").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}
bind("notes", "submit", async () => {
  const data = await api("capture", { text: el("dump").value });
  const issues = (data.issues || []).map((x) =>
    typeof x === "string" ? x : x.message || "One line needs review.",
  );
  saved.issues = [
    ...new Set([
      ...saved.issues.filter((issue) => missingPhrase(issue)),
      ...issues,
    ]),
  ];
  if (!issues.length && data.entries?.length) el("dump").value = "";
  saved.draft = el("dump").value;
  persist();
  renderReview();
  const n = data.entries?.length || 0;
  el("feedback").textContent = [
    "Saved " + n + " expression" + (n === 1 ? "." : "s."),
    ...issues,
  ].join("\n");
  await loadEntries();
});
bind("single", "submit", async () => {
  const french = el("fr").value.trim(),
    meaning = el("en").value.trim();
  if (!french || !meaning)
    throw new Error("Enter a French expression and an English meaning.");
  await api("entries", {
    french,
    meaning,
    prompt: 'How would you say "' + meaning + '" in French?',
    context: "",
    variants: [],
    scope: "expression",
    category: el("cat").value,
    source: { title: el("source").value.trim(), line: el("line").value.trim() },
  });
  const remaining = saved.issues.filter(
    (issue) => missingPhrase(issue) !== french,
  );
  if (
    remaining.length < saved.issues.length &&
    !remaining.length &&
    el("dump").value === french
  ) {
    el("dump").value = "";
    saved.draft = "";
  }
  saved.issues = remaining;
  persist();
  el("feedback").textContent = "Saved " + french + ".";
  el("single").reset();
  await loadEntries();
});
bind("sync", "click", async () => {
  await api("sync", {});
  await Promise.all([loadEntries(), status()]);
  el("feedback").textContent =
    "Sync finished. Open an expression for its delivery status.";
});
bind("pair", "click", async () => {
  const session = await api("session");
  if (!session.pairingToken)
    throw new Error(
      "The extension pairing key is unavailable. Restart the updated service and retry.",
    );
  pairingToken = session.pairingToken;
  el("key").value = pairingToken;
  el("copy-result").textContent = "";
  el("pairing").showModal();
});
el("close").onclick = () => el("pairing").close();
el("pairing").addEventListener("close", () => {
  el("key").value = "";
  pairingToken = "";
});
el("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(pairingToken);
    el("copy-result").textContent = "Pairing key copied.";
  } catch {
    el("key").select();
    el("copy-result").textContent =
      "Key selected. Use your device’s Copy command.";
  }
};
const plainFields = [
  "noctisUrl",
  "ankiUrl",
  "deck",
  "modelUrl",
  "modelName",
  "tutor",
];
const usesNames = ["context", "notes", "check", "cards"];
const secretFields = ["noctisToken", "ankiKey", "translateKey"];
const lockedText = (state) =>
  state.source === "noctis"
    ? "Set in Noctis."
    : state.locked
      ? "Set by an environment variable."
      : "";
function fillChoices(choices = []) {
  if (choices.length)
    el("tutor").replaceChildren(...choices.map((c) => new Option(c.label, c.id)));
}
function fillSettings(settings, choices) {
  fillChoices(choices);
  for (const name of plainFields) {
    el(name).value = settings[name]?.value || "";
    el(name).disabled = !!settings[name]?.locked;
    const hint = el(name + "-hint");
    if (hint) hint.textContent = lockedText(settings[name] || {});
  }
  const uses = settings.uses || {};
  for (const name of usesNames) {
    el("uses-" + name).checked = uses.value?.[name] !== false;
    el("uses-" + name).disabled = !!uses.locked;
  }
  el("uses-hint").textContent = lockedText(uses);
  for (const name of secretFields) {
    const state = settings[name] || {};
    el(name).value = "";
    el(name).disabled = !!state.locked;
    el(name).placeholder = state.set ? "Saved. Type to replace." : "";
    el(name + "-hint").textContent = state.locked
      ? lockedText(state)
      : state.set
        ? "Saved on this computer. Leave blank to keep it."
        : "";
  }
}
const checkLabels = { anki: "Anki", palace: "Thought Palace", tutor: "Tutor" };
const describeChecks = (checks) =>
  Object.entries(checks)
    .map(([name, state]) => checkLabels[name] + ": " + state)
    .join("\n");
bind("connections", "click", async () => {
  const { settings, choices } = await api("settings");
  fillSettings(settings, choices);
  el("settings-result").textContent = "Checking connections…";
  el("settings").showModal();
  try {
    el("settings-result").textContent = describeChecks(
      (await api("connections")).checks,
    );
  } catch (error) {
    el("settings-result").textContent = error.message;
  }
});
bind("settings-form", "submit", async () => {
  const body = {};
  for (const name of [...plainFields, ...secretFields])
    if (!el(name).disabled) body[name] = el(name).value.trim();
  if (!el("uses-context").disabled)
    body.uses = Object.fromEntries(
      usesNames.map((name) => [name, el("uses-" + name).checked]),
    );
  el("settings-result").textContent = "Saving and checking…";
  try {
    const result = await api("settings", body);
    fillSettings(result.settings, result.choices);
    el("settings-result").textContent =
      "Saved.\n" + describeChecks(result.checks);
  } catch (error) {
    el("settings-result").textContent = error.message;
    return;
  }
  await Promise.all([loadEntries(), status()]);
});
el("settings-close").onclick = () => el("settings").close();
let editing = null;
function openEditor(entry) {
  editing = entry.id;
  el("edit-fr").value = entry.french;
  el("edit-en").value = entry.meaning;
  el("edit-prompt").value = entry.prompt || "";
  el("edit-context").value = entry.context || "";
  el("edit-variants").value = (entry.variants || []).join("\n");
  el("edit-result").textContent = "";
  el("editor").showModal();
}
bind("edit-form", "submit", async () => {
  try {
    await api("entries/edit", {
      id: editing,
      french: el("edit-fr").value.trim(),
      meaning: el("edit-en").value.trim(),
      prompt: el("edit-prompt").value.trim(),
      context: el("edit-context").value.trim(),
      variants: el("edit-variants").value.split("\n"),
    });
  } catch (error) {
    el("edit-result").textContent = error.message;
    return;
  }
  el("editor").close();
  el("feedback").textContent = "Saved your changes. Anki and the Palace update on the next sync.";
  await loadEntries();
});
el("edit-close").onclick = () => el("editor").close();
async function start() {
  try {
    token = (await api("session")).token;
    await Promise.all([loadEntries(), status()]);
  } catch (error) {
    el("entries").textContent = "Collection unavailable. Refresh to try again.";
    el("status").textContent = error.message;
  }
}
start();
