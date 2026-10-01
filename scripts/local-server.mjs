// Runs Open Ward locally the way Vercel does: files from public/, functions from api/.
// Uses an in-memory Postgres unless DATABASE_URL is set. Usage: node scripts/local-server.mjs
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
if (!process.env.DATABASE_URL) process.env.PGLITE_TEST = "1";
const routes = [
  [/^\/api\/data$/, "api/data.js"],
  [/^\/api\/hospitals$/, "api/hospitals.js"],
  [/^\/api\/reviews$/, "api/reviews.js"],
  [/^\/api\/reviews\/[^/]+$/, "api/reviews/[id].js"],
  [/^\/api\/admin$/, "api/admin.js"],
  [/^\/api\/read-bill$/, "api/read-bill.js"],
  [/^\/api\/page$/, "api/page.js"],
  [/^\/api\/sitemap$/, "api/sitemap.js"],
];
// Same rewrites as vercel.json
const rewrite = (u) => {
  const m = u.pathname.match(/^\/hospitals\/([^/]+)\/?$/);
  if (m) { u.pathname = "/api/page"; u.searchParams.set("id", m[1]); }
  if (u.pathname === "/sitemap.xml") u.pathname = "/api/sitemap";
  return u;
};
const port = Number(process.env.PORT || 3000);
http.createServer(async (req, res) => {
  const url = rewrite(new URL(req.url, `http://localhost:${port}`));
  const hit = routes.find(([re]) => re.test(url.pathname));
  if (hit) {
    const mod = await import(pathToFileURL(path.join(root, hit[1])).href);
    const fn = mod[req.method];
    if (!fn) { res.writeHead(405); return res.end(); }
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const r = await fn(new Request(url, { method: req.method, headers: { ...req.headers, "x-forwarded-for": req.socket.remoteAddress }, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  const file = path.join(root, "public", url.pathname === "/" ? "index.html" : url.pathname);
  if (file.startsWith(path.join(root, "public")) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    const types = { ".html": "text/html; charset=utf-8", ".jpg": "image/jpeg", ".txt": "text/plain; charset=utf-8" };
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
    return fs.createReadStream(file).pipe(res);
  }
  res.writeHead(404); res.end("Not found");
}).listen(port, () => console.log(`Open Ward running at http://localhost:${port}`));
