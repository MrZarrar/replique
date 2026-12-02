// Pronunciation audio for Anki cards.
// This uses Google Translate's free text-to-speech endpoint. It is unofficial, can change or be
// rate limited without notice, and takes at most 200 characters per request.
const LIMIT = 200;
const agent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// Cut text into pieces of at most 200 characters, preferring sentence ends, then spaces.
export function chunks(text) {
  const out = [];
  let line = "";
  const add = (part) => {
    if ((line + " " + part).trim().length > LIMIT) {
      if (line) out.push(line);
      line = part;
    } else line = (line + " " + part).trim();
  };
  for (const sentence of String(text).trim().split(/(?<=[.!?…;:])\s+/u))
    if (sentence.length <= LIMIT) add(sentence);
    else
      for (const word of sentence.split(/\s+/u))
        for (let i = 0; i < word.length || i === 0; i += LIMIT)
          add(word.slice(i, i + LIMIT));
  if (line) out.push(line);
  return out.filter(Boolean);
}

export async function speak(text, fetchImpl = fetch) {
  const parts = chunks(text);
  if (!parts.length) throw new Error("There is no text to speak.");
  const audio = [];
  for (const part of parts) {
    const response = await fetchImpl(
      "https://translate.google.com/translate_tts?ie=UTF-8&tl=fr&client=tw-ob&q=" +
        encodeURIComponent(part),
      {
        redirect: "error",
        headers: { "user-agent": agent },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw new Error("Speech returned HTTP " + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) throw new Error("Speech returned no audio.");
    audio.push(bytes);
  }
  return Buffer.concat(audio);
}
