// GET /api/health -> tells the front end whether an AI provider is configured
import { aiEnabled, provider, modelName } from "./_lib.js";

export default function handler(req, res) {
  res.status(200).json({ ai: aiEnabled(), provider: provider(), model: modelName() });
}
