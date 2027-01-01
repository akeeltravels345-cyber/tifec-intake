// =============================================================================
// Client records (ADDITIVE) — PRACTICE-LEVEL. One row per real person, shared
// across the whole practice: the SAME client can be seen by several clinicians.
//
//   • Production: Neon Postgres (DATABASE_URL), billing_clients +
//     billing_client_clinicians tables.
//   • Local dev:  data/billing-clients.local.json + data/billing-client-links.local.json.
//
// Identity is NAME + DATE OF BIRTH, so one person is one record even across
// clinicians. All PHI (name, DOB, address, insurance, diagnosis) is AES-encrypted
// at rest; two blind indexes let us match without ever storing plaintext:
//   • identityKey = keyed hash of "first last | dob"  → the practice-wide identity
//   • nameKey     = keyed hash of "first last"        → name-only lookups / merge
//
// Isolation is preserved by the link table: a clinician's roster is the clients
// linked to them; only the biller/owner calls listAllClients().
// =============================================================================

import fs from "fs";
import path from "path";
import { encrypt, decrypt, randomId, blindIndex } from "./crypto";

/** Everything a CMS-1500 claim needs beyond the name. All optional so a record
 *  can start sparse (a name from an import) and be filled in over time. */
export interface ClientProfile {
  dob?: string;                 // YYYY-MM-DD (1500 box 3)
  sex?: "M" | "F" | "U";        // box 3
  address?: {
    line1?: string; line2?: string; city?: string; region?: string; postal?: string; country?: string;
  };                            // box 5
  phone?: string;               // box 5
  email?: string;               // client contact email
  // Parent / guardian — the responsible party who pays (for minors). When set,
  // invoices and billing contact default to the guardian, not the child.
  guardian?: {
    name?: string;              // parent/guardian full name
    relationship?: string;      // e.g. Mother, Father, Guardian
    email?: string;             // where invoices/receipts go
    phone?: string;
  };
  insurance?: {
    memberId?: string;          // insured's ID number (box 1a)
    groupNo?: string;           // box 11
    planName?: string;          // box 11c
    relationship?: "self" | "spouse" | "child" | "other"; // box 6
    insuredFirst?: string;      // box 4 (when the insured isn't the patient)
    insuredLast?: string;
    insuredDob?: string;        // box 11a
  };
  diagnosis?: string[];         // ICD-10 codes (box 21) — the client's standing dx
  diagnosisLog?: DiagnosisLogEntry[]; // audit trail of every dx add/remove
  sample?: boolean;             // seeded demo client, so it can be bulk-removed
  referral?: ClientReferral;    // insurer referral + its validity window
  documents?: ClientDocument[]; // referral letter, intake form, other files/links
  notes?: ClientNote[];         // shared cross-role notes (benefits, admin, etc.)
  // Insurance deductible (per client, annual) and the client's payments toward
  // it. A payment sits as "unapplied money" until the insurer's EOB confirms the
  // theoretical liability, not money we hold. It counts DOWN: each session the
  // patient pays out of pocket (while unmet) draws its total off the balance,
  // recorded in deductibleApplied, until the balance reaches zero.
  deductible?: ClientDeductible;
  deductibleApplied?: DeductibleApplied[]; // sessions/amounts drawn down against it
  // Total insurance funds available for a plan year. Each insured date of service
  // draws it down by the amount billed to the insurer (the insurance portion),
  // so the remaining balance is computed from the sessions, not stored.
  benefit?: ClientBenefit;
  // A record of every email the system has sent this client (e.g. invoices), so
  // there's a paper trail on the record of what went out, to whom, and when.
  sentEmails?: SentEmail[];
  // The linked partner's client id, for couple services (Marriage/Pre-Marital/
  // Couples). Set on BOTH records so either profile links to the other. Kept here
  // (in the JSON profile) so there's no schema change.
  partnerClientId?: string;
}

/** One email the system sent to a client — the audit trail shown on their record. */
// Every email the system sends a client is logged here. Billing kinds carry the
// invoice/payer fields; the scheduling/system kinds just carry subject + status.
export type SentEmailKind =
  | "invoice" | "claim" | "authorization"                 // billing
  | "booking" | "intake" | "reminder" | "reschedule"      // scheduling
  | "cancel" | "waitlist" | "birthday" | "portal" | "payment" | "other";
export interface SentEmail {
  id: string;
  at: string;                 // ISO timestamp
  kind: SentEmailKind;        // what was sent
  to: string;                 // recipient address at the time
  subject: string;
  invoiceNo?: string;
  amount?: number;
  payer?: string;             // for a claim: the insurer it went to
  byId: string;               // clinician/biller who sent it
  byName: string;
  ok: boolean;                // did it actually send?
  reason?: string;            // failure reason when ok is false
}

/** A client's insurance deductible for a plan year (resets annually). The amount
 *  is a figure the INSURER sets — the patient's out-of-pocket responsibility
 *  before insurance pays — not money the practice has collected. */
export interface ClientDeductible {
  amount: number; // the annual deductible, e.g. 500
  year: number;   // the plan year it applies to
}

/** A client's total insurance funds available for a plan year (resets annually).
 *  Each insured date of service draws it down by the amount billed to the insurer
 *  (the insurance portion). The remaining balance is computed from the sessions. */
export interface ClientBenefit {
  amount: number; // total insurance funds available for the plan year
  year: number;   // the plan year it applies to
}

/** True when a client has a real deductible on file (answered "Yes", amount > 0).
 *  Drives the benefit year roll-over: clients with a deductible don't auto-roll;
 *  the biller reviews their new-year funds instead. */
export function hasActiveDeductible(profile: { deductible?: ClientDeductible } | null | undefined): boolean {
  return !!profile?.deductible && (profile.deductible.amount || 0) > 0;
}

/** One date of service drawn down against the deductible: the patient paid this
 *  much out of pocket (because the deductible wasn't met), so it comes off the
 *  balance. The last one is capped at whatever is left of the deductible. */
export interface DeductibleApplied {
  id: string;
  sessionId: string | null; // the charge it came from (null if entered by hand)
  date: string;             // date of service (YYYY-MM-DD)
  amount: number;           // amount drawn off the deductible
  note?: string;
}

const money2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** A referral authorises billing for a window of time. Sessions with a date of
 *  service AFTER endDate can't be paid, so endDate is the number that matters. */
export interface ClientReferral {
  source?: string;      // referring provider / doctor
  startDate?: string;   // valid from (YYYY-MM-DD)
  months?: number;      // valid for: 1, 3 or 6 months (drives endDate)
  endDate?: string;     // valid until (YYYY-MM-DD) — computed from startDate + months
  sessions?: number;    // sessions authorised (optional)
  notes?: string;
  // Where endDate came from: a read of the uploaded referral's text ("document"),
  // its filename ("filename"), or the biller's manual entry ("manual").
  derivedFrom?: "document" | "filename" | "manual";
  // Set when a referral was uploaded but its expiry couldn't be read — the record
  // shows a "please review" prompt instead of a countdown, and never guesses.
  needsReview?: boolean;
  // The uploaded referral that set this (so the notice can point at it).
  documentId?: string;
  documentName?: string;
}

