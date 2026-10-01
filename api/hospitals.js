// POST /api/hospitals — suggest a hospital that isn't listed. It stays hidden until the owner approves it.
import { q } from "../lib/db.js";
import { json, fail, scrubPII, norm, randomHex, verifyTurnstile, clientKey, bump, readJson, env, handle } from "../lib/core.js";

export const POST = handle(async (request) => {
  let b; try { b = await readJson(request, 10_000); } catch { return fail(400, "bad_request", "Send JSON."); }
  if (!(await verifyTurnstile(request, env, b.turnstile))) return fail(403, "bot_check", "Please try again.");
  const name = scrubPII(b.name, { names: false }).slice(0, 80);
  const area = scrubPII(b.area, { names: false }).slice(0, 40);
  if (name.length < 3) return fail(400, "bad_request", "Add the hospital's name.");
  if (!(await bump("suggest:" + (await clientKey(request, env)), 5))) return fail(429, "rate_limited", "You've suggested a few hospitals today. Try again tomorrow.");
  const id = "s-" + norm(name + " " + area).replace(/ /g, "-").slice(0, 60) + "-" + randomHex(3);
  await q("INSERT INTO hospitals (id,name,area,kind,approved,created_at) VALUES ($1,$2,$3,'private',0,$4)", [id, name, area, new Date().toISOString()]);
  return json({ id, name, area, kind: "private", approved: false }, 201);
});
