// POST /api/read-bill — Claude reads covered bill pages and returns findings plus a signed receipt.
// mode "check": full bill check (flags + questions). mode "read": just the facts needed for a review.
// The pages are never stored. Spend is capped per day, and per person.
// Vercel accepts request bodies up to 4.5 MB, so the page shrinks images before sending.
import { one } from "../lib/db.js";
import { json, fail, CATS, PAYS, scrubPII, sha256, signReceipt, verifyTurnstile, clientKey, bump, readJson, norm, env, handle } from "../lib/core.js";

const checkPrompt = (ctx) => `You are helping a patient's family in Hyderabad, India, review a hospital bill. The attached images are pages of one bill, in order, possibly followed by a discharge summary. Some areas may be blacked out by the family to hide personal details; ignore them. Read every line item you can.

Check for these common problems and flag only what the bill actually shows:
1. Duplicate charges: the same item, test or procedure billed more than once on the same date.
2. Charges dated before admission or after discharge.
3. Doctor visits or consultations that exceed what is plausible for the days admitted.
4. Per-day charges (room, nursing, monitoring, RMO) billed for more days than the stay. Hospitals count the discharge day differently; treat one extra day as worth asking, not as an error.
5. Items normally included in room charges or in a stated package but billed separately (nursing, duty doctor, bed linen, routine monitoring). Flag this when a package is mentioned on the bill or by the family.
6. Consumables and admin items that Indian health insurers commonly do not pay (gloves, masks, cotton, admission kit, registration or documentation fees, toiletries, attendant food). Mark these severity "check" and explain that the family will likely pay these, not that the hospital made an error.
7. Medicines or consumables priced above MRP where MRP is printed, or unit prices far above normal for common items.
8. Lump "miscellaneous", "sundry" or "other" charges without detail.
9. If paid by insurance and the room looks expensive, one line explaining that a room above the policy limit can reduce the claim proportionately.
10. Arithmetic: do line items add up to section totals and the final total? Are advances and discounts subtracted?

Rules:
- Be careful and fair. These are questions to ask, not accusations. When unsure, use severity "check" and say so.
- Use severity "high" only for clear evidence of an error that costs the family money, "medium" for something that looks off but may have an explanation.
- If a discharge summary is included, use it only for the treatment category and treating doctor; never return diagnosis or clinical details.
- Never include patient names, IDs, phone numbers, UHID or addresses in your reply, except the bill or invoice number in "billNumber" and the treating doctor's name in "treatingDoctor".
- Amounts in Indian rupees as plain numbers without symbols or commas.
- Keep "why" to one or two plain sentences. Write "ask" as the exact polite question the family can read out at the billing desk.
- If the images are not a hospital bill or are unreadable, set "readable" to false and explain in "summary" what photo would help.
${ctx ? `\nWhat the family told us: ${ctx}\n` : ""}
Reply with only JSON in this shape:
{"readable":true,"hospital":"name and branch as printed, or empty","billNumber":"bill or invoice number as printed, or empty","billDate":"YYYY-MM-DD or empty","admitDate":"YYYY-MM-DD or empty","dischargeDate":"YYYY-MM-DD or empty","days":3,"finalTotal":184650,"paidByInsurance":151200,"payment":"one of: ${PAYS.join(" | ")} | Unknown","category":"one of: ${CATS.join(" | ")}","treatingDoctor":"treating or consultant doctor's name as printed, or empty","department":"that doctor's department, or empty","summary":"2-3 plain sentences","flags":[{"severity":"high","item":"short name","amount":6800,"why":"...","ask":"..."}],"questions":["up to 6 short questions, most important first"],"arithmetic":"one sentence"}
Use null for unknown numbers.`;

const readPrompt = (hospitalLabel) => `Read this Indian hospital bill. The attached images are its pages, in order, possibly followed by a discharge summary. Areas may be blacked out by the family to hide personal details; ignore them. If a discharge summary is included, use it only to pick the treatment category and the treating doctor; never return diagnosis or clinical details. The family says it is from: "${hospitalLabel}".
Reply with only JSON in this shape:
{"isBill":true,"hospitalOnBill":"hospital name and branch as printed","matchesHospital":true,"billNumber":"bill or invoice number as printed, or empty","billDate":"YYYY-MM-DD or empty","admitDate":"YYYY-MM-DD or empty","dischargeDate":"YYYY-MM-DD or empty","days":3,"finalTotal":184650,"paidByInsurance":null,"payment":"one of: ${PAYS.join(" | ")} | Unknown","category":"one of: ${CATS.join(" | ")}","treatingDoctor":"the treating or consultant doctor's name as printed, e.g. Dr. R. Kumar, or empty","department":"that doctor's department or speciality as printed, or empty"}
Rules: "matchesHospital" is true only if the bill is from the same hospital the family named, ignoring small spelling differences; if the branch isn't printed but the hospital name matches, it is true. "finalTotal" is the gross final bill amount before insurance, as a plain number. "isBill" is false if these images are not a hospital bill. Do not include patient names, IDs, phone numbers or addresses anywhere. The treating doctor's name is the only person's name you may include. Use null for unknown numbers.`;

