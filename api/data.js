// GET /api/data — every hospital and review the visitor may see, in one call.
import { q } from "../lib/db.js";
import { json, isAdmin, env, handle } from "../lib/core.js";

export const GET = handle(async (request) => {
  const admin = isAdmin(request, env);
  const [hs, rs] = await Promise.all([
    q(admin ? "SELECT id,name,area,kind,approved FROM hospitals" : "SELECT id,name,area,kind,approved FROM hospitals WHERE approved=1"),
    q(admin
      ? "SELECT * FROM reviews ORDER BY created_at DESC LIMIT 5000"
      : "SELECT r.* FROM reviews r JOIN hospitals h ON h.id=r.hospital_id WHERE r.hidden=0 AND h.approved=1 ORDER BY r.created_at DESC LIMIT 5000"),
  ]);
  // Owner-only usage summary: bill checks (from the daily cap counter) and reviews, today and last 7 days.
  let stats = null;
  if (admin) {
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
    const [reads, revs] = await Promise.all([
      q("SELECT day, n FROM usage WHERE key='read:all' AND day >= $1", [weekAgo]),
      q("SELECT SUBSTRING(created_at,1,10) AS day, COUNT(*)::int AS n FROM reviews WHERE created_at >= $1 GROUP BY 1", [weekAgo]),
    ]);
    const sum = (rows, d) => rows.filter((r) => !d || r.day === d).reduce((a, r) => a + Number(r.n), 0);
    const dbHost = (() => { try { return new URL(env.DATABASE_URL || env.POSTGRES_URL || "").hostname; } catch { return ""; } })();
    stats = { today: { reads: sum(reads, today), reviews: sum(revs, today) }, week: { reads: sum(reads), reviews: sum(revs) }, totalReviews: rs.length,
      server: env.VERCEL_REGION || "", db: (dbHost.match(/\.([a-z]{2}-[a-z]+-\d)\./) || [])[1] || "" };
  }
  return json({
    admin,
    stats,
    hospitals: hs.map((h) => ({ ...h, approved: !!h.approved })),
    reviews: rs.map((r) => ({
      id: r.id, hospitalId: r.hospital_id, month: r.month, category: r.category, days: r.days, payment: r.payment,
      finalBill: Number(r.final_bill), estimate: r.estimate, discharge: r.discharge, goAgain: !!r.go_again, tip: r.tip,
      doctor: r.doctor, dept: r.dept, doctorFromBill: !!r.doctor_from_bill, billBacked: !!r.bill_backed,
      hidden: !!r.hidden, createdAt: r.created_at,
    })),
    config: {
      turnstileSiteKey: env.TURNSTILE_SITE_KEY || "",
      maxImages: Number(env.MAX_PAGES || 5),
      billReading: !!env.ANTHROPIC_API_KEY,
    },
  }, 200, admin
    ? { "cache-control": "no-store" }
    // Public data is served from Vercel's edge cache: instant for visitors, refreshed in the background.
    // The page asks for a fresh copy (?fresh=) right after someone posts, so their own review shows at once.
    : { "cache-control": "public, max-age=0, s-maxage=30, stale-while-revalidate=86400" });
});
