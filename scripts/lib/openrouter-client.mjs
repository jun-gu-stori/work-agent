/**
 * OpenRouter chat completions client.
 */
export const DEFAULT_OPENROUTER_MODEL = "deepseek/deepseek-chat-v3-0324";

export async function chatCompletion({
  model,
  messages,
  responseFormat,
  temperature,
}) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey || !String(apiKey).trim()) {
    throw new Error(
      "OPENROUTER_API_KEY environment variable is required. Set it to call OpenRouter.",
    );
  }

  const resolvedModel =
    model || process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL;

  const body = {
    model: resolvedModel,
    messages,
  };
  if (temperature !== undefined) {
    body.temperature = temperature;
  }
  if (responseFormat) {
    body.response_format = responseFormat;
  }

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://github.com/work-agent",
      "X-Title": "work-agent",
    },
    body: JSON.stringify(body),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(
      "OpenRouter API error " + res.status + " " + res.statusText + ": " + rawText.slice(0, 800),
    );
  }

  let raw;
  try {
    raw = JSON.parse(rawText);
  } catch {
    throw new Error("OpenRouter returned non-JSON body: " + rawText.slice(0, 300));
  }

  const content = raw.choices?.[0]?.message?.content ?? "";
  const usage = raw.usage ?? {};

  return {
    content,
    usage: {
      prompt_tokens: usage.prompt_tokens ?? 0,
      completion_tokens: usage.completion_tokens ?? 0,
      total_tokens: usage.total_tokens ?? 0,
    },
    model: raw.model ?? resolvedModel,
    raw,
  };
}
