// The study card shared by the in-page panel and the pop-out window.
// The host object supplies what differs: call(type, body), control(action, cue), title() and back().
import { suggestedPhrase, selectedScope } from "./capture.mjs";

export const studyCss = `
*{box-sizing:border-box}
[hidden]{display:none!important}
.card{color:var(--fg);font:14px/1.45 system-ui,sans-serif;text-shadow:var(--shadow)}
button{font:inherit;color:inherit;background:var(--ctl);border:1px solid var(--edge);border-radius:6px;cursor:pointer;padding:3px 9px}
button:hover{border-color:var(--fg)}
button:disabled{opacity:.5;cursor:default}
button.primary{background:var(--fg);color:var(--bg-solid);border-color:var(--fg);text-shadow:none}
input,textarea,select{width:100%;font:inherit;color:inherit;background:var(--ctl);border:1px solid var(--edge);border-radius:6px;padding:5px 7px}
label{display:block;margin:6px 0 2px;font-weight:600;font-size:12px}
#words{font:var(--fs)/1.5 Georgia,serif;user-select:text;cursor:text;margin:2px 0 6px}
#words span,.words span{cursor:pointer;border-radius:3px}
#words span:hover,.words span:hover{text-decoration:underline}
.row{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
section{margin:6px 0}
.small{font-size:12px;opacity:.85;margin:3px 0}
summary{cursor:pointer;font-weight:600;font-size:12px}
#status{display:block;margin-top:4px;opacity:.85}
`;

export const studyMarkup = `
<div id="words" lang="fr"></div>
<div class="row"><button id="full">Study full line</button><button id="replay">Replay</button><button id="prev" hidden>Previous line</button></div>
<section id="detail" hidden>
  <p class="small" id="lineMeaning" hidden></p>
  <strong id="term" lang="fr"></strong> <button id="suggestion" hidden></button>
  <label>Meaning<input id="meaning"></label>
  <p class="small" id="alternatives" hidden></p>
  <label>Usage<textarea id="usage" rows="2"></textarea></label>
  <div class="small" id="variants"></div>
  <details id="hint"><summary>Recall hint</summary><span id="prompt"></span></details>
  <div id="previous" hidden><label>Previous encounter<select id="encounter"></select></label><button id="example">Add example</button></div>
  <div class="row"><button id="context">Explain in context</button><button id="save" class="primary">Send to Palace</button><button id="resume">Back to video</button></div>
</section>
<small id="status" role="status"></small>`;

export function renderWords(container, line) {
  container.replaceChildren();
  for (const part of line.split(/(\s+)/u)) {
    if (!part.trim()) {
      container.append(part);
      continue;
    }
    const word = document.createElement("span");
    word.textContent = part;
    container.append(word);
  }
}

// The selected expression if the learner dragged across words, otherwise the clicked word.
export function pickedText(event, root) {
  const selected = (root.getSelection?.() || window.getSelection())?.toString().trim();
  const word = event.target.closest?.("span")?.textContent.replace(/^[\p{P}]+|[\p{P}]+$/gu, "");
  return selected || word || "";
}

