// Database access. Production: Neon Postgres over HTTP. Tests: in-memory Postgres (PGlite).
// Tables are created, and the hospital list loaded, automatically the first time the site runs.
import { SEED_HOSPITALS } from "./seed.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS hospitals (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    area TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'private',
    approved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    category TEXT NOT NULL,
    days INTEGER,
    payment TEXT NOT NULL,
    final_bill BIGINT NOT NULL,
    estimate TEXT NOT NULL,
    discharge TEXT NOT NULL,
    go_again INTEGER NOT NULL,
    tip TEXT NOT NULL DEFAULT '',
    doctor TEXT NOT NULL DEFAULT '',
    dept TEXT NOT NULL DEFAULT '',
    doctor_from_bill INTEGER NOT NULL DEFAULT 0,
    bill_backed INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    removal_hash TEXT NOT NULL,
    created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS reviews_hospital ON reviews(hospital_id)`,
  `CREATE TABLE IF NOT EXISTS usage (
    day TEXT NOT NULL,
    key TEXT NOT NULL,
    n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, key))`,
];

let runner = null;
let ready = null;

async function makeRunner() {
  if (process.env.PGLITE_TEST) {
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = globalThis.__owPg || (globalThis.__owPg = new PGlite());
    return async (text, params = []) => (await pg.query(text, params)).rows;
  }
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw Object.assign(new Error("DATABASE_URL is not set"), { status: 503 });
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url);
  return (text, params = []) => sql.query(text, params);
}

async function setup() {
  runner = await makeRunner();
  // Fast path: tables already exist (every visit after the first ever). Only create them if this check fails.
  let n;
  try { [{ n }] = await runner("SELECT COUNT(*)::int AS n FROM hospitals"); }
  catch {
    for (const stmt of SCHEMA) await runner(stmt);
    [{ n }] = await runner("SELECT COUNT(*)::int AS n FROM hospitals");
  }
  if (n === 0) {
    const now = new Date().toISOString();
    const vals = [], params = [];
    SEED_HOSPITALS.forEach(([id, name, area, kind], i) => {
      const b = i * 5;
      vals.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},1,$${b + 5})`);
      params.push(id, name, area, kind, now);
    });
    await runner(`INSERT INTO hospitals (id,name,area,kind,approved,created_at) VALUES ${vals.join(",")} ON CONFLICT (id) DO NOTHING`, params);
  }
}

// Run one SQL statement with $1, $2… placeholders; returns rows.
export async function q(text, params = []) {
  if (!ready) ready = setup().catch((e) => { ready = null; throw e; });
  await ready;
  return runner(text, params);
}
export async function one(text, params = []) {
  const rows = await q(text, params);
  return rows[0] || null;
}
