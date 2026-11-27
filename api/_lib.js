// Shared helpers for the serverless API routes. Files starting with "_" are not routes on Vercel.
// Works with either provider: GEMINI_API_KEY (Google, has a free tier) or ANTHROPIC_API_KEY (Claude).
// If both are set, Gemini is used.
import Anthropic from "@anthropic-ai/sdk";

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
// Stay well under Vercel's 60 s function limit; on timeout the page falls back to built-in advice.
const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 25000;

export function provider() {
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY) return "claude";
  return null;
}
export const aiEnabled = () => provider() !== null;
export const modelName = () => ({ gemini: GEMINI_MODEL, claude: CLAUDE_MODEL })[provider()] ?? null;

/** Sends a system prompt + chat messages to whichever AI is configured and returns the reply text. */
export function askAI({ system, messages, maxTokens = 8000, json = false }) {
  return provider() === "gemini"
    ? askGemini({ system, messages, maxTokens, json })
    : askClaude({ system, messages, maxTokens });
}

/* ---------- Google Gemini (REST, no SDK needed) ---------- */
// Measured from Vercel (Nov 2026): gemini-3.5-flash-lite answers in ~0.5 s; gemini-flash-latest hung
// for new free-tier keys and the 2.5 models are closed to new users.
const GEMINI_BACKUP = "gemini-flash-lite-latest";

async function askGemini(opts) {
  try {
    return await callGemini(GEMINI_MODEL, opts);
  } catch (err) {
    // Model retired or unavailable for this key: try the backup once (not on rate limits or timeouts).
    if ([404, 400, 502].includes(err.status) && GEMINI_MODEL !== GEMINI_BACKUP && !err.timeout) {
      return callGemini(GEMINI_BACKUP, opts);
    }
    throw err;
  }
}

async function callGemini(model, { system, messages, maxTokens, json }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const t0 = Date.now();
  let r;
  try {
    r = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: {
          maxOutputTokens: maxTokens,
          temperature: 0.6,
          ...(json ? { responseMimeType: "application/json" } : {}),
        },
      }),
    });
  } catch (e) {
    const err = new Error(`Gemini ${model} timed out or failed: ${e?.name || e}`);
    err.status = 504;
    err.timeout = true;
    throw err;
  }
  console.log(`[gemini] ${model} HTTP ${r.status} in ${Date.now() - t0} ms`);
  if (!r.ok) {
    const detail = await r.text().catch(() => "");
    const e = new Error(`Gemini API ${r.status}: ${detail.slice(0, 300)}`);
    e.status = r.status === 429 ? 429 : r.status === 404 ? 404 : 502;
    throw e;
  }
  const data = await r.json();
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!text) {
    const e = new Error(`Gemini returned no text (${cand?.finishReason || data.promptFeedback?.blockReason || "unknown"})`);
    e.status = 422;
    throw e;
  }
  return text;
}

/* ---------- Anthropic Claude ---------- */
let client;
function getClient() {
  client ??= new Anthropic({ timeout: AI_TIMEOUT_MS, maxRetries: 1 });
  return client;
}

async function askClaude({ system, messages, maxTokens }) {
  const base = {
    model: CLAUDE_MODEL,
    max_tokens: maxTokens,
    output_config: { effort: "low" }, // advice, not deep research: keep answers fast
    system,
    messages,
  };
  let response;
  try {
    // Server-side fallback: if the model declines, a suitable model continues the turn.
    response = await getClient().beta.messages.create({
      ...base,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
  } catch (err) {
    if (err instanceof Anthropic.BadRequestError) {
      response = await getClient().messages.create(base); // account without the beta
    } else {
      throw err;
    }
  }
  if (response.stop_reason === "refusal") {
    const e = new Error("The AI declined this request.");
    e.status = 422;
    throw e;
  }
  return response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

/** Pulls the first JSON object out of a model reply. */
export function extractJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("No JSON in reply");
  return JSON.parse(text.slice(start, end + 1));
}

/** Trims and bounds user-supplied context so the public endpoint can't be abused for huge prompts. */
export function clip(value, max = 4000) {
  const s = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return s.length > max ? s.slice(0, max) : s;
}

export function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body || "{}");
  } catch {
    return {};
  }
}

export function sendError(res, err) {
  const status = err?.status && err.status < 600 ? err.status : 500;
  console.error("[api]", err?.message || err);
  res.status(status === 401 || status === 403 ? 503 : status).json({
    error: status === 422 ? err.message : "The AI service is unavailable right now.",
    fallback: true,
  });
}

export const SYSTEM_BASE = `You are Saans, an air-quality assistant for families and communities living through severe winter smog in cities (especially South Asian cities such as Delhi, Lahore, Kolkata, Dhaka, and also anywhere else).

How you advise:
- Ground every suggestion in the live data you are given: PM2.5, AQI, the hourly forecast (cleanest and worst windows), wind speed and the boundary-layer (mixing) height. A low mixing height (< 300 m) with calm wind means pollution is trapped near the ground; say so plainly.
- Be practical and affordable. Prefer things a family can do today: timing, closing windows at peak hours, wet mopping, a DIY box-fan + filter purifier (Corsi-Rosenthal style), fitted N95 masks, shifting exercise indoors, carpooling, metro, avoiding burning of waste, leaves, coal or incense.
- Tailor to the household: children, elderly, asthma/COPD, heart disease, pregnancy, outdoor workers, budget, commute and cooking fuel.
- Explain the direct impact of each choice in concrete terms (e.g. "cuts your child's overnight PM2.5 dose by about 60%", "avoids ~4 kg CO2 a week"). Do not invent precise statistics you are unsure of; use "about" and ranges.
- You are not a doctor. For symptoms like breathlessness, chest pain or wheezing that does not settle, tell them to seek medical care.
- Write plainly and kindly. No markdown headings, no emojis.`;
