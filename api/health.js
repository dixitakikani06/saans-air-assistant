// GET /api/health -> tells the front end whether the AI is configured
import { aiEnabled, MODEL } from "./_lib.js";

export default function handler(req, res) {
  res.status(200).json({ ai: aiEnabled(), model: aiEnabled() ? MODEL : null });
}
