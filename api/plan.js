// POST /api/plan  -> personalised daily plan as JSON
import { aiEnabled, askAI, extractJson, clip, readBody, sendError, SYSTEM_BASE } from "./_lib.js";

const FORMAT = `Reply with ONLY a JSON object (no prose before or after) in this exact shape:
{
  "summary": "2 sentences: what today's air means for this household and the single most important thing to do",
  "routine": [ { "time": "e.g. 6:00-9:00", "title": "short action", "detail": "1-2 sentences", "why": "the data or impact behind it" } ],
  "indoor": [ { "title": "short hack", "detail": "how to do it, cost if any", "impact": "expected effect, e.g. 'about 50-70% less PM2.5 in the bedroom'" } ],
  "swaps": [ { "from": "current habit", "to": "lower-emission alternative", "impact": "emissions or exposure avoided, concrete" } ],
  "health": [ { "who": "household member group", "advice": "specific advice for today" } ],
  "community": "1-2 sentences on one thing they can do with neighbours, school or RWA"
}
routine: 5-6 items across the day in time order. indoor: 4-5 items. swaps: 3-4 items. health: one per vulnerable group present (or one general item).`;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  if (!aiEnabled()) return res.status(503).json({ error: "AI not configured", fallback: true });

  const body = readBody(req);
  const language = clip(body.language || "English", 40);
  const prompt = `Live air data for ${clip(body.place, 120)}:
${clip(body.air, 3000)}

Household profile:
${clip(body.profile, 1500)}

Write today's plan in ${language}. Keep JSON keys in English.
${FORMAT}`;

  try {
    const text = await askAI({
      system: SYSTEM_BASE,
      messages: [{ role: "user", content: prompt }],
      maxTokens: 6000,
      json: true,
    });
    const plan = extractJson(text);
    res.status(200).json({ plan, source: "ai" });
  } catch (err) {
    sendError(res, err);
  }
}