/** A document attached to a client — the intake form, the referral letter, etc.
 *  A document is EITHER an uploaded file (stored=true; bytes live encrypted in
 *  billing_client_docs, fetched via the download route) OR an external link
 *  (url), or both. */
export interface ClientDocument {
  id: string;
  name: string;
  kind?: string;        // "referral" | "intake" | "other"
  url?: string;         // link to the document (e.g. in the EHR / drive)
  note?: string;
  addedAt: string;      // YYYY-MM-DD
  stored?: boolean;     // true when an actual file is held in billing_client_docs
  mime?: string;        // content type of the stored file
  size?: number;        // byte size of the stored file
}

/** A shared note on a client record. Unlike private clinical/session notes, this
 *  stream is visible to and addable by everyone who can open the record — the
 *  clinician(s), the biller (e.g. benefits), the owner, the admin. */
export interface ClientNote {
  id: string;
  authorId: string;     // clinician / user id who wrote it
  authorName: string;   // display name captured at write time
  role: string;         // "clinician" | "biller" | "owner" | "admin"
  text: string;
  addedAt: string;      // ISO datetime
}

export interface Client {
  id: string;
  first: string;
  last: string;
  insurerId: string | null;     // usual insurer (prefilled when logging)
  clinicianIds: string[];       // which clinicians see this client
  profile: ClientProfile;
  createdAt: string;
}

const usePostgres = !!process.env.DATABASE_URL;
async function pg() {
  const { neon } = await import("@neondatabase/serverless");
  return neon(process.env.DATABASE_URL as string);
}
const dir = (f: string) => path.join(process.cwd(), "data", f);
const FILE = "billing-clients.local.json";
const LINK_FILE = "billing-client-links.local.json";
const SEEN_FILE = "billing-client-seen.local.json";
function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(dir(file), "utf8")) as T; } catch { return fallback; }
}
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(dir(file)), { recursive: true });
  fs.writeFileSync(dir(file), JSON.stringify(data, null, 2));
}

interface StoredClient { id: string; nameEnc: string; nameKey: string; identityKey: string; insurerId: string | null; profileEnc: string | null; createdAt: string }
interface StoredLink { clientId: string; clinicianId: string; createdAt: string }

const str = (v: unknown) => (v == null ? "" : String(v));
const normName = (first: string, last: string) => `${first} ${last}`.trim();
export const nameKeyOf = (first: string, last: string) => blindIndex(normName(first, last));
/** Practice identity: name + DOB. With no DOB it collapses to the name key, so a
 *  name-only record and blindIndex(name) share a value and can be reconciled. */
export const identityKeyOf = (first: string, last: string, dob?: string) =>
  dob ? blindIndex(`${normName(first, last)}|${dob.trim()}`) : nameKeyOf(first, last);

function decodeName(nameEnc: string): { first: string; last: string } {
  try { return JSON.parse(decrypt(nameEnc)); } catch { return { first: "[unreadable]", last: "" }; }
}
function decodeProfile(profileEnc: string | null): ClientProfile {
  if (!profileEnc) return {};
  try { return JSON.parse(decrypt(profileEnc)) as ClientProfile; } catch { return {}; }
}
const encodeProfile = (p: ClientProfile): string | null =>
  p && Object.keys(p).length ? encrypt(JSON.stringify(p)) : null;

// ---------------------------------------------------------------------------
// Link helpers (which clinicians see which clients)
// ---------------------------------------------------------------------------
async function clinicianIdsFor(clientIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (clientIds.length === 0) return out;
  if (usePostgres) {
    const sql = await pg();
    const rows = (await sql`SELECT client_id, clinician_id FROM billing_client_clinicians WHERE client_id = ANY(${clientIds})`) as Record<string, unknown>[];
    for (const r of rows) (out.get(str(r.client_id)) ?? out.set(str(r.client_id), []).get(str(r.client_id))!)!.push(str(r.clinician_id));
    return out;
  }
  for (const l of readJson<StoredLink[]>(LINK_FILE, [])) {
    if (!clientIds.includes(l.clientId)) continue;
    (out.get(l.clientId) ?? out.set(l.clientId, []).get(l.clientId)!)!.push(l.clinicianId);
  }
  return out;
}

function rowToClient(c: StoredClient, clinicianIds: string[]): Client {
  const { first, last } = decodeName(c.nameEnc);
  return { id: c.id, first, last, insurerId: c.insurerId, clinicianIds, profile: decodeProfile(c.profileEnc), createdAt: c.createdAt };
}

