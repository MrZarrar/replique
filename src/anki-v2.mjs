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
  "AudioFile",
];
const audioHtml =
  '<div class="play">{{#Audio}}{{Audio}}{{/Audio}}{{^Audio}}{{tts fr_FR:French}}{{/Audio}}</div>';
// A tap-to-play button. Anki plays [sound:] tags by itself, so this card uses the bare file name
// and plays it only on a tap, with the system's French voice when there is no recording.
export const tapToPlay =
  '<button type="button" class="say" data-file="{{AudioFile}}" data-text="{{text:French}}" ' +
  "onclick=\"(function(b){var f=b.getAttribute('data-file');if(f){new Audio(f).play();}" +
  "else{var u=new SpeechSynthesisUtterance(b.getAttribute('data-text'));u.lang='fr-FR';speechSynthesis.speak(u);}})(this)\">" +
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"/></svg>' +
  "Écouter</button>";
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
  {
    Name: "Read",
    Front:
      '{{^ReadAloud}}<div class="french">{{French}}</div>' +
      tapToPlay +
      '<div class="prompt">What does it mean?</div>{{/ReadAloud}}',
    Back:
      "{{FrontSide}}<hr id=answer>" +
      '<div class="meaning">{{Meaning}}</div>' +
      notesHtml +
      '{{#Example}}<div class="example"><i>{{Example}}</i></div>{{/Example}}',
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
.say { display: inline-flex; align-items: center; gap: .45rem; margin: .4rem 0; padding: .45rem 1rem; font: inherit; font-size: 16px; color: inherit; background: transparent; border: 1px solid #c3cbd3; border-radius: 999px; cursor: pointer; }
.say svg { width: 18px; height: 18px; fill: currentColor; }
.nightMode .say, .night_mode .say { border-color: #4a515b; }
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
    // Fields and card types added after the first release are created before the templates update.
    const fields =
      (await rpc("modelFieldNames", { modelName: v2Model })) ?? v2Fields;
    for (const name of v2Fields.filter((f) => !fields.includes(f)))
      await rpc("modelFieldAdd", {
        modelName: v2Model,
        fieldName: name,
        index: fields.length,
      });
    const names =
      (await rpc("modelTemplates", { modelName: v2Model })) ??
      Object.fromEntries(v2Templates.map((t) => [t.Name, t]));
    for (const t of v2Templates.filter((t) => !Object.hasOwn(names, t.Name)))
      await rpc("modelTemplateAdd", {
        modelName: v2Model,
        template: { Name: t.Name, Front: t.Front, Back: t.Back },
      });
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
