// Run with Playwright installed and its Chromium downloaded.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const extension = fileURLToPath(new URL('../extension', import.meta.url));
const context = await chromium.launchPersistentContext('', {
  channel:'chromium', headless:true,
  args:['--disable-extensions-except=' + extension, '--load-extension=' + extension]
});
try {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  const id = await page.locator('extensions-item').filter({hasText:'Palace French'}).getAttribute('id');
  assert.ok(id);
  const settings = await context.newPage();
  const root = 'chrome-extension://' + id;
  let saved;
  await context.route('http://127.0.0.1:43117/api/**', async route => {
    assert.equal(route.request().headers().authorization, 'Bearer test-only');
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON();
    const data = path.endsWith('explain') ? { french:body.text, meaning:'works', variants:['marcher'], context:'A plan succeeds.', prompt:'What works?', known:true, previous:[{id:'existing-test',meaning:'earlier sense',example:{line:'old line',title:'earlier film'}}] } : {};
    if (path.endsWith('entries')) saved = body;
    await route.fulfill({json:data});
  });
  await settings.goto(root + '/settings.html');
  await settings.waitForFunction(() => !!document.querySelector('form').onsubmit);
  await settings.locator('#secret').fill('test-only');
  await settings.getByText('Save settings').click();
  await settings.locator('#status').filter({hasText:/./}).waitFor();
  assert.equal(await settings.locator('#status').textContent(), 'Saved. Palace is reachable.');
  await context.route('http://127.0.0.1:43118/watch', route => route.fulfill({
    contentType:'text/html',body:'<title>Fixture film</title><video width="640" height="360"></video>'
  }));
  const film = await context.newPage();
  await film.goto('http://127.0.0.1:43118/watch');
  await film.evaluate(async () => {
    const video = document.querySelector('video');
    const audio = new AudioContext({sampleRate:8000});
    const dest = audio.createMediaStreamDestination();
    const recorder = new MediaRecorder(dest.stream);
    const chunks = [];
    const recorded = new Promise(resolve => {
      recorder.ondataavailable = e => chunks.push(e.data);
      recorder.onstop = () => resolve(new Blob(chunks, {type:recorder.mimeType}));
    });
    const oscillator = audio.createOscillator();
    oscillator.connect(dest);
    oscillator.start();
    recorder.start();
    await audio.resume();
    await new Promise(resolve => setTimeout(resolve, 350));
    recorder.stop();
    oscillator.stop();
    video.src = URL.createObjectURL(await recorded);
    await new Promise((resolve,reject) => { video.onloadeddata = resolve; video.onerror = reject; });
    const track = video.addTextTrack('subtitles','French','fr');
    track.mode = 'showing';
    track.addCue(new VTTCue(0, 1, 'Ça marche.'));
    video.muted = true;
    await video.play();
    await new Promise(resolve => setTimeout(resolve,50));
    video.pause();
    await audio.close();
  });
  await film.bringToFront();
  // The toolbar popup reads the active video tab. Open its document in a background tab
  // so Chromium headless can inspect its actual extension-origin controls.
  const created = context.waitForEvent('page');
  await settings.evaluate(() => chrome.tabs.create({active:false,url:chrome.runtime.getURL('popup.html')}));
  const popup = await created;
  await popup.locator('#status').filter({hasText:/./}).waitFor();
  await popup.waitForFunction(() => !document.querySelector('#status').textContent.startsWith('Reading'));
  assert.equal(await popup.locator('#line').textContent(), 'Ça marche.', await popup.locator('#status').textContent());
  await popup.locator('#expression').fill('marche');
  await popup.locator('#explain').click();
  await popup.locator('#save').click();
  await popup.getByText('Saved to Palace.').waitFor();
  assert.deepEqual(saved.source, {line:'Ça marche.',title:'Fixture film',url:'http://127.0.0.1:43118/watch',at:0});
  assert.equal(saved.scope, 'expression');
  assert.equal(saved.french, 'marche');
  await popup.locator('#whole').click();
  await popup.locator('#explain').click();
  await popup.locator('#save').click();
  await popup.getByText('Saved to Palace.').waitFor();
  assert.equal(saved.scope,'line');
  assert.equal(saved.french,'Ça marche.');
  await popup.locator('#replay').click();
  await popup.getByText('Replaying the subtitle.').waitFor();
  await film.evaluate(async () => {
    const v = document.querySelector('video');
    v.pause();
    v.currentTime = 0.02;
    await new Promise(resolve => v.addEventListener('seeked',resolve,{once:true}));
  });
  await film.bringToFront();
  await popup.locator('#overlay').click();
  const strip = film.getByRole('main',{name:'Palace study subtitles'});
  await strip.getByText('marche.', {exact:true}).click();
  await strip.getByRole('button',{name:'Send to Palace'}).click();
  await strip.getByText('Saved to Palace.').waitFor();
  assert.equal(saved.french,'marche');
  assert.equal(saved.scope,'expression');
  assert.equal(saved.source.title,'Fixture film');
  await strip.getByRole('button',{name:'Add example'}).click();
  await strip.getByText('Example added to the existing entry.').waitFor();
  assert.equal(saved.existingId,'existing-test');
  assert.equal(saved.source.line,'Ça marche.');
  await strip.getByRole('button',{name:'Study full line'}).click();
  await strip.getByRole('button',{name:'Send to Palace'}).click();
  await strip.getByText('Saved to Palace.').waitFor();
  assert.equal(saved.french,'Ça marche.');
  assert.equal(saved.scope,'line');
  console.log('Chromium extension fixture passed: pairing, toolbar and in-player capture, expression and line saves, replay.');
} finally { await context.close(); }