// =============================================================================
// CINICO / HSA authorization records (ADDITIVE, PHI-encrypted at rest).
//
// A clinician referring a CINICO (government-insured) patient to our private
// practice must file HSA paperwork. Historically that meant hand-filling three
// forms. This system PREFILLS an editable record from what we already hold
// (client hub, intake diagnosis, config), the clinician reviews and changes
// anything, and the print-ready PDF is generated from the SAVED record — so the
// clinician always has the final say and nothing prints unseen.
//
// Phase 1 covers the HSA Referral form (lib/authorizations/referralPdf.ts). The
// ROI and the 3-page Authorization form are added as more field sets on the same
// record and the same overlay engine.
//
//   • Production: Neon Postgres, billing_authorizations (self-creating).
//   • Local dev:  data/billing-authorizations.local.json
//
// The form field values are PHI (name, DOB, diagnosis), so the whole payload is
// AES-encrypted at rest, exactly like client records.
// =============================================================================
import fs from "fs";
import path from "path";
import { encrypt, decrypt, randomId } from "./crypto";
import { caymanToday } from "./caymanTime";
import type { Client } from "./clients";
import type { ReferralData } from "./authorizations/referralPdf";
import type { ROIData } from "./authorizations/roiPdf";

// WORK IN PROGRESS — OFF everywhere until we're ready to ship. Unlike the other
// beta flags (which default on), this one defaults OFF: set AUTHORIZATIONS_ENABLED=1
// to work on it in dev or to arm it in prod. Every entry point (profile card,
// editor page, API routes) checks this so nothing is reachable while it's off.
export const AUTHORIZATIONS_ENABLED = process.env.AUTHORIZATIONS_ENABLED === "1";

export type AuthStatus = "draft" | "generated" | "submitted" | "approved";

/** One CINICO authorization packet for a client. `referral` holds the editable
 *  field values for the HSA Referral form; later forms (roi, authForm) attach
 *  here as sibling field sets. */
export interface Authorization {
  id: string;
  clientId: string;
  status: AuthStatus;
  referral: ReferralData;
  roi: ROIData;        // Release of Information (sibling field set)
  createdBy: string;   // clinician id who started it
  createdAt: string;   // ISO
  updatedAt: string;   // ISO
}

const usePostgres = !!process.env.DATABASE_URL;
async function pg() {
  const { neon } = await import("@neondatabase/serverless");
  return neon(process.env.DATABASE_URL as string);
}
const dir = (f: string) => path.join(process.cwd(), "data", f);
const FILE = "billing-authorizations.local.json";
function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(dir(file), "utf8")) as T; } catch { return fallback; }
}
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(dir(file)), { recursive: true });
  fs.writeFileSync(dir(file), JSON.stringify(data, null, 2));
}

let ensured = false;
async function ensureTable() {
  if (!usePostgres || ensured) return;
  const sql = await pg();
  await sql`CREATE TABLE IF NOT EXISTS billing_authorizations (
    id text PRIMARY KEY,
    client_id text NOT NULL,
    status text NOT NULL,
    data_enc text NOT NULL,
    created_by text,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
  )`;
  await sql`CREATE INDEX IF NOT EXISTS billing_authorizations_client ON billing_authorizations (client_id)`;
  ensured = true;
}

