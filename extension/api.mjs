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
