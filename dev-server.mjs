// Local dev server that mimics Vercel: static files + /api/*.js handlers.  Run: npm run dev
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith("/api/")) {
    const name = url.pathname.slice(5).replace(/[^a-z0-9-]/gi, "");
    if (!name || name.startsWith("_")) return end(res, 404, "Not found");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    req.body = raw ? safeJson(raw) : {};
    res.status = (code) => ((res.statusCode = code), res);
    res.json = (obj) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(obj)); };
    try {
      const mod = await import(pathToFileURL(join(root, "api", `${name}.js`)).href);
      return await mod.default(req, res);
    } catch (e) {
      console.error(e);
      return end(res, 404, "Not found");
    }
  }
  const rel = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^([/\\])+/, "");
  if (rel.startsWith("..") || rel.startsWith("api") || rel.startsWith("node_modules")) return end(res, 404, "Not found");
  try {
    const body = await readFile(join(root, rel));
    res.writeHead(200, { "Content-Type": TYPES[extname(rel)] || "application/octet-stream" });
    res.end(body);
  } catch {
    end(res, 404, "Not found");
  }
}).listen(PORT, () => console.log(`Saans running at http://localhost:${PORT}  (AI ${process.env.ANTHROPIC_API_KEY ? "on" : "off: set ANTHROPIC_API_KEY to enable"})`));

function end(res, code, msg) { res.statusCode = code; res.end(msg); }
function safeJson(s) { try { return JSON.parse(s); } catch { return {}; } }