// The encrypted blob is everything except the columns we query/sort by.
interface AuthBlob { referral: ReferralData; roi?: ROIData }
function rowToAuth(r: Record<string, unknown>): Authorization {
  const blob = JSON.parse(decrypt(String(r.data_enc))) as AuthBlob;
  return {
    id: String(r.id), clientId: String(r.client_id), status: String(r.status) as AuthStatus,
    referral: blob.referral, roi: blob.roi ?? {}, createdBy: r.created_by ? String(r.created_by) : "",
    createdAt: new Date(String(r.created_at)).toISOString(), updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

export async function listAuthorizations(clientId: string): Promise<Authorization[]> {
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const rows = (await sql`SELECT * FROM billing_authorizations WHERE client_id = ${clientId} ORDER BY created_at DESC`) as Record<string, unknown>[];
    return rows.map(rowToAuth);
  }
  return readJson<Authorization[]>(FILE, []).filter((a) => a.clientId === clientId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getAuthorization(id: string): Promise<Authorization | null> {
  if (!id) return null;
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const rows = (await sql`SELECT * FROM billing_authorizations WHERE id = ${id}`) as Record<string, unknown>[];
    return rows[0] ? rowToAuth(rows[0]) : null;
  }
  return readJson<Authorization[]>(FILE, []).find((a) => a.id === id) ?? null;
}

export async function createAuthorization(clientId: string, referral: ReferralData, roi: ROIData, by: string): Promise<Authorization> {
  const now = new Date().toISOString();
  const auth: Authorization = { id: randomId(), clientId, status: "draft", referral, roi, createdBy: by, createdAt: now, updatedAt: now };
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const enc = encrypt(JSON.stringify({ referral, roi } satisfies AuthBlob));
    await sql`INSERT INTO billing_authorizations (id, client_id, status, data_enc, created_by, created_at, updated_at)
      VALUES (${auth.id}, ${clientId}, ${auth.status}, ${enc}, ${by}, ${now}, ${now})`;
  } else {
    const all = readJson<Authorization[]>(FILE, []);
    all.push(auth);
    writeJson(FILE, all);
  }
  return auth;
}

/** Save edited field values and/or move the status. Patient edits always win —
 *  the PDF is generated from what's stored here, not from the prefill. */
export async function updateAuthorization(id: string, patch: { referral?: ReferralData; roi?: ROIData; status?: AuthStatus }): Promise<Authorization | null> {
  const current = await getAuthorization(id);
  if (!current) return null;
  const next: Authorization = {
    ...current,
    referral: patch.referral ?? current.referral,
    roi: patch.roi ?? current.roi,
    status: patch.status ?? current.status,
    updatedAt: new Date().toISOString(),
  };
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const enc = encrypt(JSON.stringify({ referral: next.referral, roi: next.roi } satisfies AuthBlob));
    await sql`UPDATE billing_authorizations SET status = ${next.status}, data_enc = ${enc}, updated_at = ${next.updatedAt} WHERE id = ${id}`;
  } else {
    const all = readJson<Authorization[]>(FILE, []);
    const i = all.findIndex((a) => a.id === id);
    if (i >= 0) { all[i] = next; writeJson(FILE, all); }
  }
  return next;
}

export async function deleteAuthorization(id: string): Promise<void> {
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    await sql`DELETE FROM billing_authorizations WHERE id = ${id}`;
  } else {
    writeJson(FILE, readJson<Authorization[]>(FILE, []).filter((a) => a.id !== id));
  }
}

// --- Prefill -----------------------------------------------------------------

/** YYYY-MM-DD → DD/MM/YYYY (Cayman is day-first on paper forms). */
function dayFirst(iso?: string): string {
  const m = (iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** Build the best-guess HSA Referral field set from what we already hold. Every
 *  value here is a DEFAULT the clinician can override on the edit screen. The
 *  Referring Physician line is left blank because the blank template already
 *  carries the name, and the form goes out unsigned for a hand signature. */
export function buildReferralPrefill(client: Client, clinicianName = ""): ReferralData {
  const p = client.profile;
  const a = p.address ?? {};
  const address = [a.line1, a.line2, a.city, a.region, a.postal].map((s) => (s ?? "").trim()).filter(Boolean).join(", ");
  return {
    local: true,
    name: `${client.first} ${client.last}`.trim(),
    dob: dayFirst(p.dob),
    docketNo: "",
    idNo: p.insurance?.memberId ?? "",
    groupNo: p.insurance?.groupNo ?? "",
    address,
    phoneHome: p.phone ?? "",
    phoneCell: "",
    phoneWork: "",
    nokName: p.guardian?.name ?? "",
    nokPhone: p.guardian?.phone ?? "",
    diagnosis: (p.diagnosis ?? [])[0] ?? "",
    reasonOverseas: "N/A",
    serviceRequired: "Outpatient mental health therapy",
    urgency: null,
    ambulating: "unassisted",
    devicesCrutches: false,
    devicesOxygen: false,
    referredFor: "outpatient",
    referringPhysician: "", // signature line stays blank for a hand signature
    signerName: clinicianName, // treating clinician, printed under the label
    dateOfReferral: dayFirst(caymanToday()),
    financialStatus: "hsa",
  };
}

/** Build the ROI from what we already hold: client identity only. The release
 *  direction, recipient, items, purpose and signatures are left for the clinician
 *  and client to complete; signature lines print blank for a hand signature. */
export function buildRoiPrefill(client: Client, _clinicianName = ""): ROIData {
  const p = client.profile;
  const full = `${client.first} ${client.last}`.trim();
  return {
    clientName: `${client.last}, ${client.first}`.replace(/^,\s*|,\s*$/g, "").trim(),
    authorizingName: full,
    direction: null,
    signPrintedName: full,
    signDob: dayFirst(p.dob),
    signPhone: p.phone ?? "",
  };
}