async function loadStoredClients(): Promise<StoredClient[]> {
  if (usePostgres) {
    const sql = await pg();
    const rows = (await sql`SELECT id, name_enc, name_key, identity_key, insurer_id, profile_enc, created_at FROM billing_clients ORDER BY created_at DESC`) as Record<string, unknown>[];
    return rows.map((r) => ({ id: str(r.id), nameEnc: str(r.name_enc), nameKey: str(r.name_key), identityKey: str(r.identity_key), insurerId: r.insurer_id ? str(r.insurer_id) : null, profileEnc: r.profile_enc ? str(r.profile_enc) : null, createdAt: str(r.created_at) }));
  }
  return readJson<StoredClient[]>(FILE, []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** A clinician's own roster — only clients linked to them. */
export async function listClients(clinicianId: string): Promise<Client[]> {
  if (usePostgres) {
    const sql = await pg();
    const rows = (await sql`
      SELECT c.id, c.name_enc, c.name_key, c.identity_key, c.insurer_id, c.profile_enc, c.created_at
      FROM billing_clients c
      JOIN billing_client_clinicians l ON l.client_id = c.id
      WHERE l.clinician_id = ${clinicianId}
      ORDER BY c.created_at DESC`) as Record<string, unknown>[];
    const stored = rows.map((r) => ({ id: str(r.id), nameEnc: str(r.name_enc), nameKey: str(r.name_key), identityKey: str(r.identity_key), insurerId: r.insurer_id ? str(r.insurer_id) : null, profileEnc: r.profile_enc ? str(r.profile_enc) : null, createdAt: str(r.created_at) }));
    return stored.map((c) => rowToClient(c, [clinicianId]));
  }
  const links = readJson<StoredLink[]>(LINK_FILE, []).filter((l) => l.clinicianId === clinicianId);
  const ids = new Set(links.map((l) => l.clientId));
  return (await loadStoredClients()).filter((c) => ids.has(c.id)).map((c) => rowToClient(c, [clinicianId]));
}

/** Every client in the practice — biller/owner only. Carries each client's
 *  full set of clinicians so the caller can show who they're seen by. */
export async function listAllClients(): Promise<Client[]> {
  const stored = await loadStoredClients();
  const byClient = await clinicianIdsFor(stored.map((c) => c.id));
  return stored.map((c) => rowToClient(c, byClient.get(c.id) ?? []));
}

/** One client by id, with its clinicians. No access check here — callers gate. */
export async function getClient(id: string): Promise<Client | null> {
  const stored = (await loadStoredClients()).find((c) => c.id === id);
  if (!stored) return null;
  const byClient = await clinicianIdsFor([id]);
  return rowToClient(stored, byClient.get(id) ?? []);
}

/** True if a clinician is linked to a client (for isolation checks). */
export async function clinicianSeesClient(clientId: string, clinicianId: string): Promise<boolean> {
  const map = await clinicianIdsFor([clientId]);
  return (map.get(clientId) ?? []).includes(clinicianId);
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

async function insertLink(clientId: string, clinicianId: string) {
  const createdAt = new Date().toISOString();
  if (usePostgres) {
    const sql = await pg();
    await sql`INSERT INTO billing_client_clinicians (client_id, clinician_id, created_at) VALUES (${clientId}, ${clinicianId}, ${createdAt}) ON CONFLICT DO NOTHING`;
    return;
  }
  const links = readJson<StoredLink[]>(LINK_FILE, []);
  if (links.some((l) => l.clientId === clientId && l.clinicianId === clinicianId)) return;
  links.push({ clientId, clinicianId, createdAt });
  writeJson(LINK_FILE, links);
}

async function insertClient(c: StoredClient) {
  if (usePostgres) {
    const sql = await pg();
    await sql`INSERT INTO billing_clients (id, name_enc, name_key, identity_key, insurer_id, profile_enc, created_at)
      VALUES (${c.id}, ${c.nameEnc}, ${c.nameKey}, ${c.identityKey}, ${c.insurerId}, ${c.profileEnc}, ${c.createdAt})`;
    return;
  }
  writeJson(FILE, [...readJson<StoredClient[]>(FILE, []), c]);
}

async function saveClientFields(id: string, insurerId: string | null, identityKey: string, profileEnc: string | null) {
  if (usePostgres) {
    const sql = await pg();
    await sql`UPDATE billing_clients SET insurer_id = ${insurerId}, identity_key = ${identityKey}, profile_enc = ${profileEnc} WHERE id = ${id}`;
    return;
  }
  const all = readJson<StoredClient[]>(FILE, []);
  const s = all.find((x) => x.id === id);
  if (!s) return;
  s.insurerId = insurerId; s.identityKey = identityKey; s.profileEnc = profileEnc;
  writeJson(FILE, all);
}

/** Like saveClientFields but also rewrites the encrypted name and its blind
 *  indexes — used when a client is renamed (e.g. to match the insurer's records
 *  so claims aren't denied on a name mismatch). */
async function saveClientNameFields(id: string, nameEnc: string, nameKey: string, insurerId: string | null, identityKey: string, profileEnc: string | null) {
  if (usePostgres) {
    const sql = await pg();
    await sql`UPDATE billing_clients SET name_enc = ${nameEnc}, name_key = ${nameKey}, insurer_id = ${insurerId}, identity_key = ${identityKey}, profile_enc = ${profileEnc} WHERE id = ${id}`;
    return;
  }
  const all = readJson<StoredClient[]>(FILE, []);
  const s = all.find((x) => x.id === id);
  if (!s) return;
  s.nameEnc = nameEnc; s.nameKey = nameKey; s.insurerId = insurerId; s.identityKey = identityKey; s.profileEnc = profileEnc;
  writeJson(FILE, all);
}

/** Merge two profiles, keeping existing non-empty values and filling gaps from
 *  the incoming one (so a later import can enrich a sparse record). */
function mergeProfile(existing: ClientProfile, incoming: ClientProfile): ClientProfile {
  const out: ClientProfile = { ...incoming, ...existing };
  if (incoming.address || existing.address) out.address = { ...incoming.address, ...existing.address };
  if (incoming.insurance || existing.insurance) out.insurance = { ...incoming.insurance, ...existing.insurance };
  if (existing.diagnosis?.length) out.diagnosis = existing.diagnosis;
  else if (incoming.diagnosis?.length) out.diagnosis = incoming.diagnosis;
  return out;
}

export interface ClientInput {
  first: string;
  last: string;
  insurerId: string | null;
  profile?: ClientProfile;
}

/** Normalised contact emails on a profile (the client's and the guardian's) —
 *  used as an identity signal when matching, so a shared email proves two
 *  same-name records are the same person. */
function emailsOf(p: ClientProfile): string[] {
  return [p.email, p.guardian?.email].map((e) => (e || "").trim().toLowerCase()).filter(Boolean);
}

/** A date-format-independent birthday key: the 4-digit year plus the other two
 *  numbers (day/month, order-independent), so "2010-05-14", "05/14/2010" and
 *  "14/05/2010" all compare equal. This matters because the stored blind index
 *  only matches an IDENTICAL DOB string, so the same birthday written in a
 *  different format would otherwise look like a new person and duplicate the
 *  record. Falls back to the lowercased raw string for an unfamiliar shape. */
function dobKey(dob?: string): string {
  const s = (dob || "").trim();
  if (!s) return "";
  const nums = s.match(/\d+/g);
  if (!nums || nums.length < 3) return s.toLowerCase();
  const yi = nums.findIndex((n) => n.length === 4);
  if (yi === -1) return s.toLowerCase();
  const rest = nums.filter((_, i) => i !== yi).map((n) => n.padStart(2, "0")).sort();
  return `${nums[yi]}-${rest.join("-")}`;
}

interface EnsureResult { client: StoredClient; created: boolean; linked: boolean }

/** Find-or-create a practice-level client by NAME + DOB, then make sure the
 *  clinician is linked to them. Enriches a sparse existing record (e.g. a
 *  name-only import) when new details arrive. The heart of dedup. */
async function ensureClient(clinicianId: string, input: ClientInput, all: StoredClient[]): Promise<EnsureResult> {
  const first = input.first.trim(), last = input.last.trim();
  const profile = input.profile ?? {};
  const dob = profile.dob?.trim() || undefined;
  const nk = nameKeyOf(first, last);
  const idk = identityKeyOf(first, last, dob);

  // Candidates: same name across the practice.
  const sameName = all.filter((c) => c.nameKey === nk);
  // A match may cross into another clinician's record, so guard the isolation
  // boundary: a bare NAME collision must NOT link one clinician to a different
  // clinician's client. We reuse another clinician's record only when identity is
  // PROVEN — exact name+DOB, a SHARED EMAIL, or the SAME birthday in a different
  // date format — otherwise we reuse only a record the caller already sees, and
  // fall back to creating a fresh one.
  const linkMap = sameName.length ? await clinicianIdsFor(sameName.map((c) => c.id)) : new Map<string, string[]>();
  const callerLinked = (c: StoredClient) => (linkMap.get(c.id) ?? []).includes(clinicianId);

  // Decode the same-name profiles once so email + birthday can be compared
  // against stored data directly (not just via the exact-string blind index).
  // This is what stops the duplicates: intake arrives with an email and a DOB,
  // and an existing booking/hub record for the same person is reused instead of
  // a second record being created — even if that record wasn't linked to this
  // clinician yet, or stored the DOB in another format.
  const sameNameP = sameName.map((c) => ({ c, p: decodeProfile(c.profileEnc) }));
  const wantEmails = emailsOf(profile);
  const wantDob = dobKey(dob);
  const shareEmail = (p: ClientProfile) => { const es = emailsOf(p); return es.length > 0 && es.some((e) => wantEmails.includes(e)); };

  let match: StoredClient | undefined;
  // Proven identity — safe to reconcile even across clinicians:
  if (dob) match = sameName.find((c) => c.identityKey === idk);                              // exact name + DOB
  if (!match && wantEmails.length) match = sameNameP.find((x) => shareEmail(x.p))?.c;        // same name + shared email
  if (!match && wantDob) match = sameNameP.find((x) => dobKey(x.p.dob) === wantDob)?.c;      // same name + same birthday, any format
  // Caller-scoped fallbacks — can't prove identity to another clinician's record:
  if (!match && dob) match = sameName.find((c) => c.identityKey === nk && callerLinked(c));  // upgrade the caller's OWN name-only stub
  if (!match && !dob) match = sameName.find((c) => c.identityKey === idk && callerLinked(c)) // the caller's own name-only record
    || sameName.find((c) => callerLinked(c));                                               // any of this name the caller already sees

  if (match) {
    // Enrich: fill the usual insurer + any missing profile fields; upgrade a
    // name-only stub's identity once we learn the DOB.
    const merged = mergeProfile(decodeProfile(match.profileEnc), profile);
    const newInsurer = match.insurerId ?? input.insurerId;
    const newIdentity = merged.dob ? identityKeyOf(first, last, merged.dob) : match.identityKey;
    const changed = newInsurer !== match.insurerId || newIdentity !== match.identityKey || JSON.stringify(merged) !== JSON.stringify(decodeProfile(match.profileEnc));
    if (changed) {
      match.insurerId = newInsurer; match.identityKey = newIdentity; match.profileEnc = encodeProfile(merged);
      await saveClientFields(match.id, newInsurer, newIdentity, match.profileEnc);
    }
    const linked = !(await clinicianSeesClient(match.id, clinicianId));
    if (linked) await insertLink(match.id, clinicianId);
    return { client: match, created: false, linked };
  }

  const created: StoredClient = {
    id: randomId(), nameEnc: encrypt(JSON.stringify({ first, last })), nameKey: nk, identityKey: idk,
    insurerId: input.insurerId, profileEnc: encodeProfile(profile), createdAt: new Date().toISOString(),
  };
  await insertClient(created);
  await insertLink(created.id, clinicianId);
  all.push(created);
  return { client: created, created: true, linked: true };
}

/** Public: find-or-create one client and link the clinician. Returns the id to
 *  stamp on a session. Used when logging a session for someone. */
export async function resolveClient(clinicianId: string, input: ClientInput): Promise<string> {
  const all = await loadStoredClients();
  const { client } = await ensureClient(clinicianId, input, all);
  return client.id;
}

/** True if this person is already a client in the practice's system (the client
 *  hub): their NAME matches an existing record AND that record's email matches
 *  the one given. Name is matched on the same key the hub uses for dedup (case-
 *  and spacing-insensitive); email narrows it so two different people who share a
 *  name aren't treated as the same client. Used to suppress AUTOMATIC intake
 *  sends to established clients at booking — staff can still send intake by hand.
 *  Without an email to confirm identity we can't be sure it's the same person, so
 *  we return false (lean toward sending). The guardian's email counts too, for
 *  minors billed through a parent. Must be evaluated BEFORE a booking creates or
 *  links its own client record, or it would see the record it just made. */
export async function clientInSystem(name: string, email?: string): Promise<boolean> {
  const parts = name.trim().replace(/\s+/g, " ").split(" ");
  const first = parts[0] ?? "";
  const last = parts.length > 1 ? parts.slice(1).join(" ") : "";
  const wantEmail = (email || "").trim().toLowerCase();
  if ((!first && !last) || !wantEmail) return false;
  const key = nameKeyOf(first, last);
  try {
    const all = await loadStoredClients();
    return all.some((c) => {
      if (c.nameKey !== key) return false;
      const p = decodeProfile(c.profileEnc);
      const emails = [p.email, p.guardian?.email].map((e) => (e || "").trim().toLowerCase()).filter(Boolean);
      return emails.includes(wantEmail);
    });
  } catch {
    return false; // store unreachable: fail open (don't block a genuine send)
  }
}

/** Look up an EXISTING client's email by name, to auto-fill a staff-booked
 *  appointment where the clinician didn't type one. READ-ONLY: never creates a
 *  client. Returns {id,email} only when the name maps to exactly ONE email on
 *  file, so we never guess between namesakes with different emails. */
export async function findClientByName(name: string): Promise<{ id: string; email: string } | null> {
  const parts = (name || "").trim().replace(/\s+/g, " ").split(" ");
  const first = parts[0] ?? "";
  const last = parts.length > 1 ? parts.slice(1).join(" ") : "";
  if (!first && !last) return null;
  const key = nameKeyOf(first, last);
  try {
    const all = await loadStoredClients();
    const idByEmail = new Map<string, string>();   // lowercased email -> client id (first seen)
    const origByEmail = new Map<string, string>(); // lowercased email -> original casing
    for (const c of all) {
      if (c.nameKey !== key) continue;
      const p = decodeProfile(c.profileEnc);
      for (const raw of [p.email, p.guardian?.email]) {
        const v = (raw || "").trim();
        if (!v) continue;
        const lc = v.toLowerCase();
        if (!idByEmail.has(lc)) { idByEmail.set(lc, c.id); origByEmail.set(lc, v); }
      }
    }
    if (idByEmail.size !== 1) return null; // none on file, or ambiguous -> don't guess
    const lc = [...idByEmail.keys()][0];
    return { id: idByEmail.get(lc)!, email: origByEmail.get(lc)! };
  } catch { return null; }
}

/** Bulk add (from an import). Practice-level dedup: an existing person is reused
 *  (and linked to this clinician) rather than duplicated. */
export async function addClients(
  clinicianId: string,
  people: ClientInput[],
): Promise<{ added: number; linked: number; duplicates: number; ids: (string | null)[] }> {
  const all = await loadStoredClients();
  let added = 0, linked = 0, duplicates = 0;
  // ids[i] corresponds to people[i] (null for an empty/skipped row) so callers
  // can map each input row to the client record it resolved to.
  const ids: (string | null)[] = [];
  for (const p of people) {
    if (!p.first.trim() && !p.last.trim()) { ids.push(null); continue; }
    const res = await ensureClient(clinicianId, p, all);
    ids.push(res.client.id);
    if (res.created) added++;
    else if (res.linked) linked++;
    else duplicates++;
  }
  return { added, linked, duplicates, ids };
}

// ---------------------------------------------------------------------------
// Duplicate detection + merge (cleanup tool). Finds records that are the same
// person (same name AND a shared email or the same birthday), and merges the
// extras into one survivor without losing data.
// ---------------------------------------------------------------------------

export interface DuplicateRecord {
  id: string; first: string; last: string;
  dob?: string; email?: string; guardianEmail?: string; phone?: string; memberId?: string;
  insurerId: string | null; createdAt: string; clinicianIds: string[];
  docCount: number; noteCount: number; isSample: boolean;
}
export interface DuplicateGroup {
  key: string; records: DuplicateRecord[];
  confidence: "likely" | "possible"; // "likely" = a hard identity match; "possible" = name-only, verify
  reason: string;                     // why these were grouped, for the biller
}

/** Name tokens, lower-cased, punctuation (spaces/hyphens/apostrophes/commas)
 *  split out and de-duplicated, sorted — so word order, hyphenation and case
 *  don't matter. "Henry Moncrieffe", "HENRY-Moncrieffe" and "Moncrieffe, Henry"
 *  all yield the same tokens. */
function nameTokens(first: string, last: string): string[] {
  return [...new Set(`${first} ${last}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))].sort();
}
/** Levenshtein distance, short-circuited once it exceeds `max` (we only care
 *  about tiny typo distances). */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur[j] = v; if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
/** Do two names look like the same person? Three safe cases:
 *   1. identical token sets (word order / hyphen / case already normalised),
 *   2. one set fully contained in the other — a dropped or added surname
 *      ("Brown" vs "Chambers Brown"), min two tokens so a lone first name can't
 *      swallow everyone,
 *   3. every token matches except ONE on each side, and that odd pair is a tiny
 *      typo in a reasonably long token ("Markita"/"Martika", "Shaneka"/"Sheneka").
 *  The length floor on case 3 is what keeps siblings/twins apart: short different
 *  first names like "Jon"/"Jane" never pass. */
function nameSimilar(ta: string[], tb: string[], ja: string, jb: string): boolean {
  if (ja === jb) return true;
  const sa = new Set(ta), sb = new Set(tb);
  const subset = (s: Set<string>, t: Set<string>) => s.size >= 2 && [...s].every((x) => t.has(x));
  if (subset(sa, sb) || subset(sb, sa)) return true;
  if (ta.length !== tb.length) return false;
  const onlyA = ta.filter((x) => !sb.has(x)), onlyB = tb.filter((x) => !sa.has(x));
  if (onlyA.length !== 1 || onlyB.length !== 1) return false;         // more than one token differs
  const [x, y] = [onlyA[0], onlyB[0]], maxLen = Math.max(x.length, y.length);
  const d = editDistance(x, y, 2);
  return maxLen >= 5 && d <= 2 && d <= Math.ceil(maxLen * 0.34);      // a typo in a long-ish name only
}

/** Groups of client records that look like the SAME person. Candidates are
 *  joined when their NAMES match closely (spacing/hyphen/case/word-order
 *  forgiven, plus a dropped surname or a small typo), OR when a shared email or
 *  insurance member ID lines up with the same birthday. Each group is tagged
 *  "likely" (a hard identity match — same birthday, member ID, email or
 *  identical name) or "possible" (a near-name match to eyeball). Read-only. */
export async function findDuplicateGroups(): Promise<DuplicateGroup[]> {
  const all = await loadStoredClients();
  const rows = all.map((c) => ({ c, p: decodeProfile(c.profileEnc), nm: decodeName(c.nameEnc) }));
  const linkMap = await clinicianIdsFor(all.map((c) => c.id));
  const n = rows.length;
  const sig = rows.map((r) => {
    const tokens = nameTokens(r.nm.first, r.nm.last);
    return { tokens, joined: tokens.join(" "), emails: emailsOf(r.p), dob: dobKey(r.p.dob), member: (r.p.insurance?.memberId || "").trim() };
  });

  const parent = rows.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = sig[i], b = sig[j];
    const sharedEmail = a.emails.length > 0 && b.emails.length > 0 && a.emails.some((e) => b.emails.includes(e));
    const sameDob = !!a.dob && a.dob === b.dob;
    const sameMember = !!a.member && a.member === b.member;
    // Two recorded birthdays that DISAGREE are proof it's not one person (e.g.
    // "Cayla Ebanks" 2008 vs "Kayla Ebanks" 1997) — veto a name-only match.
    const dobConflict = !!a.dob && !!b.dob && a.dob !== b.dob;
    // Name match on its own, OR a hard identifier (email/member) confirmed by the
    // same birthday (the birthday rules out siblings on a shared policy/email).
    if ((!dobConflict && nameSimilar(a.tokens, b.tokens, a.joined, b.joined)) || ((sharedEmail || sameMember) && sameDob)) {
      parent[find(i)] = find(j);
    }
  }

  const clusters = new Map<number, number[]>();
  for (let i = 0; i < n; i++) { const root = find(i); const list = clusters.get(root) ?? []; list.push(i); clusters.set(root, list); }

  const groups: DuplicateGroup[] = [];
  for (const list of clusters.values()) {
    if (list.length < 2) continue;
    // Strongest shared signal across the group, for confidence + the biller's note.
    let hasMember = false, hasDob = false, hasEmail = false, hasIdentical = false;
    for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
      const a = sig[list[x]], b = sig[list[y]];
      if (a.member && a.member === b.member) hasMember = true;
      if (a.dob && a.dob === b.dob) hasDob = true;
      if (a.emails.length && b.emails.length && a.emails.some((e) => b.emails.includes(e))) hasEmail = true;
      if (a.joined === b.joined) hasIdentical = true;
    }
    const likely = hasMember || hasDob || hasEmail;
    const reason = hasMember ? "Same insurance member ID"
      : hasDob ? "Same date of birth"
      : hasEmail ? "Shared email"
      : hasIdentical ? "Identical name"
      : "Similar name — please verify";
    const records: DuplicateRecord[] = list.map((i) => {
      const { c, p, nm } = rows[i];
      return {
        id: c.id, first: nm.first, last: nm.last,
        dob: p.dob, email: p.email, guardianEmail: p.guardian?.email, phone: p.phone, memberId: p.insurance?.memberId,
        insurerId: c.insurerId, createdAt: c.createdAt, clinicianIds: linkMap.get(c.id) ?? [],
        docCount: p.documents?.length ?? 0, noteCount: p.notes?.length ?? 0, isSample: !!p.sample,
      };
    });
    groups.push({ key: records.map((r) => r.id).sort().join("-"), records, confidence: likely ? "likely" : "possible", reason });
  }
  // Likely matches first, then by name.
  groups.sort((a, b) => (a.confidence === b.confidence ? (a.records[0]?.last || "").localeCompare(b.records[0]?.last || "") : a.confidence === "likely" ? -1 : 1));
  return groups;
}

const byId = <T extends { id: string }>(xs: T[]): T[] => {
  const seen = new Set<string>(); const out: T[] = [];
  for (const x of xs) { if (x.id && seen.has(x.id)) continue; if (x.id) seen.add(x.id); out.push(x); }
  return out;
};

/** Combine two client profiles for a merge: the survivor's own values win, the
 *  duplicate fills any gaps, and the list fields (notes, documents, diagnoses,
 *  sent emails, deductible draws) are UNIONED so nothing is dropped. */
function combineProfiles(a: ClientProfile, b: ClientProfile): ClientProfile {
  const keep = <T>(x: T | undefined, y: T | undefined) => (x !== undefined && x !== null && x !== "" ? x : y);
  const obj = <T extends object>(x: T | undefined, y: T | undefined) => (x || y ? { ...(y as object), ...(x as object) } as T : undefined);
  const out: ClientProfile = { ...b, ...a };
  out.dob = keep(a.dob, b.dob); out.sex = keep(a.sex, b.sex);
  out.phone = keep(a.phone, b.phone); out.email = keep(a.email, b.email);
  out.address = obj(a.address, b.address);
  out.insurance = obj(a.insurance, b.insurance);
  out.guardian = obj(a.guardian, b.guardian);
  out.deductible = keep(a.deductible, b.deductible);
  out.benefit = keep(a.benefit, b.benefit);
  out.referral = keep(a.referral, b.referral);
  const dx = [...new Set([...(a.diagnosis ?? []), ...(b.diagnosis ?? [])])];
  if (dx.length) out.diagnosis = dx; else delete out.diagnosis;
  const dlog = [...(a.diagnosisLog ?? []), ...(b.diagnosisLog ?? [])];
  if (dlog.length) out.diagnosisLog = dlog; else delete out.diagnosisLog;
  const docs = byId([...(a.documents ?? []), ...(b.documents ?? [])]);
  if (docs.length) out.documents = docs; else delete out.documents;
  const notes = byId([...(a.notes ?? []), ...(b.notes ?? [])]).sort((x, y) => x.addedAt.localeCompare(y.addedAt));
  if (notes.length) out.notes = notes; else delete out.notes;
  const applied = [...(a.deductibleApplied ?? []), ...(b.deductibleApplied ?? [])];
  if (applied.length) out.deductibleApplied = applied; else delete out.deductibleApplied;
  const sent = byId([...(a.sentEmails ?? []), ...(b.sentEmails ?? [])]);
  if (sent.length) out.sentEmails = sent; else delete out.sentEmails;
  // The merged record is a real client unless EVERY part was a demo sample.
  if (a.sample && b.sample) out.sample = true; else delete out.sample;
  return out;
}

/** Client-table half of a merge: union the duplicates' profiles into the
 *  survivor, move their clinician links over, then delete the duplicate rows.
 *  Session/document/appointment reassignment is done by the caller
 *  (lib/clientMerge) BEFORE this runs, while the duplicate ids still exist. */
export async function mergeClientRecords(survivorId: string, duplicateIds: string[]): Promise<{ merged: string[] }> {
  const all = await loadStoredClients();
  const survivor = all.find((c) => c.id === survivorId);
  if (!survivor) throw new Error("Survivor record not found.");
  const dups = [...new Set(duplicateIds)].filter((id) => id && id !== survivorId)
    .map((id) => all.find((c) => c.id === id)).filter((c): c is StoredClient => !!c);
  if (!dups.length) return { merged: [] };

  let profile = decodeProfile(survivor.profileEnc);
  let insurerId = survivor.insurerId;
  const linkMap = await clinicianIdsFor([survivorId, ...dups.map((d) => d.id)]);
  for (const d of dups) {
    profile = combineProfiles(profile, decodeProfile(d.profileEnc));
    if (!insurerId) insurerId = d.insurerId;
    for (const clin of linkMap.get(d.id) ?? []) await insertLink(survivorId, clin);
  }
  const sname = decodeName(survivor.nameEnc);
  const identityKey = profile.dob ? identityKeyOf(sname.first, sname.last, profile.dob) : survivor.identityKey;
  await saveClientFields(survivorId, insurerId, identityKey, encodeProfile(profile));
  for (const d of dups) await deleteClient(d.id);
  return { merged: dups.map((d) => d.id) };
}

/** Remove a client record and its clinician links (used to clear demo data). */
export async function deleteClient(id: string): Promise<void> {
  if (usePostgres) {
    const sql = await pg();
    await sql`DELETE FROM billing_client_clinicians WHERE client_id = ${id}`;
    await sql`DELETE FROM billing_clients WHERE id = ${id}`;
    return;
  }
  writeJson(FILE, readJson<StoredClient[]>(FILE, []).filter((c) => c.id !== id));
  writeJson(LINK_FILE, readJson<StoredLink[]>(LINK_FILE, []).filter((l) => l.clientId !== id));
}

// ---- per-user "seen" (powers the "New" client tag, cleared per person) -------
// Whether THIS user has opened a client record. The "New" tag on the client list
// shows for a recently-added client until the viewing user has opened it — so the
// biller opening it doesn't clear it for the clinician, and vice versa.
interface StoredSeen { clientId: string; clinicianId: string; seenAt: string }

/** Record that a user opened a client. Lazily creates the table so production
 *  self-migrates on first use (the prod DB isn't reachable for a manual run).
 *  Best-effort — a failure here must never break opening a client record. */
export async function markClientSeen(clientId: string, clinicianId: string): Promise<void> {
  if (!clientId || !clinicianId) return;
  if (usePostgres) {
    const sql = await pg();
    try {
      await sql`CREATE TABLE IF NOT EXISTS billing_client_seen (client_id text NOT NULL, clinician_id text NOT NULL, seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (client_id, clinician_id))`;
      await sql`INSERT INTO billing_client_seen (client_id, clinician_id) VALUES (${clientId}, ${clinicianId}) ON CONFLICT (client_id, clinician_id) DO NOTHING`;
    } catch (e) { console.error("markClientSeen failed:", e); }
    return;
  }
  const all = readJson<StoredSeen[]>(SEEN_FILE, []);
  if (!all.some((x) => x.clientId === clientId && x.clinicianId === clinicianId)) {
    all.push({ clientId, clinicianId, seenAt: new Date().toISOString() });
    writeJson(SEEN_FILE, all);
  }
}

/** Which of these clients THIS user has already opened. A missing table (before
 *  the first write) reads as "none seen", so a fresh client correctly shows New. */
export async function seenClientIds(clinicianId: string, clientIds: string[]): Promise<Set<string>> {
  const ids = clientIds.filter(Boolean);
  if (!clinicianId || ids.length === 0) return new Set();
  if (usePostgres) {
    const sql = await pg();
    try {
      const rows = (await sql`SELECT client_id FROM billing_client_seen WHERE clinician_id = ${clinicianId} AND client_id = ANY(${ids})`) as Record<string, unknown>[];
      return new Set(rows.map((r) => str(r.client_id)));
    } catch { return new Set(); }
  }
  return new Set(readJson<StoredSeen[]>(SEEN_FILE, []).filter((x) => x.clinicianId === clinicianId && ids.includes(x.clientId)).map((x) => x.clientId));
}

/** Every seeded demo client, for bulk cleanup. Matches the `sample` flag AND the
 *  "Sample-" name all demo records carry — so a demo client that was edited (and
 *  lost its flag) is still swept, while real clients are never touched. */
export async function listSampleClients(): Promise<Client[]> {
  const isDemo = (c: Client) => c.profile.sample || /sample-/i.test(c.last) || /sample-/i.test(c.first);
  return (await listAllClients()).filter(isDemo);
}

/** One line of the diagnosis audit trail. */
export interface DiagnosisLogEntry { by: string; byName: string; at: string; action: "add" | "remove"; code: string }

/** Set a client's ICD-10 diagnoses and record every add/remove in the audit log
 *  (who, when, which code). Editable by anyone who can see the client; the log is
 *  append-only so a change can always be traced. */
export async function setClientDiagnoses(id: string, codes: string[], by: string, byName: string): Promise<Client | null> {
  const client = await getClient(id);
  if (!client) return null;
  const prev = client.profile.diagnosis ?? [];
  const next = [...new Set(codes.map((c) => c.trim()).filter(Boolean))];
  const added = next.filter((c) => !prev.includes(c));
  const removed = prev.filter((c) => !next.includes(c));
  if (added.length === 0 && removed.length === 0) return client;
  const at = new Date().toISOString();
  const entries: DiagnosisLogEntry[] = [
    ...added.map((code) => ({ by, byName, at, action: "add" as const, code })),
    ...removed.map((code) => ({ by, byName, at, action: "remove" as const, code })),
  ];
  const profile = { ...client.profile, diagnosis: next, diagnosisLog: [...(client.profile.diagnosisLog ?? []), ...entries] };
  return updateClient(id, client.insurerId, profile);
}

/** Set (or clear) a client's annual deductible. Amount 0 clears it. */
export async function setDeductible(id: string, amount: number, year: number): Promise<Client | null> {
  const client = await getClient(id);
  if (!client) return null;
  const amt = Math.max(0, money2(amount));
  const deductible = amt > 0 ? { amount: amt, year: Math.floor(year) } : undefined;
  return updateClient(id, client.insurerId, { ...client.profile, deductible });
}

/** Set (or clear) a client's total insurance funds for a plan year. Amount 0 clears it. */
export async function setBenefit(id: string, amount: number, year: number): Promise<Client | null> {
  const client = await getClient(id);
  if (!client) return null;
  const amt = Math.max(0, money2(amount));
  const benefit = amt > 0 ? { amount: amt, year: Math.floor(year) } : undefined;
  return updateClient(id, client.insurerId, { ...client.profile, benefit });
}

/** Set (or clear) a client's referral, edited inline on the record. */
export async function setReferral(id: string, referral: ClientReferral | null): Promise<Client | null> {
  const client = await getClient(id);
  if (!client) return null;
  return updateClient(id, client.insurerId, { ...client.profile, referral: referral ?? undefined });
}

/** Add a shared "team note" to a client (benefits, reminders, admin notes the
 *  whole team sees). Returns the updated note list, newest last. */
export async function addClientNote(id: string, note: { authorId: string; authorName: string; role: string; text: string }): Promise<ClientNote[] | null> {
  const client = await getClient(id);
  if (!client) return null;
  const entry: ClientNote = {
    id: randomId(), authorId: note.authorId, authorName: note.authorName,
    role: note.role, text: note.text.trim().slice(0, 4000), addedAt: new Date().toISOString(),
  };
  const notes = [...(client.profile.notes ?? []), entry];
  await updateClient(id, client.insurerId, { ...client.profile, notes });
  return notes;
}

/** Remove a team note by id. Returns the updated note list. */
export async function deleteClientNote(id: string, noteId: string): Promise<ClientNote[] | null> {
  const client = await getClient(id);
  if (!client) return null;
  const notes = (client.profile.notes ?? []).filter((n) => n.id !== noteId);
  await updateClient(id, client.insurerId, { ...client.profile, notes });
  return notes;
}

/** Draw a session down against the deductible. The amount is capped at whatever
 *  is LEFT of the deductible (so the boundary session takes only the remainder),
 *  and refuses to add anything once the deductible is already met. Returns the
 *  updated client, plus the amount actually applied. */
export async function applyToDeductible(id: string, input: { sessionId?: string | null; date: string; amount: number; note?: string }): Promise<{ client: Client; applied: number } | null> {
  const client = await getClient(id);
  if (!client) return null;
  const amount = client.profile.deductible?.amount ?? 0;
  const already = money2((client.profile.deductibleApplied ?? []).reduce((t, a) => t + (a.amount || 0), 0));
  const remaining = money2(Math.max(0, amount - already));
  const applied = money2(Math.min(Math.max(0, input.amount), remaining)); // cap at what's left
  if (applied <= 0) return { client, applied: 0 }; // deductible already met — nothing to draw
  const entry: DeductibleApplied = { id: randomId(), sessionId: input.sessionId ?? null, date: input.date, amount: applied, note: input.note?.trim() || undefined };
  const list = [...(client.profile.deductibleApplied ?? []), entry];
  const updated = await updateClient(id, client.insurerId, { ...client.profile, deductibleApplied: list });
  return updated ? { client: updated, applied } : null;
}

/** Undo a session's draw-down against the deductible. */
export async function removeDeductibleApplied(id: string, entryId: string): Promise<Client | null> {
  const client = await getClient(id);
  if (!client) return null;
  const list = (client.profile.deductibleApplied ?? []).filter((a) => a.id !== entryId);
  return updateClient(id, client.insurerId, { ...client.profile, deductibleApplied: list });
}

/** Append an entry to a client's sent-email history (newest kept last). Records
 *  both successes and failures so the record is a truthful paper trail. */
export async function recordSentEmail(id: string, entry: Omit<SentEmail, "id" | "at">): Promise<Client | null> {
  const client = await getClient(id);
  if (!client) return null;
  const row: SentEmail = { id: randomId(), at: new Date().toISOString(), ...entry };
  const list = [...(client.profile.sentEmails ?? []), row];
  const saved = await updateClient(id, client.insurerId, { ...client.profile, sentEmails: list });
  if (!entry.ok) {
    // A client email that didn't send alerts the client's own clinician(s) so they
    // can fix the address and resend. Best-effort — never breaks logging.
    try { await notifyClientEmailProblem(id, { kind: entry.kind, reason: entry.reason || "unknown error" }); } catch { /* non-fatal */ }
  } else {
    // A successful send to an address clears any earlier bounce flag on it.
    try { const { resolveBounce } = await import("./emailBounces"); await resolveBounce(entry.to); } catch { /* non-fatal */ }
  }
  return saved;
}

// Human labels for the alert — no client name or address, just what was tried.
const EMAIL_KIND_LABEL: Record<SentEmailKind, string> = {
  invoice: "invoice", claim: "insurance claim", authorization: "HSA authorization packet",
  booking: "booking confirmation",
  intake: "intake invite", reminder: "appointment reminder", reschedule: "reschedule notice",
  cancel: "cancellation notice", waitlist: "waitlist offer", birthday: "birthday greeting",
  portal: "portal link", payment: "payment link", other: "email",
};

/** A client email didn't land — either rejected at send time or bounced later
 *  (the Resend webhook). Alerts the CLIENT'S OWN clinician(s) — not admins — so the
 *  person who owns the relationship fixes the address and resends. The in-app /
 *  push body carries no client name or address (same privacy rule as the rest of
 *  our notifications); the clinician's own email names their client. When bounced,
 *  the address is flagged so the calendar shows it on that client's appointments.
 *  Exported so the bounce webhook can reuse the exact same routing. */
export async function notifyClientEmailProblem(clientId: string, opts: { kind?: SentEmailKind; reason: string; bounced?: boolean }): Promise<void> {
  const label = EMAIL_KIND_LABEL[opts.kind || "other"] || "email";
  const href = `/billing/clients/${clientId}`;
  const client = await getClient(clientId).catch(() => null);
  const clinicianIds = client?.clinicianIds ?? [];
  if (!clinicianIds.length) return; // no owning clinician to route to; nothing to do
  const title = opts.bounced ? "A client's email bounced" : "A client email didn't send";
  const firstName = (client?.first || "your client").trim() || "your client";
  try {
    const [{ notifyClinician }, { getClinician }, { sendBrandedEmail }] = await Promise.all([
      import("./notifications"), import("./clinicians"), import("./email"),
    ]);
    await Promise.all(clinicianIds.map(async (cid) => {
      // In-app + push: PHI-free (no name / address), link opens the client record.
      await notifyClinician(cid, { type: "alert", title, body: `${label} · ${opts.reason}`, url: href }).catch(() => {});
      // Email the clinician directly (they asked to hear about it by email too).
      const clin = getClinician(cid);
      if (!clin?.email) return;
      const base = (process.env.APP_URL || "").replace(/\/$/, "");
      await sendBrandedEmail(clin.email, opts.bounced ? "A client's email bounced" : "A client email couldn't be sent", {
        heading: opts.bounced ? "An email to your client bounced" : "An email to your client couldn't be sent",
        greetingName: (clin.name || "").replace(/^Dr\.?\s+/i, "").split(" ")[0] || undefined,
        intro: `We tried to send ${firstName} ${label === "email" ? "an email" : `their ${label}`}, but it ${opts.bounced ? "bounced" : "could not be sent"}: ${opts.reason}. Their address may be wrong. Please check it and resend.`,
        rows: [{ label: "Client", value: firstName }, { label: "What", value: label }],
        buttons: base ? [{ label: "Open the client", url: `${base}${href}` }] : undefined,
        outro: "Once you correct the address and a message sends, this clears automatically.",
        footerNote: "This message is confidential and intended only for the named recipient.",
      }).catch(() => {});
    }));
  } catch { /* non-fatal */ }
}

/** The client-hub id whose own email (or guardian email) matches, or null.
 *  First match wins — fine for the usual distinct-email case; pass an explicit
 *  clientId where siblings may share a guardian address. Read-only. */
export async function findClientIdByEmail(email: string): Promise<string | null> {
  const want = (email || "").trim().toLowerCase();
  if (!want) return null;
  try {
    for (const c of await loadStoredClients()) {
      const p = decodeProfile(c.profileEnc);
      if ([p.email, p.guardian?.email].some((e) => (e || "").trim().toLowerCase() === want)) return c.id;
    }
  } catch { /* store unreachable */ }
  return null;
}

/** Log a system email to a client's record (the unified "Emails sent" history).
 *  Attaches by clientId when known, else resolves by recipient address; if no
 *  client record matches, it's simply not logged. Best-effort: never throws. */
export async function logClientEmail(entry: {
  to: string; kind: SentEmailKind; subject: string; ok: boolean; reason?: string; clientId?: string | null; byName?: string;
}): Promise<void> {
  try {
    const id = (entry.clientId && (await getClient(entry.clientId))) ? entry.clientId : await findClientIdByEmail(entry.to);
    if (!id) return;
    await recordSentEmail(id, { kind: entry.kind, to: entry.to, subject: entry.subject, byId: "", byName: entry.byName || "System", ok: entry.ok, reason: entry.reason });
  } catch { /* logging must never break a send */ }
}

/** Edit a client's usual insurer + profile (biller/clinician editing a record). */
export async function updateClient(id: string, insurerId: string | null, profile: ClientProfile, name?: { first: string; last: string }): Promise<Client | null> {
  const all = await loadStoredClients();
  const c = all.find((x) => x.id === id);
  if (!c) return null;
  const cur = decodeName(c.nameEnc);
  // A rename supplies a new name; otherwise keep the stored one. The identity key
  // (name + DOB) and name key are always recomputed from whichever name applies.
  const first = name ? name.first : cur.first;
  const last = name ? name.last : cur.last;
  const identityKey = identityKeyOf(first, last, profile.dob?.trim() || undefined);
  const profileEnc = encodeProfile(profile);
  if (name && (name.first !== cur.first || name.last !== cur.last)) {
    const nameEnc = encrypt(JSON.stringify({ first, last }));
    await saveClientNameFields(id, nameEnc, nameKeyOf(first, last), insurerId, identityKey, profileEnc);
  } else {
    await saveClientFields(id, insurerId, identityKey, profileEnc);
  }
  return getClient(id);
}

/** Link two client records as partners (couple services), writing each other's
 *  id into both profiles' partnerClientId. Best-effort; idempotent. Returns true
 *  once both point at each other. */
export async function linkPartners(aId: string, bId: string): Promise<boolean> {
  if (!aId || !bId || aId === bId) return false;
  const [a, b] = await Promise.all([getClient(aId), getClient(bId)]);
  if (!a || !b) return false;
  if (a.profile.partnerClientId === bId && b.profile.partnerClientId === aId) return true;
  await updateClient(aId, a.insurerId, { ...a.profile, partnerClientId: bId });
  await updateClient(bId, b.insurerId, { ...b.profile, partnerClientId: aId });
  return true;
}
