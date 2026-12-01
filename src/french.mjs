const catalogue = [
  ["je te tiens au courant", "I'll keep you posted", "Informal promise to pass on news. For example, Je te tiens au courant ce soir means I'll update you this evening.", ["je vous tiens au courant", "je te tiendrai au courant"]],
  ["ça te dit ?", "fancy it?", "A casual invitation. Un café, ça te dit ? means Fancy a coffee?", ["ça vous dit ?"]],
  ["ça te dit de…", "do you feel like…?", "Add an infinitive to suggest an activity. Ça te dit de sortir ? means Do you feel like going out?", ["ça vous dit de…"]],
  ["je m'en occupe", "I'll take care of it", "Offer to handle something already mentioned. En refers back to the task. Tu peux réserver ? Je m'en occupe means Can you book it? I'll take care of it.", ["je vais m'en occuper"]],
  ["j'en ai marre", "I'm fed up", "Informal. Add de before the thing you are tired of."],
  ["ça marche", "that works", "Use it to agree to a plan. For a machine it can mean that it works."],
  ["laisse tomber", "forget it / let it go", "Informal command to one person. Laissez tomber addresses a group or someone formally."],
  ["ça dépend", "it depends", "Add de to say what something depends on."],
  ["à tout à l'heure", "see you later", "Use when you expect to meet again later the same day."],
  ["tant pis", "too bad / never mind", "Use when accepting a disappointing outcome."],
  ["tant mieux", "so much the better", "A positive response to news that something has worked out."],
  ["ça vaut le coup", "it's worth it", "Add de and an infinitive to say what is worth doing."],
  ["du coup", "so / as a result", "Often introduces the consequence of what someone just said."],
  ["t'inquiète", "don't worry", "Informal spoken shortening of ne t'inquiète pas."],
  ["j'ai hâte", "I can't wait", "Follow with de and an infinitive to name what you look forward to."],
  ["quand même", "still / even so", "The speaker acknowledges a reason or objection and pushes past it."],
  ["ça me dit", "I feel like it / that appeals to me", "Often used in response to a suggestion."],
  ["c'est pas grave", "it's okay / it's no big deal", "A common spoken reassurance after a small mistake."],
  ["je m'en fiche", "I don't care", "Casual. En refers to the subject under discussion."],
  ["d'accord", "okay / agreed", "Use to accept a suggestion or express agreement."],
  ["avoir beau", "to try in vain", "Follow with an infinitive. The next clause gives the outcome despite the effort."],
  ["avoir besoin de", "to need", "Follow with a noun or an infinitive."],
  ["se rendre compte", "to realise", "Use de before a noun or que before a clause."],
  ["je suis partant", "I'm up for it", "Use partante for the feminine form."],
  ["ça y est", "that's it / there we go", "Often marks the moment something happens or is finally ready."]
];

const clean = value => String(value ?? '').trim().replace(/^[«“"]\s*|\s*[»”"]$/gu,'').trim();
const key = value => clean(value).toLowerCase().normalize('NFC').replace(/[’‘]/gu,"'").replace(/[.!?]+$/u,'').trim();
const known = new Map(catalogue.map(([fr,...detail])=>[key(fr),detail]));
const french = /\b(je|ça|une?|les?|des|est|pas|nous|vous|il|elle|avoir|être|faire|jamais|pour|dans|mon|mais|bien|avec|quand|sur|tout|tomber|bonjour|merci)\b|[àâçéèêëîôùûœ]|\b[cjldnmtqs]['’]/iu;
const english = /\b(the|that|this|it|never|mind|forget|you|my|your|we|i|he|she|have|need|what|something|to|don't|works|too|let|would|will|do|is|are|how)\b/iu;
function direction(value) {
  return (known.has(key(value)) ? 5 : 0) + (french.test(value) ? 1 : 0) - (english.test(value) ? 1 : 0);
}
export function explainFrench(text, line = '') {
  const expression = clean(text);
  const [meaning = '',context = '',variants = []] = known.get(key(expression)) || [];
  return {french:expression, meaning, context, prompt:meaning ? 'How would you say "' + meaning + '" in French?' : '', variants:[...variants]};
}
export function parseDump(text) {
  const items = [], issues = [];
  let last;
  function add(expression,translation='',line='') {
    const [first,...variants] = expression.split(/\s+\/\s+|\s*\|\s*/u).map(clean).filter(Boolean);
    if(!first) return;
    last = explainFrench(first,line);
    if(translation) {
      last.meaning = clean(translation);
      last.prompt = 'How would you say "' + last.meaning + '" in French?';
    }
    last.variants = [...new Set([...last.variants,...variants].filter(v=>key(v)!==key(first)))];
    if(line) last.source = {line};
    items.push(last);
  }
  for(const [i,raw] of String(text ?? '').split(/\r?\n/u).entries()) {
    const row = raw.trim().replace(/^(?:[-*•]|\d+[.)])\s+/u,'').trim();
    if(!row) continue;
    const field = row.match(/^(French|Français|FR|English|Anglais|EN|Meaning|Translation|Context|Source|Subtitle|Line|Example|Variants?)\s*:\s*(.+)$/iu);
    if(field && !/^(French|Français|FR)$/iu.test(field[1])) {
      if(!last) { issues.push('Line ' + (i+1) + ' needs a French expression before "' + field[1] + '".'); continue; }
      const value = clean(field[2]);
      if(/^(English|Anglais|EN|Meaning|Translation)$/iu.test(field[1])) {
        last.meaning=value; last.prompt='How would you say "' + value + '" in French?';
      } else if(/^variant/iu.test(field[1])) last.variants.push(...value.split(/\s*[,|/]\s*/u).map(clean).filter(Boolean));
      else if(/^context$/iu.test(field[1])) last.context=value;
      else last.source={line:value};
      continue;
    }
    const quoted = !field && [...row.matchAll(/[«“"]([^«»“”"]+)[»”"]\s*(?:=|means\b)\s*/giu)];
    if(quoted && quoted.length && quoted.every(match => direction(match[1]) >= 0)) {
      for(const [index,match] of quoted.entries()) {
        const end = quoted[index+1]?.index ?? row.length;
        let translation = row.slice(match.index + match[0].length,end).trim();
        if(index+1<quoted.length) translation=translation.replace(/(?:[\s,;]+(?:and\s+also|and|also|then|plus))?[\s,;]*$/iu,'');
        add(match[1],translation);
      }
      continue;
    }
    const value = (field ? field[2] : row);
    const pair = value.match(/^(.+?)\s*(?:=>|->|→|=|[–—]|\s-\s|:\s)\s*(.+)$/u);
    if(pair) {
      const reverse = !field && direction(pair[2]) > direction(pair[1]);
      add(reverse ? pair[2] : pair[1], reverse ? pair[1] : pair[2]);
    } else if(!field && direction(value)<0) {
      if(last && !last.meaning) {
        last.meaning=clean(value); last.prompt='How would you say "' + last.meaning + '" in French?';
      } else { last=undefined; issues.push('Line ' + (i+1) + ' needs a French expression.'); }
    } else add(value);
  }
  return {items,issues};
}
