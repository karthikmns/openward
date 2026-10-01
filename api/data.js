// GET /api/data — every hospital and review the visitor may see, in one call.
import { q } from "../lib/db.js";
import { json, isAdmin, env, handle } from "../lib/core.js";

export const GET = handle(async (request) => {
  const admin = isAdmin(request, env);
  const hs = await q(admin ? "SELECT id,name,area,kind,approved FROM hospitals" : "SELECT id,name,area,kind,approved FROM hospitals WHERE approved=1");
  const rs = await q(admin
    ? "SELECT * FROM reviews ORDER BY created_at DESC LIMIT 5000"
    : "SELECT r.* FROM reviews r JOIN hospitals h ON h.id=r.hospital_id WHERE r.hidden=0 AND h.approved=1 ORDER BY r.created_at DESC LIMIT 5000");
  return json({
    admin,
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
  });
});
