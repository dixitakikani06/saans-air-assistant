// POST /api/chat  -> follow-up questions answered with the live air context
import { aiEnabled, askClaude, clip, readBody, sendError, SYSTEM_BASE } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  if (!aiEnabled()) return res.status(503).json({ error: "AI not configured", fallback: true });

  const body = readBody(req);
  const history = Array.isArray(body.messages) ? body.messages.slice(-10) : [];
  const messages = history
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: clip(m.content, 2000) }));
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    return res.status(400).json({ error: "Send at least one user message." });
  }

  const system = `${SYSTEM_BASE}

Current context (live data the user is looking at):
Place: ${clip(body.place, 120)}
${clip(body.air, 3000)}
Household: ${clip(body.profile, 1500)}

Answer in ${clip(body.language || "English", 40)}. Keep answers under 150 words unless asked for detail. Use short paragraphs or a short list.`;

  try {
    const reply = await askClaude({ system, messages, maxTokens: 3000 });
    res.status(200).json({ reply });
  } catch (err) {
    sendError(res, err);
  }
}
