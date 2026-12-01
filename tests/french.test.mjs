import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDump, explainFrench } from '../src/french.mjs';

test('recognises bilingual order, variants and explicit source', () => {
  const {items,issues} = parseDump("1. never mind = laisse tomber / laissez tomber\nSource: Allez, laisse tomber.\n2. «ça marche» — that works");
  assert.equal(items.length,2);
  assert.equal(issues.length,0);
  assert.equal(items[0].french,'laisse tomber');
  assert.deepEqual(items[0].variants,['laissez tomber']);
  assert.equal(items[0].source.line,'Allez, laisse tomber.');
  assert.equal(items[1].meaning,'that works');
});

test('extracts multiple quoted expressions from one conversational note', () => {
  const {items} = parseDump("cousin said “ça te dit ?” = fancy it? also “je te tiens au courant” = I'll keep you posted.");
  assert.deepEqual(items.map(x=>[x.french,x.meaning]),[['ça te dit ?','fancy it?'],['je te tiens au courant',"I'll keep you posted."]]);
  assert.ok(items[0].variants.includes('ça vous dit ?'));
  assert.ok(items[1].context.includes('ce soir'));
  assert.match(explainFrench("je m’en occupe", "").meaning,/take care/);
  assert.match(explainFrench("ça te dit de…", "").meaning,/feel like/);
});

test('preserves an unfamiliar expression without inventing a meaning', () => {
  assert.equal(explainFrench('une tournure singulière','').meaning,'');
  assert.deepEqual(parseDump('French: une tournure singulière\nEnglish: an unusual turn of phrase').items.map(x=>x.meaning),['an unusual turn of phrase']);
});

test('uses idiomatic explanations and flags missing French', () => {
  assert.match(explainFrench("J'en ai marre", '').meaning,/fed up/i);
  assert.equal(parseDump('English: I need a break').items.length,0);
  assert.ok(parseDump('English: I need a break').issues.length);
});
