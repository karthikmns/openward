// GET /sitemap.xml (rewritten here by vercel.json) — the home page and every approved hospital page.
import { q } from "../lib/db.js";
import { handle } from "../lib/core.js";

export const GET = handle(async () => {
  const rows = await q(`SELECT h.id, MAX(r.created_at) AS last FROM hospitals h
    LEFT JOIN reviews r ON r.hospital_id = h.id AND r.hidden = 0
    WHERE h.approved = 1 GROUP BY h.id ORDER BY h.id`);
  const today = new Date().toISOString().slice(0, 10);
  const urls = [`  <url><loc>https://openward.net/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`]
    .concat(rows.map((r) => `  <url><loc>https://openward.net/hospitals/${r.id}</loc>${r.last ? `<lastmod>${String(r.last).slice(0, 10)}</lastmod>` : ""}<changefreq>weekly</changefreq></url>`));
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`, {
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400" },
  });
});
