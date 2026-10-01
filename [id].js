// DELETE /api/reviews/:id — the reviewer removes their own review using the private token their browser kept.
// The owner can also delete any review with the admin key.
import { q, one } from "../../lib/db.js";
import { json, fail, sha256, isAdmin, env, handle } from "../../lib/core.js";

export const DELETE = handle(async (request) => {
  const id = decodeURIComponent(new URL(request.url).pathname.split("/").pop() || "");
  const row = await one("SELECT removal_hash FROM reviews WHERE id=$1", [id]);
  if (!row) return json({ ok: true });
  const token = request.headers.get("x-removal-token") || "";
  if (!isAdmin(request, env) && (!token || (await sha256(token)) !== row.removal_hash))
    return fail(403, "forbidden", "Only the person who wrote this review can remove it.");
  await q("DELETE FROM reviews WHERE id=$1", [id]);
  return json({ ok: true });
});