function parseJson(text) {
  try { return JSON.parse(text); } catch {}
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/); if (fence) { try { return JSON.parse(fence[1]); } catch {} }
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch {} }
  return null;
}
const numOrNull = (v) => { const n = Number(String(v ?? "").replace(/[^\d.]/g, "")); return v == null || v === "" || !isFinite(n) ? null : n; };

export const POST = handle(async (request) => {
  if (!env.ANTHROPIC_API_KEY) return fail(503, "reading_off", "Bill reading isn't switched on yet.");
  const maxPages = Number(env.MAX_PAGES || 5);
  let b; try { b = await readJson(request, 4_400_000); } catch (e) { return fail(e.status || 400, "bad_request", "The pages are too large. Try fewer or smaller photos."); }
  if (!(await verifyTurnstile(request, env, b.turnstile))) return fail(403, "bot_check", "The bot check didn't pass. Please try again.");

  const mode = b.mode === "read" ? "read" : "check";
  const images = Array.isArray(b.images) ? b.images : [];
  if (!images.length || images.length > maxPages) return fail(400, "bad_request", `Send 1 to ${maxPages} pages.`);
  for (const im of images) if (typeof im !== "string" || im.length > 4_000_000 || !/^[A-Za-z0-9+/=]+$/.test(im.slice(0, 200))) return fail(400, "bad_request", "One of the pages couldn't be read. Try a JPG or PNG.");

  let hospital = null;
  if (mode === "read") {
    hospital = await one("SELECT id,name,area FROM hospitals WHERE id=$1", [String(b.hospitalId || "")]);
    if (!hospital) return fail(400, "bad_request", "Pick the hospital first.");
  }

  // Limits: per person per day, then the overall daily cap that bounds your API spend.
  if (!(await bump("read:" + (await clientKey(request, env)), Number(env.READS_PER_PERSON || 6))))
    return fail(429, "rate_limited", "You've read several bills today. Please try again tomorrow.");
  if (!(await bump("read:all", Number(env.DAILY_READ_CAP || 100))))
    return fail(429, "daily_cap", "Bill reading has reached today's limit. It resets at 5:30 am. You can still review without a bill.");

  const prompt = mode === "check" ? checkPrompt(scrubPII(b.context || "", { names: false }).slice(0, 600))
    : readPrompt(hospital.area ? `${hospital.name}, ${hospital.area}` : hospital.name);
  const base = env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
  let r;
  try {
    r = await fetch(base + "/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: env.CLAUDE_MODEL || "claude-sonnet-5-5",
        max_tokens: mode === "check" ? 3000 : 800,
        messages: [{ role: "user", content: [
          ...images.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
          { type: "text", text: prompt },
        ] }],
      }),
    });
  } catch { return fail(502, "upstream", "Couldn't reach the bill reader. Please try again."); }
  if (!r.ok) {
    console.log("anthropic error", r.status, (await r.text()).slice(0, 500));
    return fail(502, "upstream", r.status === 429 ? "The bill reader is busy. Please try again in a minute." : "The bill reader had a problem. Please try again.");
  }
  const out = await r.json();
  const text = (out.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const res = parseJson(text);
  if (!res || typeof res !== "object") return fail(502, "invalid_json", "The reading came back garbled. Please try again.");

  // Signed receipt: what the server saw on this bill. The bill number itself is never kept, only a salted hash.
  const total = numOrNull(res.finalTotal);
  const isBill = mode === "read" ? res.isBill !== false : res.readable !== false;
  let receipt = null;
  if (isBill && total) {
    const rawKey = res.billNumber ? norm(res.billNumber) : `${total}|${res.admitDate || res.billDate || ""}`;
    receipt = await signReceipt(env, {
      h: String(mode === "read" ? res.hospitalOnBill || "" : res.hospital || "").slice(0, 120),
      t: total,
      k: (await sha256((env.HASH_SALT || env.ADMIN_KEY || "openward") + "|bill|" + rawKey)).slice(0, 40),
      d: String(res.treatingDoctor || "").slice(0, 60),
      m: mode === "read" ? res.matchesHospital === true : null,
    });
  }
  delete res.billNumber;
  return json({ ...res, receipt });
});
