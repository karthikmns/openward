// Shared helpers for Open Ward's server functions (Vercel).
import { timingSafeEqual } from "node:crypto";
import { one } from "./db.js";
export const env = process.env;

export const CATS = ["Normal delivery","C-section","Heart (angioplasty, bypass, valve)","Joint replacement","General surgery (gallbladder, hernia, appendix)","Medical admission (fever, dengue, infection)","ICU care","Cancer treatment","Kidney care or dialysis","Brain and spine","Transplant","Child or newborn (NICU)","Eye surgery","Other"];
export const PAYS = ["Cashless insurance","Insurance reimbursement","Paid ourselves","Aarogyasri","CGHS / ECHS / ESI","Employer arrangement"];
export const EST = ["same","bit","much","none"];
export const WAIT = ["lt2","2to5","gt5"];

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
export const fail = (status, code, message) => json({ error: { code, message } }, status);

export const today = () => new Date().toISOString().slice(0, 10);
export const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const enc = new TextEncoder();
export async function sha256(s) {
  const b = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export function randomHex(bytes = 24) {
  const a = new Uint8Array(bytes); crypto.getRandomValues(a);
  return [...a].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlText = (s) => b64url(enc.encode(s));
const fromB64urlText = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

async function hmacKey(env) {
  const secret = env.RECEIPT_SECRET || env.ADMIN_KEY || "dev-only-secret";
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
// A receipt is the server's signed note of what it read on a bill. Reviews can only be "bill-backed" with one.
export async function signReceipt(env, payload) {
  const body = b64urlText(JSON.stringify({ ...payload, ts: Date.now() }));
  const sig = b64url(await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(body)));
  return body + "." + sig;
}
export async function verifyReceipt(env, receipt, maxAgeMs = 48 * 3600e3) {
  try {
    const [body, sig] = String(receipt || "").split(".");
    if (!body || !sig) return null;
    const expect = b64url(await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(body)));
    if (expect !== sig) return null;
    const p = JSON.parse(fromB64urlText(body));
    if (!p.ts || Date.now() - p.ts > maxAgeMs) return null;
    return p;
  } catch { return null; }
}

export function isAdmin(request, env) {
  const k = request.headers.get("x-admin-key") || "";
  if (!env.ADMIN_KEY || !k) return false;
  const a = Buffer.from(k), b = Buffer.from(env.ADMIN_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function clientIp(request) {
  return (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || request.headers.get("x-real-ip") || "local";
}
export async function clientKey(request, env) {
  const ip = clientIp(request);
  return (await sha256((env.HASH_SALT || env.ADMIN_KEY || "openward") + "|" + ip)).slice(0, 32);
}

// Counts an action for today; returns false once the limit is passed.
export async function bump(key, limit) {
  const row = await one("INSERT INTO usage (day,key,n) VALUES ($1,$2,1) ON CONFLICT (day,key) DO UPDATE SET n = usage.n + 1 RETURNING n", [today(), key]);
  return row.n <= limit;
}

export async function verifyTurnstile(request, env, token) {
  if (!env.TURNSTILE_SECRET) return true; // not configured (local development)
  if (!token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  form.append("remoteip", clientIp(request));
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const d = await r.json().catch(() => ({}));
  return !!d.success;
}

// Removes personal details from typed text (same rules as the page).
export function scrubPII(s, { names = true } = {}) {
  const R = "[removed]"; let t = String(s || "");
  t = t.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, R);
  t = t.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, R);
  t = t.replace(/\b(?:UHID|MRN|MR\s*No|IP\s*No|IPD\s*No|OP\s*No|Reg(?:istration)?\s*No|Policy\s*No|Claim\s*No|Member\s*ID|Aadhaa?r(?:\s*No)?)\b\.?[\s:#-]*[A-Z0-9][A-Z0-9/-]*/gi, R);
  t = t.replace(/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, R);
  t = t.replace(/\b\d(?:[\s-]?\d){7,}\b/g, R);
  if (names) t = t.replace(/\b(?:Mr|Mrs|Ms|Miss|Smt|Sri|Shri|Kum|Master|Baby|B\/o|Dr)\b\.?\s+[A-Z][a-zA-Z.]*(?:\s+[A-Z][a-zA-Z.]*){0,2}/g, "[name removed]");
  return t.replace(/\s{2,}/g, " ").trim();
}

// Does the hospital name printed on a bill match the hospital picked? Uses the brand word (e.g. "kims", "yashoda").
export function brandMatch(hospitalName, billName) {
  if (!hospitalName || !billName) return false;
  const brand = norm(hospitalName).split(" ").find((w) => w.length > 2 && !["the", "sri", "shri", "dr"].includes(w));
  return !!brand && norm(billName).includes(brand);
}
export const docKey = (s) => norm(String(s || "").replace(/^\s*dr\.?\s*/i, ""));

// Wraps a handler so unexpected errors become a friendly JSON reply.
export const handle = (fn) => async (request) => {
  try { return await fn(request); }
  catch (e) { console.error(e); return fail(e.status || 500, "server", e.status === 413 ? "That's too large. Try fewer pages." : "Something went wrong on our side. Please try again."); }
};

export async function readJson(request, maxBytes) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len && len > maxBytes) throw Object.assign(new Error("too large"), { status: 413 });
  return request.json();
}
