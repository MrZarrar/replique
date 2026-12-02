// Run with Playwright installed and its Chromium downloaded.
import assert from "node:assert/strict";
import { createService } from "../src/server.mjs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const extension = fileURLToPath(new URL("../extension", import.meta.url));
const service = createService({ dbPath: ":memory:" });
await service.listen(43117);
let context;
try {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
  const page = await context.newPage();
  await page.goto("chrome://extensions");
  const id = await page
    .locator("extensions-item")
    .filter({ hasText: "Réplique" })
    .getAttribute("id");
  assert.ok(id);
  const settings = await context.newPage();
  const root = "chrome-extension://" + id;
  const app = await context.newPage();
  await app.goto(service.url);
  await app.getByRole("button", { name: "Pair extension" }).click();
  // The key is filled after an async session fetch; the dialog opens only then.
  await app.locator("#pairing[open]").waitFor();
  const pairing = await app.getByLabel("Pairing key").inputValue();
  assert.ok(pairing.length >= 24);
  const forbidden = await fetch(service.url + "/api/entries", {
    headers: { Authorization: "Bearer " + pairing },
  });
  assert.equal(
    forbidden.status,
    403,
    "The browser extension key must not allow listing the whole collection.",
  );
  await app.getByRole("button", { name: "Close", exact: true }).click();
  await settings.goto(root + "/settings.html");
  await settings.waitForFunction(
    () => !!document.querySelector("form").onsubmit,
  );
  await settings.locator("#secret").fill(pairing);
  await settings.getByText("Save settings").click();
  await settings.locator("#status").filter({ hasText: /./ }).waitFor();
  assert.equal(
    await settings.locator("#status").textContent(),
    "Saved. Réplique is reachable.",
  );
  await context.route("http://127.0.0.1:43118/watch", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<title>Fixture film</title><video width="640" height="360"></video>',
    }),
  );
  const film = await context.newPage();
  await film.goto("http://127.0.0.1:43118/watch");
  await film.evaluate(async () => {
    const video = document.querySelector("video");
    const audio = new AudioContext({ sampleRate: 8000 });
    const dest = audio.createMediaStreamDestination();
    const recorder = new MediaRecorder(dest.stream);
    const chunks = [];
    const recorded = new Promise((resolve) => {
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = () =>
        resolve(new Blob(chunks, { type: recorder.mimeType }));
    });
    const oscillator = audio.createOscillator();
    oscillator.connect(dest);
    oscillator.start();
    recorder.start();
    await audio.resume();
    await new Promise((resolve) => setTimeout(resolve, 350));
    recorder.stop();
    oscillator.stop();
    video.src = URL.createObjectURL(await recorded);
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = reject;
    });
    const track = video.addTextTrack("subtitles", "French", "fr");
    track.mode = "showing";
    track.addCue(new VTTCue(0, 1, "Ça marche."));
    video.muted = true;
    await video.play();
    await new Promise((resolve) => setTimeout(resolve, 50));
    video.pause();
    await audio.close();
  });
  await film.bringToFront();
  // The toolbar popup reads the active video tab. Open its document in a background tab
  // so Chromium headless can inspect its actual extension-origin controls.
  const created = context.waitForEvent("page");
  await settings.evaluate(() =>
    chrome.tabs.create({
      active: false,
      url: chrome.runtime.getURL("popup.html"),
    }),
  );
  const popup = await created;
  await popup.locator("#status").filter({ hasText: /./ }).waitFor();
  await popup.waitForFunction(
    () => !document.querySelector("#status").textContent.startsWith("Reading"),
  );
  assert.equal(
    await popup.locator("#line").textContent(),
    "Ça marche.",
    await popup.locator("#status").textContent(),
  );
  // Hold one real lookup until the learner has selected a different expression.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let dispatched;
  const pending = new Promise((resolve) => {
    dispatched = resolve;
  });
  await popup.route(
    "**/api/explain",
    async (route) => {
      dispatched();
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  await popup.locator("#expression").fill("Ça");
  await popup.locator("#explain").click();
  await pending;
  await popup.locator("#expression").fill("marche");
  release();
  await popup.waitForFunction(
    () => !document.querySelector("#explain").disabled,
  );
  assert.equal(
    await popup.locator("#detail").isHidden(),
    true,
    "Outdated lookup must not expose its save form.",
  );
  await popup.locator("#expression").fill("marche");
  await popup.locator("#explain").click();
  await popup
    .getByRole("button", { name: "Study Ça marche", exact: true })
    .click();
  await popup.waitForFunction(
    () =>
      document.querySelector("#expression").value === "Ça marche" &&
      !!document.querySelector("#meaning").value &&
      !document.querySelector("#detail").hidden,
  );
  await popup.locator("#expression").fill("marche");
  await popup.locator("#explain").click();
  await popup.locator("#meaning").fill("works");
  await popup.locator("#save").click();
  await popup.getByText("Saved to Palace.").waitFor();
  await popup.locator("#replay").click();
  await popup.getByText("Replaying the subtitle.").waitFor();
  await film.evaluate(async () => {
    const v = document.querySelector("video");
    v.pause();
    v.currentTime = 0.02;
    await new Promise((resolve) =>
      v.addEventListener("seeked", resolve, { once: true }),
    );
  });
  await film.bringToFront();
  await popup.locator("#overlay").click();
  const strip = film.getByRole("main", { name: "Réplique study subtitles" });
  await strip.getByText("marche.", { exact: true }).click();
  await strip
    .getByRole("button", { name: "Study Ça marche", exact: true })
    .click();
  await strip.getByText("Ça marche", { exact: true }).waitFor();
  await strip.getByRole("button", { name: "Study full line" }).click();
  await strip.getByRole("button", { name: "Send to Palace" }).click();
  await strip.getByText("Saved to Palace.").waitFor();

  // A different scene contributes a second source to the existing expression.
  await strip.getByRole("button", { name: "Back to video" }).click();
  await film.evaluate(async () => {
    const video = document.querySelector("video");
    video.pause();
    video.currentTime = 0.02;
    await new Promise((resolve) =>
      video.addEventListener("seeked", resolve, { once: true }),
    );
    video.textTracks[0].cues[0].text = "Tout marche bien.";
    document.title = "Second scene";
  });
  // Back to video closed the panel. The shortcut opens it again, as Alt+S does.
  await settings.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "http://127.0.0.1:43118/*" });
    await chrome.tabs.sendMessage(tab.id, { type: "command", name: "toggle-study" });
  });
  await strip.getByText("marche", { exact: true }).click();
  await strip.getByRole("button", { name: "Add example" }).click();
  await strip.getByText("Example added to the existing entry.").waitFor();

  await app.close();
  const reopened = await context.newPage();
  await reopened.goto(service.url);
  await reopened
    .getByRole("heading", { name: "Ça marche.", exact: true })
    .waitFor();
  const entry = reopened
    .locator("article")
    .filter({
      has: reopened.getByRole("heading", { name: "marche", exact: true }),
    });
  await entry.getByText("Details and sources").click();
  assert.deepEqual(await entry.locator("blockquote p").allTextContents(), [
    "Ça marche.",
    "Tout marche bien.",
  ]);
  assert.equal(await entry.locator("blockquote a").count(), 2);
  const sources = await entry.locator("blockquote a").allTextContents();
  assert.ok(
    sources[0].includes("Fixture film") && sources[1].includes("Second scene"),
  );
  assert.equal(await reopened.locator("#entries article").count(), 2);
  console.log(
    "Chromium and Réplique service passed: scoped pairing, expression and line capture, replay, second source and reopened collection.",
  );
} finally {
  await context?.close();
  await service.close();
}
