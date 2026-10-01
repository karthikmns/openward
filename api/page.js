// GET /hospitals/:id (rewritten here by vercel.json) — the same app page, but with this hospital's
// own title, description, link preview and a readable summary already in the HTML, so Google can index it
// and links shared on WhatsApp show the hospital's name.
import fs from "node:fs";
import path from "node:path";
import { q, one } from "../lib/db.js";
import { handle } from "../lib/core.js";

const SITE = "https://openward.net";
let template = null;
const loadTemplate = () => template || (template = fs.readFileSync(path.join(process.cwd(), "public", "index.html"), "utf8"));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lakh = (n) => (n == null ? "" : n >= 1e5 ? "₹" + (n / 1e5).toFixed(2).replace(/\.?0+$/, "") + "L" : "₹" + Math.round(n).toLocaleString("en-IN"));
const median = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (n, d) => (d ? Math.round((n / d) * 100) : null);
const EST = { same: "About the same as estimate", bit: "A bit higher than estimate", much: "Much higher than estimate", none: "No estimate given" };
const WAIT = { lt2: "Discharge under 2 h", "2to5": "Discharge 2–5 h", gt5: "Discharge over 5 h" };

function notFound() {
  return new Response(null, { status: 302, headers: { location: "/", "cache-control": "public, s-maxage=300" } });
}

export const GET = handle(async (request) => {
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^[a-z0-9-]{3,120}$/.test(id)) return notFound();
  const [h, rs] = await Promise.all([
    one("SELECT id,name,area,kind FROM hospitals WHERE id=$1 AND approved=1", [id]),
    q("SELECT category,final_bill,estimate,discharge,go_again,tip,bill_backed,month FROM reviews WHERE hospital_id=$1 AND hidden=0 ORDER BY bill_backed DESC, created_at DESC LIMIT 500", [id]),
  ]);
  if (!h) return notFound();

  const label = h.area ? `${h.name}, ${h.area}` : h.name;
  const url = `${SITE}/hospitals/${h.id}`;
  const n = rs.length, backed = rs.filter((r) => r.bill_backed).length;
  const byCat = {};
  rs.forEach((r) => { (byCat[r.category] = byCat[r.category] || []).push(Number(r.final_bill)); });
  const cats = Object.entries(byCat).sort((a, b) => b[1].length - a[1].length);
  const withEst = rs.filter((r) => r.estimate && r.estimate !== "none");
  const again = pct(rs.filter((r) => r.go_again).length, n);
  const over = pct(withEst.filter((r) => r.estimate !== "same").length, withEst.length);

  const title = `${label}: real bills and patient reviews | Open Ward`;
  const desc = n
    ? `${n} patient review${n > 1 ? "s" : ""} of ${label}, Hyderabad${backed ? `, ${backed} backed by a real bill` : ""}. ${cats[0] ? `Typical ${cats[0][0]} bill ${lakh(median(cats[0][1]))}. ` : ""}See what families paid, how discharge went, and whether they'd go back.`
    : `What families paid and how their stay went at ${label}, Hyderabad. Be the first to share your experience, or check your own hospital bill for errors. Free, no sign-up.`;

  const summary = `
   <a class="linkbtn" href="/" id="h-back">← All hospitals</a>
   <div class="card hhead">
     <span class="label">${h.kind === "government" ? "Government hospital" : "Private hospital"} · ${esc(h.area)}</span>
     <h2>${esc(h.name)}</h2>
     <p class="muted small">${n ? `${n} review${n > 1 ? "s" : ""}, ${backed} with a bill` : "No reviews yet"}</p>
     <div class="row"><a class="btn" href="/#v-share">${n ? "Add your review" : "Write the first review"}</a></div>
   </div>
   ${n ? `
   <div style="display:grid;gap:8px"><h3>What people paid here</h3>
     <div class="costs"><div class="ch"><span>Treatment</span><span>Typical final bill</span></div>
     ${cats.map(([c, v]) => `<div class="crow"><span>${esc(c)}<span class="sm">${v.length} bill${v.length > 1 ? "s" : ""}</span></span><span class="m">${lakh(median(v))}</span></div>`).join("")}
     </div></div>
   <div class="stats3">
     <div><b>${again ?? "—"}${again == null ? "" : "%"}</b><span>would come back</span></div>
     <div><b>${over ?? "—"}${over == null ? "" : "%"}</b><span>paid more than the estimate</span></div>
     <div><b>${pct(rs.filter((r) => r.discharge === "gt5").length, n)}%</b><span>waited 5h+ to be discharged</span></div>
   </div>
   <h3>Reviews</h3>
   <div class="entries">${rs.slice(0, 20).map((r) => `<article class="entry">
     <div class="chips">${r.bill_backed ? '<span class="chip ok">✓ Bill-backed</span>' : '<span class="chip">No bill</span>'}<span class="chip">${esc(r.category)}</span></div>
     <div class="facts"><span>Final bill <b>${lakh(Number(r.final_bill))}</b></span></div>
     <div class="verdicts"><span class="v">${esc(EST[r.estimate] || "")}</span><span class="v">${esc(WAIT[r.discharge] || "")}</span><span class="v">${r.go_again ? "Would go again" : "Would not go again"}</span></div>
     ${r.tip ? `<p>“${esc(r.tip)}”</p>` : ""}</article>`).join("")}</div>`
     : `<div class="card empty"><p class="muted">If you or your family stayed here, your review could save the next family money and worry.</p></div>`}`;

  const ld = { "@context": "https://schema.org", "@type": "Hospital", name: h.name, url,
    address: { "@type": "PostalAddress", addressLocality: h.area || "Hyderabad", addressRegion: "Telangana", addressCountry: "IN" } };

  let html = loadTemplate()
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(label)} · Open Ward">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${url}">`)
    .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`)
    .replace("</head>", `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>\n</head>`)
    .replace('<div id="h-list-view" style="display:grid;gap:14px">', '<div id="h-list-view" hidden style="display:grid;gap:14px">')
    .replace('<div id="h-detail-view" hidden style="display:grid;gap:16px"></div>', `<div id="h-detail-view" style="display:grid;gap:16px">${summary}</div>`);

  return new Response(html, { status: 200, headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "public, max-age=0, s-maxage=300, stale-while-revalidate=86400",
  } });
});
