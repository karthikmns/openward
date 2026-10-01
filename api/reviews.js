// POST /api/reviews — share a review. The server, not the browser, decides whether it is bill-backed.
import { q, one } from "../lib/db.js";
import { json, fail, CATS, PAYS, EST, WAIT, scrubPII, randomHex, sha256, verifyTurnstile, verifyReceipt,
  brandMatch, docKey, clientKey, bump, readJson, env, handle } from "../lib/core.js";

export const POST = handle(async (request) => {
  let b; try { b = await readJson(request, 20_000); } catch { return fail(400, "bad_request", "Send JSON."); }
  if (!(await verifyTurnstile(request, env, b.turnstile))) return fail(403, "bot_check", "The bot check didn't pass. Please try again.");

  const hospital = await one("SELECT id,name,approved FROM hospitals WHERE id=$1", [String(b.hospitalId || "")]);
  if (!hospital) return fail(400, "bad_request", "Pick a hospital from the list.");
  const finalBill = Math.round(Number(b.finalBill));
  const days = b.days == null || b.days === "" ? null : Math.round(Number(b.days));
  const month = String(b.month || "");
  const thisMonth = new Date().toISOString().slice(0, 7);
  if (!CATS.includes(b.category)) return fail(400, "bad_request", "Choose the treatment.");
  if (!PAYS.includes(b.payment)) return fail(400, "bad_request", "Choose how it was paid.");
  if (!EST.includes(b.estimate) || !WAIT.includes(b.discharge) || typeof b.goAgain !== "boolean") return fail(400, "bad_request", "Answer the three quick questions.");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > thisMonth || month < "2015-01") return fail(400, "bad_request", "Add the month of admission.");
  if (!(finalBill >= 100 && finalBill <= 100_000_000)) return fail(400, "bad_request", "Add the final bill amount.");
  if (days != null && !(days >= 0 && days <= 365)) return fail(400, "bad_request", "Check the number of days.");

  if (!(await bump("review:" + (await clientKey(request, env)), Number(env.REVIEWS_PER_DAY || 10))))
    return fail(429, "rate_limited", "You've shared several reviews today. Thank you! Please try again tomorrow.");

  const doctor = scrubPII(b.doctor, { names: false }).slice(0, 60);
  const dept = scrubPII(b.dept, { names: false }).slice(0, 40);
  const tip = scrubPII(b.tip).slice(0, 280);

  // Bill-backed only with a valid receipt from /api/read-bill whose hospital and total match.
  let billBacked = false, doctorFromBill = false, id = "r-" + randomHex(10);
  const rc = b.receipt ? await verifyReceipt(env, b.receipt) : null;
  if (rc && rc.t && rc.m !== false && brandMatch(hospital.name, rc.h) && Math.abs(finalBill - rc.t) <= Math.max(1, rc.t * 0.01)) {
    billBacked = true;
    doctorFromBill = !!(doctor && rc.d && docKey(doctor) === docKey(rc.d));
    id = "b-" + (await sha256(hospital.id + "|" + rc.k)).slice(0, 32); // one review per bill
    if (await one("SELECT 1 FROM reviews WHERE id=$1", [id])) return fail(409, "duplicate", "This bill has already been shared. Thank you for trying!");
  }

  const removalToken = randomHex(24);
  await q(`INSERT INTO reviews (id,hospital_id,month,category,days,payment,final_bill,estimate,discharge,go_again,tip,doctor,dept,doctor_from_bill,bill_backed,hidden,removal_hash,created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,0,$16,$17)`,
    [id, hospital.id, month, b.category, days, b.payment, finalBill, b.estimate, b.discharge, b.goAgain ? 1 : 0, tip, doctor, dept,
      doctorFromBill ? 1 : 0, billBacked ? 1 : 0, await sha256(removalToken), new Date().toISOString()]);
  return json({ id, billBacked, removalToken, pending: !hospital.approved }, 201);
});
