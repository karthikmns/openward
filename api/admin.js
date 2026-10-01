// POST /api/admin — owner moderation: hide or restore a review, approve or remove a suggested hospital.
import { q } from "../lib/db.js";
import { json, fail, isAdmin, env, handle } from "../lib/core.js";

export const POST = handle(async (request) => {
  if (!isAdmin(request, env)) return fail(403, "forbidden", "Admin key needed.");
  const { action, id } = await request.json().catch(() => ({}));
  const sql = {
    hide: "UPDATE reviews SET hidden=1 WHERE id=$1",
    unhide: "UPDATE reviews SET hidden=0 WHERE id=$1",
    approve: "UPDATE hospitals SET approved=1 WHERE id=$1",
    reject: "DELETE FROM hospitals WHERE id=$1 AND approved=0",
  }[action];
  if (!sql || !id) return fail(400, "bad_request", "Unknown action.");
  await q(sql, [String(id)]);
  return json({ ok: true });
});
