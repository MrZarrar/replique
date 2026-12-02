// Réplique v2 note type: scenario cards with audio. Anki only makes a card when its front renders
// something, so Say it and Read aloud appear only for notes that have a Scenario or ReadAloud.
export const v2Model = "Réplique v2";
export const v2Fields = [
  "ReplId",
  "French",
  "Audio",
  "Meaning",
  "Scenario",
  "ScenarioFr",
  "Notes",
  "Example",
  "Source",
  "ReadAloud",
];
const audioHtml =
  '<div class="play">{{#Audio}}{{Audio}}{{/Audio}}{{^Audio}}{{tts fr_FR:French}}{{/Audio}}</div>';
const notesHtml = '{{#Notes}}<div class="notes">{{Notes}}</div>{{/Notes}}';
export const v2Templates = [
  {
    Name: "Listen",
    Front:
      audioHtml +
      '<div class="prompt">Listen. What does it mean, and when would you say it?</div>',
    Back:
      "{{FrontSide}}<hr id=answer>" +
      '<div class="french">{{French}}</div><div class="meaning">{{Meaning}}</div>' +
      notesHtml +
      '{{#Example}}<div class="example"><i>{{Example}}</i></div>{{/Example}}' +
      '{{#Source}}<div class="source">{{Source}}</div>{{/Source}}',
  },
  {
    Name: "Say it",
    Front:
      '{{#Scenario}}<div class="scenario">{{Scenario}}</div>' +
      '{{#ScenarioFr}}<div class="label">En français</div><div class="scenario-fr">{{hint:ScenarioFr}}</div>{{/ScenarioFr}}' +
      '<div class="prompt">Say it out loud in French.</div>{{/Scenario}}',
    Back:
      "{{FrontSide}}<hr id=answer>" +
      '<div class="french">{{French}}</div>' +
      audioHtml +
      '<div class="meaning">{{Meaning}}</div>' +
      notesHtml,
  },
  {
    Name: "Read aloud",
    Front:
      '{{#ReadAloud}}<div class="french">{{French}}</div><div class="prompt">Read it out loud, then check.</div>{{/ReadAloud}}',
    Back: "{{FrontSide}}<hr id=answer>" + audioHtml + notesHtml,
  },
];
export const v2Css = `
.card { font-family: system-ui, "Segoe UI", sans-serif; font-size: 20px; line-height: 1.5; text-align: center; max-width: 34rem; margin: 0 auto; padding: 1.2rem 1rem; color: #1f2933; background: #fbfaf7; }
.nightMode.card, .night_mode.card { color: #e6e8eb; background: #1b1d21; }
.french { font-family: Georgia, "Times New Roman", serif; font-size: 30px; line-height: 1.3; margin: .6rem 0; }
.meaning { font-size: 22px; margin: .5rem 0; }
.scenario { font-size: 21px; margin: .4rem 0 1rem; }
.scenario-fr { font-family: Georgia, serif; font-style: italic; color: #52606d; margin-bottom: 1rem; }
.nightMode .scenario-fr, .night_mode .scenario-fr { color: #aab4be; }
.label { font-size: 13px; letter-spacing: .04em; color: #7b8794; margin-top: .6rem; }
.prompt { font-size: 17px; color: #52606d; margin-top: 1rem; }
.nightMode .prompt, .night_mode .prompt { color: #aab4be; }
.play { min-height: 4.5rem; display: flex; align-items: center; justify-content: center; }
.notes { font-size: 17px; color: #3e4c59; margin: .8rem 0; }
.nightMode .notes, .night_mode .notes { color: #cbd2d9; }
.example { font-size: 18px; margin: .8rem 0; }
.source { font-size: 13px; color: #7b8794; margin-top: 1.2rem; }
hr#answer { border: 0; border-top: 1px solid #d9dee3; margin: 1.2rem 0; }
.nightMode hr#answer, .night_mode hr#answer { border-top-color: #3a3f47; }
a.hint { color: #3b6ea5; }
`;
// Templates and styling are pushed once per connection, so later edits here reach the collection.
const prepared = new WeakSet();
export async function ensureV2Model(rpc) {
  if (!(await rpc("modelNames", {})).includes(v2Model))
    await rpc("createModel", {
      modelName: v2Model,
      inOrderFields: v2Fields,
      cardTemplates: v2Templates,
      css: v2Css,
      isCloze: false,
    });
  else if (!prepared.has(rpc)) {
    await rpc("updateModelTemplates", {
      model: {
        name: v2Model,
        templates: Object.fromEntries(
          v2Templates.map((t) => [t.Name, { Front: t.Front, Back: t.Back }]),
        ),
      },
    });
    await rpc("updateModelStyling", { model: { name: v2Model, css: v2Css } });
  }
  prepared.add(rpc);
}
