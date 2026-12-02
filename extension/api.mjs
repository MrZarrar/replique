export async function palace(path, body) {
  const { secret } = await chrome.storage.local.get("secret");
  if (!secret) throw Error("Paste the Réplique pairing key in Settings.");
  const response = await fetch("http://127.0.0.1:43117/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + secret,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
    redirect: "error",
  });
  const data = await response.json();
  if (!response.ok)
    throw Error(
      typeof data.error === "string"
        ? data.error
        : "Réplique returned HTTP " + response.status,
    );
  return data;
}

// Sends a message to the frames of a tab that hold a video. Frames without one stay silent, so an
// empty reply means there is nothing to act on or no script yet: inject once, then ask again.
export async function tellTab(tabId, message) {
  const ask = () => chrome.tabs.sendMessage(tabId, message).catch(() => undefined);
  let reply = await ask();
  if (reply) return reply;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["overlay.js"],
    });
  } catch {
    throw Error("Réplique cannot run on this page.");
  }
  reply = await ask();
  if (!reply) throw Error("Open a desktop video first.");
  return reply;
}

// Lists the extension's keyboard shortcuts with their current keys.
export async function showShortcuts(list) {
  const commands = await chrome.commands.getAll();
  list.replaceChildren(
    ...commands
      .filter((command) => command.name !== "_execute_action")
      .map((command) => {
        const item = document.createElement("li");
        const key = document.createElement("kbd");
        key.textContent = command.shortcut || "Not set";
        item.append(key, " " + command.description);
        return item;
      }),
  );
}

export const openShortcuts = () =>
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