export function createStudy(root, host) {
  const el = (id) => root.getElementById(id);
  let cue = null,
    live = "",
    detail = null,
    request = 0,
    history = [],
    notice = "";
  const status = (text) => {
    el("status").textContent = text;
  };
  const busy = () => !el("detail").hidden;
  const index = () => history.findIndex((item) => item.line === cue?.line);

  function show(next) {
    cue = next;
    renderWords(el("words"), cue.line);
    el("full").disabled = el("replay").disabled = false;
    el("prev").hidden = index() < 1;
    status("Click a word or drag across an expression.");
  }
  // Called with the live line on every tick. A line already shown, or a card with an open lookup, is left alone.
  function setCue(next) {
    if (!next?.line || next.line === live || busy()) return;
    live = next.line;
    if (history.at(-1)?.line !== next.line) history = [...history, next].slice(-6);
    show(next);
  }
  function seed(list) {
    history = list.slice(-6);
  }
  function reset() {
    request++;
    detail = null;
    live = "";
    el("detail").hidden = true;
  }
  function open(next) {
    reset();
    if (next) setCue(next);
    else {
      cue = null;
      el("words").replaceChildren();
      el("full").disabled = el("replay").disabled = true;
      status(notice || "Waiting for a French subtitle.");
    }
  }

  async function study(text, route = "explain") {
    if (!cue) return;
    selectedScope(text, cue.line);
    const revision = ++request;
    host.control("pause");
    detail = null;
    el("suggestion").hidden = true;
    el("detail").hidden = false;
    el("term").textContent = text;
    el("meaning").value = el("usage").value = el("prompt").textContent = el("variants").textContent = "";
    el("lineMeaning").hidden = el("alternatives").hidden = el("previous").hidden = true;
    el("save").disabled = true;
    status("Looking up this expression…");
    const at = index();
    const scene = {
      before: (cue.before || history[at - 1]?.line || "").slice(0, 500),
      after: (cue.after || "").slice(0, 500),
      title: host.title().slice(0, 500),
    };
    const line = cue.line;
    const data = await host.call(route, { text, line, ...(route === "explain-context" && scene) });
    if (revision !== request) return;
    detail = { ...data, french: text, line };
    const phrase = suggestedPhrase(data.matchedExpression, text, line);
    el("suggestion").hidden = !phrase;
    el("suggestion").textContent = "Study " + phrase;
    el("suggestion").title = phrase ? data.matchedExpression.meaning || "" : "";
    const previous = data.previous || [];
    el("previous").hidden = !previous.length;
    el("encounter").replaceChildren(
      ...previous.map(
        (item) =>
          new Option(
            [item.meaning, item.example?.line, item.example?.title].filter(Boolean).join(" · "),
            item.id,
          ),
      ),
    );
    el("lineMeaning").textContent = data.lineMeaning || "";
    el("lineMeaning").hidden = !data.lineMeaning;
    el("alternatives").textContent = data.alternatives?.length ? "Also: " + data.alternatives.join(", ") : "";
    el("alternatives").hidden = !data.alternatives?.length;
    el("meaning").value = data.meaning || "";
    el("usage").value = data.context || "";
    el("prompt").textContent = data.prompt || "";
    el("hint").hidden = !data.prompt;
    el("variants").textContent = data.variants?.length ? "Variants: " + data.variants.join(", ") : "";
    el("save").disabled = false;
    status(data.meaning ? "Review and save this expression." : "Add a meaning before saving.");
  }

  // Ignore clicks a web page scripted. Only real user input may save or look anything up.
  function trusted(id, event, handler) {
    el(id).addEventListener(event, (e) => {
      if (!e.isTrusted) return;
      Promise.resolve()
        .then(() => handler(e))
        .catch((error) => status(error.message));
    });
  }
  trusted("words", "mouseup", (e) => {
    const text = pickedText(e, root);
    if (text) return study(text);
  });
  trusted("suggestion", "click", () => {
    const phrase = suggestedPhrase(detail?.matchedExpression, detail?.french, detail.line);
    if (phrase) return study(phrase);
  });
  trusted("full", "click", () => study(cue.line));
  trusted("context", "click", () => {
    if (detail) return study(detail.french, "explain-context");
  });
  trusted("replay", "click", () => host.control("replay", cue));
  trusted("prev", "click", () => show(history[index() - 1]));
  trusted("save", "click", async () => {
    if (!detail || !el("meaning").value.trim()) throw Error("Add a meaning before saving.");
    el("save").disabled = true;
    try {
      await host.call("save", {
        french: detail.french,
        meaning: el("meaning").value.trim(),
        context: el("usage").value.trim(),
        variants: detail.variants || [],
        prompt: detail.prompt || "",
        meaningFrom: el("meaning").value.trim() === detail.meaning ? detail.meaningFrom : "you",
        scope: selectedScope(detail.french, detail.line),
        source: { line: detail.line, at: cue.at },
      });
      status("Saved to Palace.");
    } catch (error) {
      el("save").disabled = false;
      throw error;
    }
  });
  trusted("example", "click", async () => {
    if (!detail) return;
    await host.call("save", {
      existingId: el("encounter").value,
      source: { line: detail.line, at: cue.at },
    });
    status("Example added to the existing entry.");
  });
  trusted("resume", "click", () => host.back());

  return {
    setCue,
    seed,
    open,
    reset,
    study,
    busy,
    setNotice(text) {
      notice = text;
      if (!cue) status(text);
    },
    setHints(on) {
      el("hint").open = !!on;
    },
    status,
  };
}
