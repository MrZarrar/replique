import test from "node:test";
import assert from "node:assert/strict";
import {
  timedCue,
  selectedScope,
  suggestedPhrase,
  readAsb,
} from "../extension/capture.mjs";

test("asbplayer approval and timed French track capture", async () => {
  const methods = [];
  const rpc = async (method, params) => {
    methods.push(method);
    if (method === "initialize") return { state: "approved" };
    assert.deepEqual(params, { trackNumbers: [1] });
    return {
      subtitles: [
        { text: "Avant", start: 0, end: 1000, track: 1 },
        { text: "Ça marche.", start: 1000, end: 4200, track: 1 },
      ],
    };
  };
  const cue = await readAsb(rpc, 2, 1);
  assert.deepEqual(methods, ["initialize", "get-subtitles"]);
  assert.deepEqual(cue, { line: "Ça marche.", at: 1 });
  assert.equal(timedCue([{ text: "ici", start: 0, end: 1000 }], 1), null);
  assert.equal(selectedScope("marche", cue.line), "expression");
  assert.equal(selectedScope(cue.line, cue.line), "line");
  assert.throws(() => selectedScope("ailleurs", cue.line));
});
test("phrase suggestions preserve the matching subtitle text", () => {
  const match = { french: "Ça marche", meaning: "that works" };
  assert.equal(suggestedPhrase(match, "marche", "Ça marche."), "Ça marche");
  assert.equal(suggestedPhrase(match, "Ça marche", "Ça marche."), "");
  assert.equal(suggestedPhrase(match, "marche", "Tout marche bien."), "");
});
