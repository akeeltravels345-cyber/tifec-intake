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
import type { AuthFormData } from "./authorizations/authFormPdf";
import type { BillingSession } from "./billing";

// WORK IN PROGRESS — OFF everywhere until we're ready to ship. Unlike the other
// beta flags (which default on), this one defaults OFF: set AUTHORIZATIONS_ENABLED=1
// to work on it in dev or to arm it in prod. Every entry point (profile card,
// editor page, API routes) checks this so nothing is reachable while it's off.
export const AUTHORIZATIONS_ENABLED = process.env.AUTHORIZATIONS_ENABLED === "1";

// The email-to-HSA packet is a second, independent gate: even once the feature is
// armed, the forms stay download/print only until this is set. Hidden for now
// until Akeel is ready to send to HSA; set AUTH_HSA_EMAIL_ENABLED=1 to turn it on.
export const AUTH_HSA_EMAIL_ENABLED = process.env.AUTH_HSA_EMAIL_ENABLED === "1";

/** Who can use the authorizations feature. Now open to every clinician (owner,
 *  biller and treating clinician), so clinicians can raise and print the HSA
 *  paperwork for their OWN clients — the per-client entry points stay scoped by
 *  `clinicianSeesClient`, and the work queue scopes to a clinician's own clients,
 *  so this does not widen who sees whose clients. The public-referral triage
 *  (accept/decline) stays owner/biller only. AUTHORIZATIONS_ENABLED=1 is kept as
 *  a global override. Every entry point — profile card, editor page, API routes,
 *  queue, sidebar — checks this. */
export function canUseAuthorizations(role: string | undefined): boolean {
  return AUTHORIZATIONS_ENABLED || role === "owner" || role === "biller" || role === "clinician";
}

export type AuthStatus = "draft" | "generated" | "submitted" | "approved";

/** One CINICO authorization packet for a client. `referral` holds the editable
 *  field values for the HSA Referral form; later forms (roi, authForm) attach
 *  here as sibling field sets. */
export interface Authorization {
  id: string;
  clientId: string;
  status: AuthStatus;
  referral: ReferralData;
  roi: ROIData;         // Release of Information (sibling field set)
  authForm: AuthFormData; // 3-page HSA Authorization form (sibling field set)
  createdBy: string;    // clinician id who started it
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
interface AuthBlob { referral: ReferralData; roi?: ROIData; authForm?: AuthFormData }
const emptyAuthForm = (): AuthFormData => ({ checks: {}, fields: {} });
function rowToAuth(r: Record<string, unknown>): Authorization {
  const blob = JSON.parse(decrypt(String(r.data_enc))) as AuthBlob;
  return {
    id: String(r.id), clientId: String(r.client_id), status: String(r.status) as AuthStatus,
    referral: blob.referral, roi: blob.roi ?? {}, authForm: blob.authForm ?? emptyAuthForm(), createdBy: r.created_by ? String(r.created_by) : "",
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

export async function createAuthorization(clientId: string, referral: ReferralData, roi: ROIData, authForm: AuthFormData, by: string): Promise<Authorization> {
  const now = new Date().toISOString();
  const auth: Authorization = { id: randomId(), clientId, status: "draft", referral, roi, authForm, createdBy: by, createdAt: now, updatedAt: now };
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const enc = encrypt(JSON.stringify({ referral, roi, authForm } satisfies AuthBlob));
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
export async function updateAuthorization(id: string, patch: { referral?: ReferralData; roi?: ROIData; authForm?: AuthFormData; status?: AuthStatus }): Promise<Authorization | null> {
  const current = await getAuthorization(id);
  if (!current) return null;
  const next: Authorization = {
    ...current,
    referral: patch.referral ?? current.referral,
    roi: patch.roi ?? current.roi,
    authForm: patch.authForm ?? current.authForm,
    status: patch.status ?? current.status,
    updatedAt: new Date().toISOString(),
  };
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const enc = encrypt(JSON.stringify({ referral: next.referral, roi: next.roi, authForm: next.authForm } satisfies AuthBlob));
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

/** Auto-derive the HSA Summary Report from the client's logged (attended)
 *  sessions: count, first and most-recent visit, and a frequency guess. These
 *  are DEFAULTS the clinician edits; missed-session count stays blank (not
 *  tracked here). */
export function deriveAuthSummary(sessions: BillingSession[]): { attended: string; firstVisit: string; recentVisit: string; frequency: string } {
  const dates = sessions.map((s) => s.dateOfService).filter(Boolean).sort();
  if (dates.length === 0) return { attended: "", firstVisit: "", recentVisit: "", frequency: "" };
  const first = dates[0], last = dates[dates.length - 1];
  let frequency = "";
  if (dates.length >= 2) {
    const d0 = new Date(first + "T00:00:00Z").getTime();
    const d1 = new Date(last + "T00:00:00Z").getTime();
    const avgDays = (d1 - d0) / 86400000 / (dates.length - 1);
    frequency = avgDays <= 10 ? "Weekly, 1 hr" : avgDays <= 20 ? "Fortnightly, 1 hr" : "Monthly, 1 hr";
  }
  return { attended: String(dates.length), firstVisit: dayFirst(first), recentVisit: dayFirst(last), frequency };
}

/** Build the 3-page HSA Authorization prefill: identity from the client hub, the
 *  summary auto-derived from sessions, diagnosis from intake, and the common
 *  default ticks (Authorization, ROI signed, and the three baked defaults). The
 *  TIFEC constants (subscriber=CINICO, clinic name, address, HPC #) are baked
 *  into the blank form, so they are left out of the data to avoid double-print. */
export function buildAuthPrefill(
  client: Client,
  opts: { clinicianName?: string; insurerName?: string; summary?: ReturnType<typeof deriveAuthSummary> } = {},
): AuthFormData {
  const p = client.profile;
  const a = p.address ?? {};
  const address = [a.line1, a.line2, a.city, a.region].map((s) => (s ?? "").trim()).filter(Boolean).join(", ");
  const dx = p.diagnosis ?? [];
  const sum = opts.summary ?? { attended: "", firstVisit: "", recentVisit: "", frequency: "" };
  return {
    checks: {
      choiceAuthorization: true,
      roiSignedYes: true,
      objMentalHealth: true, // baked default
      dischargeNo: true,     // baked default
      complianceNA: true,    // baked default
    },
    fields: {
      patientName: `${client.last}, ${client.first}`.replace(/^,\s*|,\s*$/g, "").trim(),
      patientAddress: address,
      healthPlanName: opts.insurerName ?? "",
      healthPlanGroup: p.insurance?.groupNo ?? "",
      memberId: p.insurance?.memberId ?? "",
      patientDob: dayFirst(p.dob),
      providerName: opts.clinicianName ?? "",
      dxPrimary: dx[0] ?? "",
      dxSecondary: dx[1] ?? "",
      dxProvisional: dx[2] ?? "",
      sessionsAttended: sum.attended,
      firstVisit: sum.firstVisit,
      recentVisit: sum.recentVisit,
      frequency: sum.frequency,
    },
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
