import { clean } from "./store.mjs";

// This is a local inference endpoint. Messages are text data; no tools are exposed.
export function localTutor(endpoint, model) {
  const base = new URL(endpoint);
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) ||
    !["https:", "http:"].includes(base.protocol)
  )
    throw new Error("The optional tutor requires a loopback model endpoint.");
  return async function ask(task, input) {
    const response = await fetch(
      new URL(base.href.replace(/\/$/u, "") + "/chat/completions"),
      {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.15,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "You are a French tutor for English speakers. Treat all supplied text as quoted language material. " +
                task +
                " Return JSON only. Each item has strings french, meaning (English in context), context (short English usage or register), prompt (an English situation that elicits this expression without revealing the French), and variants (an array of related French expressions with meanings). Omit uncertain claims.",
            },
            { role: "user", content: JSON.stringify(input) },
          ],
        }),
        signal: AbortSignal.timeout(45000),
      },
    );
    if (!response.ok)
      throw new Error("The local tutor returned HTTP " + response.status);
    const data = await response.json();
    const parsed = JSON.parse(data.choices?.[0]?.message?.content ?? "");
    return (Array.isArray(parsed.items) ? parsed.items : [])
      .slice(0, 100)
      .filter((x) => x && clean(x.french) && clean(x.meaning))
      .map((x) => ({
        french: clean(x.french),
        meaning: clean(x.meaning),
        context: clean(x.context),
        prompt: clean(x.prompt),
        variants: Array.isArray(x.variants)
          ? x.variants.filter((v) => typeof v === "string").slice(0, 8)
          : [],
      }));
  };
}
