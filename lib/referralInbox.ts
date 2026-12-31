// =============================================================================
// Public referral inbox (ADDITIVE, PHI-encrypted at rest).
//
// When an outside party refers a new patient to the practice they used to send
// an email; now they fill the public form at /refer. Each submission lands here
// as PENDING (never auto-created as a client). The owner reviews the queue and,
// on Accept, the patient becomes a real client and an authorization can be
// started. Attachments (the referral letter etc.) are stored in the shared doc
// store keyed "referral:<submissionId>" and re-pointed to the client on Accept.
//
//   • Production: Neon Postgres, billing_referral_inbox (self-creating).
//   • Local dev:  data/referral-inbox.local.json
//
// Patient + referrer details are PHI, so the whole payload is AES-encrypted at
// rest; only the columns we query/sort by (status, requested clinician, dates,
// linked client) are stored in the clear.
// =============================================================================
import fs from "fs";
import path from "path";
import { encrypt, decrypt, randomId } from "./crypto";

const usePostgres = !!process.env.DATABASE_URL;
async function pg() {
  const { neon } = await import("@neondatabase/serverless");
  return neon(process.env.DATABASE_URL as string);
}
const dir = (f: string) => path.join(process.cwd(), "data", f);
const FILE = "referral-inbox.local.json";
function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(dir(file), "utf8")) as T; } catch { return fallback; }
}
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(dir(file)), { recursive: true });
  fs.writeFileSync(dir(file), JSON.stringify(data, null, 2));
}

export type ReferralSubmissionStatus = "pending" | "accepted" | "declined";

export interface ReferralAttachment { docId: string; name: string; mime: string; size: number; }

export interface ReferralSubmission {
  id: string;
  status: ReferralSubmissionStatus;
  referrer: { name: string; org?: string; email: string; phone?: string };
  patient: { first: string; last: string; dob?: string; phone?: string; email?: string; insurerName?: string; memberId?: string };
  reason: string;
  requestedClinicianId?: string;
  notes?: string;
  attachments: ReferralAttachment[];
  submittedAt: string;  // ISO
  decidedAt?: string;   // ISO, set when accepted/declined
  decidedBy?: string;   // clinician id who decided
  clientId?: string;    // the client created on Accept
}

let ensured = false;
async function ensureTable() {
  if (!usePostgres || ensured) return;
  const sql = await pg();
  await sql`CREATE TABLE IF NOT EXISTS billing_referral_inbox (
    id text PRIMARY KEY,
    status text NOT NULL,
    requested_clinician_id text,
    data_enc text NOT NULL,
    submitted_at timestamptz NOT NULL,
    decided_at timestamptz,
    client_id text
  )`;
  await sql`CREATE INDEX IF NOT EXISTS billing_referral_inbox_status ON billing_referral_inbox (status)`;
  ensured = true;
}

// Everything that isn't a queryable column is encrypted into one blob.
interface InboxBlob {
  referrer: ReferralSubmission["referrer"];
  patient: ReferralSubmission["patient"];
  reason: string;
  notes?: string;
  attachments: ReferralAttachment[];
  decidedBy?: string;
}
function rowToSubmission(r: Record<string, unknown>): ReferralSubmission {
  const blob = JSON.parse(decrypt(String(r.data_enc))) as InboxBlob;
  return {
    id: String(r.id),
    status: String(r.status) as ReferralSubmissionStatus,
    requestedClinicianId: r.requested_clinician_id ? String(r.requested_clinician_id) : undefined,
    referrer: blob.referrer,
    patient: blob.patient,
    reason: blob.reason ?? "",
    notes: blob.notes || undefined,
    attachments: blob.attachments ?? [],
    decidedBy: blob.decidedBy || undefined,
    submittedAt: new Date(String(r.submitted_at)).toISOString(),
    decidedAt: r.decided_at ? new Date(String(r.decided_at)).toISOString() : undefined,
    clientId: r.client_id ? String(r.client_id) : undefined,
  };
}
function blobOf(s: ReferralSubmission): InboxBlob {
  return { referrer: s.referrer, patient: s.patient, reason: s.reason, notes: s.notes, attachments: s.attachments, decidedBy: s.decidedBy };
}

export async function createReferralSubmission(
  input: Omit<ReferralSubmission, "id" | "status" | "submittedAt" | "decidedAt" | "decidedBy" | "clientId">,
): Promise<ReferralSubmission> {
  const sub: ReferralSubmission = {
    ...input,
    id: randomId(),
    status: "pending",
    submittedAt: new Date().toISOString(),
  };
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    await sql`INSERT INTO billing_referral_inbox (id, status, requested_clinician_id, data_enc, submitted_at)
      VALUES (${sub.id}, ${sub.status}, ${sub.requestedClinicianId ?? null}, ${encrypt(JSON.stringify(blobOf(sub)))}, ${sub.submittedAt})`;
    return sub;
  }
  const all = readJson<ReferralSubmission[]>(FILE, []);
  all.push(sub);
  writeJson(FILE, all);
  return sub;
}

export async function listReferralSubmissions(status?: ReferralSubmissionStatus): Promise<ReferralSubmission[]> {
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const rows = (status
      ? await sql`SELECT * FROM billing_referral_inbox WHERE status = ${status} ORDER BY submitted_at DESC`
      : await sql`SELECT * FROM billing_referral_inbox ORDER BY submitted_at DESC`) as Record<string, unknown>[];
    return rows.map(rowToSubmission);
  }
  const all = readJson<ReferralSubmission[]>(FILE, []).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  return status ? all.filter((s) => s.status === status) : all;
}

export async function getReferralSubmission(id: string): Promise<ReferralSubmission | null> {
  if (!id) return null;
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const rows = (await sql`SELECT * FROM billing_referral_inbox WHERE id = ${id} LIMIT 1`) as Record<string, unknown>[];
    return rows[0] ? rowToSubmission(rows[0]) : null;
  }
  return readJson<ReferralSubmission[]>(FILE, []).find((s) => s.id === id) ?? null;
}

/** Record a decision (accept/decline). On accept, clientId links the created
 *  client. Returns the updated submission, or null if it no longer exists. */
export async function setReferralStatus(
  id: string,
  status: ReferralSubmissionStatus,
  opts?: { clientId?: string; decidedBy?: string },
): Promise<ReferralSubmission | null> {
  const current = await getReferralSubmission(id);
  if (!current) return null;
  const updated: ReferralSubmission = {
    ...current,
    status,
    decidedAt: new Date().toISOString(),
    decidedBy: opts?.decidedBy ?? current.decidedBy,
    clientId: opts?.clientId ?? current.clientId,
  };
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    await sql`UPDATE billing_referral_inbox
      SET status = ${updated.status}, decided_at = ${updated.decidedAt ?? null}, client_id = ${updated.clientId ?? null}, data_enc = ${encrypt(JSON.stringify(blobOf(updated)))}
      WHERE id = ${id}`;
    return updated;
  }
  const all = readJson<ReferralSubmission[]>(FILE, []);
  const i = all.findIndex((s) => s.id === id);
  if (i < 0) return null;
  all[i] = updated;
  writeJson(FILE, all);
  return updated;
}

/** Count of pending submissions — for the sidebar badge. Cheap (status column). */
export async function countPendingReferrals(): Promise<number> {
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const rows = (await sql`SELECT COUNT(*)::int AS n FROM billing_referral_inbox WHERE status = 'pending'`) as Record<string, unknown>[];
    return Number(rows[0]?.n ?? 0);
  }
  return readJson<ReferralSubmission[]>(FILE, []).filter((s) => s.status === "pending").length;
}
