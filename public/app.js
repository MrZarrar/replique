'use strict';
const el = id => document.getElementById(id);
let token = '';
let collection = [];
function node(tag, text, className) {
  const child = document.createElement(tag);
  if (text) child.textContent = text;
  if (className) child.className = className;
  return child;
}
async function api(path, body) {
  const response = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {...(token ? {Authorization:'Bearer ' + token} : {}), ...(body === undefined ? {} : {'Content-Type':'application/json'})},
    body: body === undefined ? undefined : JSON.stringify(body), cache:'no-store'
  });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Request failed (' + response.status + ').');
  return data;
}
function card(entry) {
  const item = node('article');
  item.lang = 'en';
  const heading = node('h3',entry.french);
  heading.lang='fr';
  item.append(heading,node('p',entry.meaning || 'Meaning pending'));
  const details = node('details',null,'metadata');
  details.append(node('summary','Details and sources'));
  if(entry.context) details.append(node('p',entry.context));
  if(entry.prompt) details.append(node('p','Recall prompt: ' + entry.prompt));
  if(entry.variants?.length) details.append(node('p','Variants: ' + entry.variants.join(', ')));
  for(const example of entry.examples || []) {
    const quote = node('blockquote');
    if(example.line) quote.append(node('p',example.line));
    if(example.title || example.url) {
      const source = node('span',example.title || 'Original source','source');
      try {
        const url = new URL(example.url);
        if(['https:','http:'].includes(url.protocol)) {
          const link = node('a',source.textContent,'source');
          link.href=url.href; link.target='_blank'; link.rel='noopener noreferrer'; quote.append(link);
        } else quote.append(source);
      } catch { quote.append(source); }
    }
    if(quote.childNodes.length) details.append(quote);
  }
  const sync = node('div',null,'meta');
  for(const [key,label] of [['anki','Anki'],['palace','Thought Palace']]) {
    const state = entry.sync?.[key];
    if(state) sync.append(node('span',label + ': ' + (state.status || 'pending') + (state.error ? ' (' + state.error + ')' : '')));
  }
  details.append(sync); item.append(details);
  return item;
}
function render() {
  const query = el('search').value.trim().toLocaleLowerCase();
  const visible = collection.filter(e=>[e.french,e.meaning,e.context,...(e.variants || []),...(e.examples || []).flatMap(x=>[x.title,x.line])].join(' ').toLocaleLowerCase().includes(query));
  el('count').textContent = '(' + collection.length + ')';
  el('entries').replaceChildren(...visible.map(card));
  if(!visible.length) {
    const state = node('div',null,'empty');
    state.append(node('h3',query ? 'No matching expressions' : 'Your collection is empty'),node('p',query ? 'Try another French word, meaning or source.' : 'Save a phrase from your notes or capture a subtitle with the extension.'));
    el('entries').append(state);
  }
}
async function loadEntries() {
  collection = (await api('entries')).entries;
  render();
}
async function status() {
  try {
    const state = await api('status');
    el('status').textContent = 'Anki ' + (state.anki ? 'connected' : 'offline') + ' · Thought Palace ' + (state.palace ? 'connected' : 'offline');
  } catch { el('status').textContent='Sync status unavailable'; }
}
function mode(notes) {
  el('notes').hidden=!notes; el('single').hidden=notes;
  el('notes-mode').setAttribute('aria-pressed',String(notes)); el('phrase-mode').setAttribute('aria-pressed',String(!notes));
}
el('notes-mode').onclick=()=>mode(true); el('phrase-mode').onclick=()=>mode(false);
el('search').oninput=render;
function bind(id,event,work) {
  el(id).addEventListener(event,async e=>{
    e.preventDefault();
    const button=e.submitter || el(id);
    button.disabled=true;
    try {await work();} catch(error) {el('feedback').textContent=error.message;} finally {button.disabled=false;}
  });
}
bind('notes','submit', async ()=>{
  const data = await api('capture',{text:el('dump').value});
  const issues = (data.issues || []).map(x=>typeof x==='string' ? x : x.message || 'One line needs review.');
  if(!issues.length && data.entries?.length) el('dump').value='';
  const n=data.entries?.length || 0;
  el('feedback').textContent=['Saved ' + n + ' expression' + (n===1 ? '.' : 's.'),...issues].join('\n');
  await loadEntries();
});
bind('single','submit',async ()=>{
  const french=el('fr').value.trim(), meaning=el('en').value.trim();
  if(!french || !meaning) throw new Error('Enter a French expression and an English meaning.');
  await api('entries',{french,meaning,prompt:'How would you say "'+meaning+'" in French?',context:'',variants:[],scope:'expression',source:{title:el('source').value.trim(),line:el('line').value.trim()}});
  el('feedback').textContent='Saved ' + french + '.'; el('single').reset(); await loadEntries();
});
bind('sync','click',async ()=>{
  await api('sync',{}); await Promise.all([loadEntries(),status()]);
  el('feedback').textContent='Sync finished. Open an expression for its delivery status.';
});
bind('pair','click',async ()=>{
  if(!token) token=(await api('session')).token;
  el('key').value=token; el('copy-result').textContent=''; el('pairing').showModal();
});
el('close').onclick=()=>el('pairing').close();
el('pairing').addEventListener('close',()=>{el('key').value='';});
el('copy').onclick=async ()=>{
  try {await navigator.clipboard.writeText(token); el('copy-result').textContent='Pairing key copied.';}
  catch {el('key').select(); el('copy-result').textContent='Key selected. Use your device’s Copy command.';}
};
async function start() {
  try {
    token=(await api('session')).token;
    await Promise.all([loadEntries(),status()]);
  } catch(error) {el('entries').textContent='Collection unavailable. Refresh to try again.'; el('status').textContent=error.message;}
}
start();
