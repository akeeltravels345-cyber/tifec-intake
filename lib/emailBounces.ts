// Addresses whose mail has bounced (hard delivery failure) or complained (marked
// spam). Populated by the Resend webhook (app/api/webhooks/resend). Used to:
//   • route a "your client's email bounced" alert to the client's clinician, and
//   • flag the address on the calendar so a bounced confirmation/reminder shows.
//  • Production: Postgres (DATABASE_URL) - table `email_bounces`.
//  • Local dev: data/email-bounces.local.json.
// The address itself is PHI-adjacent; it is stored here only to drive routing and
// the calendar flag, never shown in a plaintext notification body.

import fs from "fs";
import path from "path";

const usePostgres = !!process.env.DATABASE_URL;

async function pgClient() {
  const { neon } = await import("@neondatabase/serverless");
  return neon(process.env.DATABASE_URL as string);
}

const LOCAL_FILE = path.join(process.cwd(), "data", "email-bounces.local.json");

export interface BounceRow {
  email: string;   // lowercased recipient address
  reason: string;  // short human reason from the provider
  kind: string;    // "bounce" | "complaint"
  at: string;      // ISO timestamp of the event
}

const norm = (e: string) => (e || "").trim().toLowerCase();

let tableReady = false;
async function ensureTable(sql: Awaited<ReturnType<typeof pgClient>>): Promise<void> {
  if (tableReady) return;
  await sql`CREATE TABLE IF NOT EXISTS email_bounces (
    email text PRIMARY KEY,
    reason text NOT NULL DEFAULT '',
    kind text NOT NULL DEFAULT 'bounce',
    bounced_at timestamptz NOT NULL DEFAULT now()
  )`;
  tableReady = true;
}

function readLocal(): BounceRow[] {
  try { return JSON.parse(fs.readFileSync(LOCAL_FILE, "utf8")); } catch { return []; }
}
function writeLocal(rows: BounceRow[]): void {
  fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
  fs.writeFileSync(LOCAL_FILE, JSON.stringify(rows, null, 2));
}

/** Record (or refresh) a bounced / complained address. Idempotent per address. */
export async function recordBounce(email: string, reason: string, kind: "bounce" | "complaint" = "bounce"): Promise<void> {
  const e = norm(email);
  if (!e) return;
  const at = new Date().toISOString();
  if (usePostgres) {
    const sql = await pgClient();
    await ensureTable(sql);
    await sql`INSERT INTO email_bounces (email, reason, kind, bounced_at) VALUES (${e}, ${reason || ""}, ${kind}, ${at})
      ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason, kind = EXCLUDED.kind, bounced_at = EXCLUDED.bounced_at`;
    return;
  }
  const rows = readLocal().filter((r) => r.email !== e);
  rows.push({ email: e, reason: reason || "", kind, at });
  writeLocal(rows);
}

/** Clear an address once it is deliverable again (a later send succeeded, or staff
 *  corrected it). Safe to call for an address that was never bounced. */
export async function resolveBounce(email: string): Promise<void> {
  const e = norm(email);
  if (!e) return;
  if (usePostgres) {
    const sql = await pgClient();
    await ensureTable(sql);
    await sql`DELETE FROM email_bounces WHERE email = ${e}`;
    return;
  }
  const rows = readLocal().filter((r) => r.email !== e);
  writeLocal(rows);
}

/** All currently-open bounces, keyed by lowercased address. One round trip; used
 *  by the calendar to flag appointments whose client address is bouncing. */
export async function listOpenBounces(): Promise<Map<string, { reason: string; kind: string; at: string }>> {
  const out = new Map<string, { reason: string; kind: string; at: string }>();
  if (usePostgres) {
    try {
      const sql = await pgClient();
      await ensureTable(sql);
      const rows = (await sql`SELECT email, reason, kind, bounced_at::text AS at FROM email_bounces`) as Record<string, unknown>[];
      for (const r of rows) out.set(r.email as string, { reason: (r.reason as string) || "", kind: (r.kind as string) || "bounce", at: String(r.at) });
    } catch { /* table missing / db hiccup: no flags rather than a 500 */ }
    return out;
  }
  for (const r of readLocal()) out.set(r.email, { reason: r.reason, kind: r.kind, at: r.at });
  return out;
}

export async function isBounced(email: string): Promise<boolean> {
  const e = norm(email);
  if (!e) return false;
  return (await listOpenBounces()).has(e);
}
