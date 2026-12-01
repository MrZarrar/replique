import { clean } from "./store.mjs";

// French to English through Google Translate. With an API key this uses the official Cloud
// Translation v2 endpoint, which is the stable route. Without one it uses the free web endpoint
// that translate.google.com itself calls: it is unofficial and can change or rate-limit without
// notice, so a key is recommended for steady use.
export async function translate(text, { apiKey, fetchImpl = fetch } = {}) {
  const q = clean(text, 2000);
  if (!q) return { meaning: "", alternatives: [] };
  const init = { redirect: "error", signal: AbortSignal.timeout(8000) };
  if (apiKey) {
    const response = await fetchImpl(
      "https://translation.googleapis.com/language/translate/v2",
      {
        ...init,
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({ q, source: "fr", target: "en", format: "text" }),
      },
    );
    if (!response.ok)
      throw new Error("Google Translate returned HTTP " + response.status);
    const data = await response.json();
    return {
      meaning: clean(data.data?.translations?.[0]?.translatedText),
      alternatives: [],
    };
  }
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=fr&tl=en&dt=t&dt=bd&q=" +
    encodeURIComponent(q);
  const response = await fetchImpl(url, init);
  if (!response.ok)
    throw new Error("Google Translate returned HTTP " + response.status);
  const data = await response.json();
  const meaning = clean(
    (Array.isArray(data?.[0]) ? data[0] : []).map((part) => part?.[0] ?? "").join(""),
  );
  // data[1] lists English alternatives per part of speech: [pos, [words...], ...].
  const alternatives = [
    ...new Set(
      (Array.isArray(data?.[1]) ? data[1] : [])
        .flatMap((group) => (Array.isArray(group?.[1]) ? group[1] : []))
        .map((word) => clean(word, 100))
        .filter((word) => word && word.toLowerCase() !== meaning.toLowerCase()),
    ),
  ].slice(0, 8);
  return { meaning, alternatives };
}
