// =============================================================================
// Scheduling — Phase 1 foundation. (ADDITIVE; separate from intake, billing and
// comms tables, and connects to them by shared ids rather than touching them.)
//   • Production: Neon Postgres (DATABASE_URL), scheduling_* tables.
//   • Local dev:  data/scheduling-*.local.json (gitignored).
// This file starts with appointment types; availability and appointments follow
// in the same additive style. Everything degrades to empty if unmigrated, so a
// page never 500s before the tables exist.
// =============================================================================

import fs from "fs";
import path from "path";
import { randomId } from "./crypto";
import { externalBusyIntervals } from "./externalBusy";
import { isCaymanHoliday } from "./caymanHolidays";

export type AppointmentMode = "in_person" | "virtual" | "either";

// A custom question a client answers when booking this service.
export type QuestionKind = "text" | "textarea" | "select" | "checkbox";
export interface BookingQuestion {
  id: string;
  label: string;
  kind: QuestionKind;
  required: boolean;
  options: string[]; // for "select"
}
// A client's answer, captured on the appointment (label kept so it reads even
// if the question is later edited/removed).
export interface QuestionAnswer { questionId: string; label: string; value: string }

export interface AppointmentType {
  id: string;
  name: string;
  category: string;
  description: string;           // shown to clients on the booking page
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  price: number;                 // KYD, shown at booking; 0 = not shown
  color: string;                 // hex, for the calendar
  mode: AppointmentMode;
  capacity: number;              // 1 = individual; >1 = group/workshop (seats)
  baselineCptCodes: string[];    // starting codes; editable on the session later
  questions: BookingQuestion[];  // custom intake questions asked at booking
  intakeFormKey: string | null;  // which intake form to attach, if any
  newClientIntakeOnly: boolean;  // only require the form for new clients
  active: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

const QKINDS: QuestionKind[] = ["text", "textarea", "select", "checkbox"];
function parseQuestions(v: unknown): BookingQuestion[] {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  if (!Array.isArray(raw)) return [];
  return raw.map((q: Record<string, unknown>) => ({
    id: str(q.id) || randomId(),
    label: str(q.label).trim(),
    kind: QKINDS.includes(q.kind as QuestionKind) ? (q.kind as QuestionKind) : "text",
    required: !!q.required,
    options: Array.isArray(q.options) ? q.options.map(str).map((s) => s.trim()).filter(Boolean) : [],
  })).filter((q) => q.label);
}
function parseAnswers(v: unknown): QuestionAnswer[] {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  if (!Array.isArray(raw)) return [];
  return raw.map((a: Record<string, unknown>) => ({ questionId: str(a.questionId), label: str(a.label), value: str(a.value) })).filter((a) => a.label);
}

const usePostgres = !!process.env.DATABASE_URL;
async function pg() {
  const { neon } = await import("@neondatabase/serverless");
  return neon(process.env.DATABASE_URL as string);
}

const FILE = "scheduling-types.local.json";
const dir = (f: string) => path.join(process.cwd(), "data", f);
function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(dir(file), "utf8")) as T; } catch { return fallback; }
}
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(dir(file)), { recursive: true });
  fs.writeFileSync(dir(file), JSON.stringify(data, null, 2));
}

const str = (v: unknown) => (v == null ? "" : String(v));
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : str(v));
const now = () => new Date().toISOString();
const MODES: AppointmentMode[] = ["in_person", "virtual", "either"];
const asMode = (v: unknown): AppointmentMode => (MODES.includes(v as AppointmentMode) ? (v as AppointmentMode) : "in_person");
function parseCodes(v: unknown): string[] {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  return Array.isArray(raw) ? raw.map(str).filter(Boolean) : [];
}

function rowToType(r: Record<string, unknown>): AppointmentType {
  return {
    id: str(r.id), name: str(r.name), category: str(r.category), description: str(r.description),
    durationMin: num(r.duration_min), bufferBeforeMin: num(r.buffer_before_min), bufferAfterMin: num(r.buffer_after_min),
    price: num(r.price), color: str(r.color) || "#2f8e93", mode: asMode(r.mode),
    capacity: Math.max(1, num(r.capacity) || 1),
    baselineCptCodes: parseCodes(r.baseline_cpt_codes),
    questions: parseQuestions(r.questions),
    intakeFormKey: r.intake_form_key ? str(r.intake_form_key) : null,
    newClientIntakeOnly: !!r.new_client_intake_only,
    active: r.active == null ? true : !!r.active,
    sortOrder: num(r.sort_order), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  };
}

export async function listAppointmentTypes(): Promise<AppointmentType[]> {
  let rows: AppointmentType[];
  try {
    if (usePostgres) {
      const sql = await pg();
      const res = (await sql`SELECT * FROM scheduling_appointment_types`) as Record<string, unknown>[];
      rows = res.map(rowToType);
    } else {
      // Default fields added after some records were written (capacity), so old
      // dev rows read back consistently.
      rows = readJson<AppointmentType[]>(FILE, []).map((r) => ({ ...r, capacity: Math.max(1, Number(r.capacity) || 1), description: str(r.description), questions: parseQuestions(r.questions) }));
    }
  } catch {
    return []; // table not migrated yet — don't break the page
  }
  return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
}

type TypeInput = Partial<Omit<AppointmentType, "id" | "createdAt" | "updatedAt">>;

function normalize(input: TypeInput, base?: AppointmentType): AppointmentType {
  const t = now();
  const b = base ?? {
    id: randomId(), name: "", category: "", description: "", durationMin: 50, bufferBeforeMin: 0, bufferAfterMin: 0,
    price: 0, color: "#2f8e93", mode: "in_person" as AppointmentMode, capacity: 1, baselineCptCodes: [], questions: [],
    intakeFormKey: null, newClientIntakeOnly: true, active: true, sortOrder: 0, createdAt: t, updatedAt: t,
  };
  return {
    ...b,
    capacity: input.capacity != null ? Math.max(1, num(input.capacity)) : b.capacity,
    name: input.name != null ? str(input.name).trim() : b.name,
    category: input.category != null ? str(input.category).trim() : b.category,
    description: input.description != null ? str(input.description).trim() : b.description,
    questions: input.questions != null ? parseQuestions(input.questions) : b.questions,
    durationMin: input.durationMin != null ? Math.max(5, num(input.durationMin)) : b.durationMin,
    bufferBeforeMin: input.bufferBeforeMin != null ? Math.max(0, num(input.bufferBeforeMin)) : b.bufferBeforeMin,
    bufferAfterMin: input.bufferAfterMin != null ? Math.max(0, num(input.bufferAfterMin)) : b.bufferAfterMin,
    price: input.price != null ? Math.max(0, num(input.price)) : b.price,
    color: input.color != null ? str(input.color) : b.color,
    mode: input.mode != null ? asMode(input.mode) : b.mode,
    baselineCptCodes: input.baselineCptCodes != null ? parseCodes(input.baselineCptCodes) : b.baselineCptCodes,
    intakeFormKey: input.intakeFormKey !== undefined ? (input.intakeFormKey ? str(input.intakeFormKey) : null) : b.intakeFormKey,
    newClientIntakeOnly: input.newClientIntakeOnly != null ? !!input.newClientIntakeOnly : b.newClientIntakeOnly,
    active: input.active != null ? !!input.active : b.active,
    sortOrder: input.sortOrder != null ? num(input.sortOrder) : b.sortOrder,
    updatedAt: t,
  };
}

async function persist(row: AppointmentType, isNew: boolean) {
  if (usePostgres) {
    const sql = await pg();
    if (isNew) {
      await sql`INSERT INTO scheduling_appointment_types
        (id, name, category, duration_min, buffer_before_min, buffer_after_min, price, color, mode,
         baseline_cpt_codes, intake_form_key, new_client_intake_only, active, sort_order, created_at, updated_at)
        VALUES (${row.id}, ${row.name}, ${row.category}, ${row.durationMin}, ${row.bufferBeforeMin}, ${row.bufferAfterMin},
         ${row.price}, ${row.color}, ${row.mode}, ${JSON.stringify(row.baselineCptCodes)}::jsonb, ${row.intakeFormKey},
         ${row.newClientIntakeOnly}, ${row.active}, ${row.sortOrder}, ${row.createdAt}, ${row.updatedAt})`;
    } else {
      await sql`UPDATE scheduling_appointment_types SET
        name=${row.name}, category=${row.category}, duration_min=${row.durationMin}, buffer_before_min=${row.bufferBeforeMin},
        buffer_after_min=${row.bufferAfterMin}, price=${row.price}, color=${row.color}, mode=${row.mode},
        baseline_cpt_codes=${JSON.stringify(row.baselineCptCodes)}::jsonb, intake_form_key=${row.intakeFormKey},
        new_client_intake_only=${row.newClientIntakeOnly}, active=${row.active}, sort_order=${row.sortOrder}, updated_at=${row.updatedAt}
        WHERE id=${row.id}`;
    }
    // Guarded: capacity was added later, so set it separately (a pre-migration
    // table without the column still saves the type fine).
    try { await sql`UPDATE scheduling_appointment_types SET capacity=${row.capacity} WHERE id=${row.id}`; } catch { /* column not migrated */ }
    // Guarded: description + questions added later still.
    try { await sql`UPDATE scheduling_appointment_types SET description=${row.description}, questions=${JSON.stringify(row.questions)}::jsonb WHERE id=${row.id}`; } catch { /* columns not migrated */ }
  } else {
    const all = readJson<AppointmentType[]>(FILE, []);
    const i = all.findIndex((t) => t.id === row.id);
    if (i >= 0) all[i] = row; else all.push(row);
    writeJson(FILE, all);
  }
}

export async function createAppointmentType(input: TypeInput): Promise<AppointmentType> {
  const existing = await listAppointmentTypes();
  const row = normalize({ ...input, sortOrder: input.sortOrder ?? existing.reduce((m, t) => Math.max(m, t.sortOrder), -1) + 1 });
  await persist(row, true);
  return row;
}

export async function updateAppointmentType(id: string, input: TypeInput): Promise<AppointmentType | null> {
  const all = await listAppointmentTypes();
  const base = all.find((t) => t.id === id);
  if (!base) return null;
  const row = normalize(input, base);
  await persist(row, false);
  return row;
}

export async function deleteAppointmentType(id: string): Promise<void> {
  if (usePostgres) {
    const sql = await pg();
    await sql`DELETE FROM scheduling_appointment_types WHERE id=${id}`;
  } else {
    writeJson(FILE, readJson<AppointmentType[]>(FILE, []).filter((t) => t.id !== id));
  }
}

export async function reorderAppointmentTypes(orderedIds: string[]): Promise<void> {
  const all = await listAppointmentTypes();
  const pos = new Map(orderedIds.map((id, i) => [id, i] as const));
  for (const t of all) {
    const next = pos.get(t.id);
    if (next != null && next !== t.sortOrder) { await persist({ ...t, sortOrder: next, updatedAt: now() }, false); }
  }
}

// Load the practice's standard catalogue (lib/schedulingCatalogue.ts). Idempotent:
// an item is created only when no active type with the same name and mode already
// exists, so re-running never duplicates and never deletes anything.
export async function seedStandardCatalogue(): Promise<{ created: number; skipped: number; names: string[] }> {
  const { STANDARD_CATALOGUE } = await import("./schedulingCatalogue");
  const existing = await listAppointmentTypes();
  const seen = new Set(existing.map((t) => `${t.name.trim().toLowerCase()}|${t.mode}`));
  let sort = existing.reduce((m, t) => Math.max(m, t.sortOrder), -1);
  const created: string[] = [];
  for (const item of STANDARD_CATALOGUE) {
    const key = `${item.name.trim().toLowerCase()}|${item.mode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sort += 1;
    const row = normalize({
      name: item.name, category: item.category, description: item.description ?? "",
      durationMin: item.durationMin, mode: item.mode, capacity: item.capacity ?? 1,
      active: true, sortOrder: sort,
    });
    await persist(row, true);
    created.push(item.name);
  }
  return { created: created.length, skipped: STANDARD_CATALOGUE.length - created.length, names: created };
}

// =============================================================================
// Availability — per-clinician bookable hours + booking rules.
//   Postgres: scheduling_availability (one row per clinician)
//   Local:    data/scheduling-availability.local.json
// Times are "HH:MM" 24h in Cayman local; the booking page converts for clients.
// =============================================================================

export interface TimeBlock { start: string; end: string; }         // "09:00".."17:00"
export interface DayHours { day: number; blocks: TimeBlock[]; }     // day 0=Sun .. 6=Sat
export interface DateOverride { date: string; closed: boolean; blocks: TimeBlock[]; } // "YYYY-MM-DD"

export interface ClinicianAvailability {
  clinicianId: string;
  weekly: DayHours[];
  overrides: DateOverride[];
  minNoticeHours: number;   // no bookings sooner than this
  bookAheadDays: number;    // how far ahead clients can book
  maxPerDay: number;        // 0 = no limit
  slotIntervalMin: number;  // granularity of offered start times
  busyFeeds: string[];      // external iCal URLs whose events block bookings
  updatedAt: string;
}

const cleanFeeds = (v: unknown): string[] => {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  if (!Array.isArray(raw)) return [];
  return raw.map(str).map((s) => s.trim()).filter((s) => /^https?:\/\//i.test(s) || /^webcal:\/\//i.test(s)).map((s) => s.replace(/^webcal:/i, "https:")).slice(0, 10);
};

const AVAIL_FILE = "scheduling-availability.local.json";
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const cleanBlocks = (v: unknown): TimeBlock[] => {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((b: Record<string, unknown>) => ({ start: str(b.start), end: str(b.end) }))
    .filter((b) => HHMM.test(b.start) && HHMM.test(b.end) && b.start < b.end)
    .sort((a, b) => a.start.localeCompare(b.start));
};
const cleanWeekly = (v: unknown): DayHours[] => {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((d: Record<string, unknown>) => ({ day: num(d.day), blocks: cleanBlocks(d.blocks) }))
    .filter((d) => d.day >= 0 && d.day <= 6);
};
const cleanOverrides = (v: unknown): DateOverride[] => {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((o: Record<string, unknown>) => ({ date: str(o.date).slice(0, 10), closed: !!o.closed, blocks: cleanBlocks(o.blocks) }))
    .filter((o) => /^\d{4}-\d{2}-\d{2}$/.test(o.date))
    .sort((a, b) => a.date.localeCompare(b.date));
};

function defaultAvailability(clinicianId: string): ClinicianAvailability {
  return { clinicianId, weekly: [], overrides: [], minNoticeHours: 12, bookAheadDays: 60, maxPerDay: 0, slotIntervalMin: 30, busyFeeds: [], updatedAt: now() };
}

function rowToAvail(r: Record<string, unknown>): ClinicianAvailability {
  return {
    clinicianId: str(r.clinician_id),
    weekly: cleanWeekly(r.weekly), overrides: cleanOverrides(r.overrides),
    minNoticeHours: num(r.min_notice_hours), bookAheadDays: num(r.book_ahead_days),
    maxPerDay: num(r.max_per_day), slotIntervalMin: num(r.slot_interval_min) || 30,
    busyFeeds: cleanFeeds(r.busy_feeds),
    updatedAt: iso(r.updated_at),
  };
}

export async function getAvailability(clinicianId: string): Promise<ClinicianAvailability> {
  try {
    if (usePostgres) {
      const sql = await pg();
      const res = (await sql`SELECT * FROM scheduling_availability WHERE clinician_id = ${clinicianId}`) as Record<string, unknown>[];
      return res[0] ? rowToAvail(res[0]) : defaultAvailability(clinicianId);
    }
    const row = readJson<ClinicianAvailability[]>(AVAIL_FILE, []).find((a) => a.clinicianId === clinicianId);
    return row ? { ...defaultAvailability(clinicianId), ...row } : defaultAvailability(clinicianId);
  } catch {
    return defaultAvailability(clinicianId);
  }
}

export async function saveAvailability(clinicianId: string, input: Partial<ClinicianAvailability>): Promise<ClinicianAvailability> {
  const base = await getAvailability(clinicianId);
  const row: ClinicianAvailability = {
    clinicianId,
    weekly: input.weekly != null ? cleanWeekly(input.weekly) : base.weekly,
    overrides: input.overrides != null ? cleanOverrides(input.overrides) : base.overrides,
    minNoticeHours: input.minNoticeHours != null ? Math.max(0, num(input.minNoticeHours)) : base.minNoticeHours,
    bookAheadDays: input.bookAheadDays != null ? Math.max(1, num(input.bookAheadDays)) : base.bookAheadDays,
    maxPerDay: input.maxPerDay != null ? Math.max(0, num(input.maxPerDay)) : base.maxPerDay,
    slotIntervalMin: input.slotIntervalMin != null ? Math.max(5, num(input.slotIntervalMin)) : base.slotIntervalMin,
    busyFeeds: input.busyFeeds != null ? cleanFeeds(input.busyFeeds) : base.busyFeeds,
    updatedAt: now(),
  };
  if (usePostgres) {
    const sql = await pg();
    await sql`INSERT INTO scheduling_availability
      (clinician_id, weekly, overrides, min_notice_hours, book_ahead_days, max_per_day, slot_interval_min, updated_at)
      VALUES (${clinicianId}, ${JSON.stringify(row.weekly)}::jsonb, ${JSON.stringify(row.overrides)}::jsonb,
        ${row.minNoticeHours}, ${row.bookAheadDays}, ${row.maxPerDay}, ${row.slotIntervalMin}, ${row.updatedAt})
      ON CONFLICT (clinician_id) DO UPDATE SET
        weekly=EXCLUDED.weekly, overrides=EXCLUDED.overrides, min_notice_hours=EXCLUDED.min_notice_hours,
        book_ahead_days=EXCLUDED.book_ahead_days, max_per_day=EXCLUDED.max_per_day,
        slot_interval_min=EXCLUDED.slot_interval_min, updated_at=EXCLUDED.updated_at`;
    // Guarded: busy_feeds added later; a pre-migration table still saves fine.
    try { await sql`UPDATE scheduling_availability SET busy_feeds=${JSON.stringify(row.busyFeeds)}::jsonb WHERE clinician_id=${clinicianId}`; } catch { /* column not migrated */ }
  } else {
    const all = readJson<ClinicianAvailability[]>(AVAIL_FILE, []);
    const i = all.findIndex((a) => a.clinicianId === clinicianId);
    if (i >= 0) all[i] = row; else all.push(row);
    writeJson(AVAIL_FILE, all);
  }
  return row;
}

// =============================================================================
// Appointments — the calendar itself.
//   Postgres: scheduling_appointments
//   Local:    data/scheduling-appointments.local.json
// PROTOTYPE ISOLATION: the client is stored by name/email on the appointment;
// we do NOT write to billing_clients or billing_sessions yet. The "seen visit
// -> billing session" bridge stays stubbed (billingSessionId null) until Akeel
// says to connect it, so live intake/billing are never touched.
// =============================================================================

export type AppointmentStatus = "booked" | "confirmed" | "seen" | "cancelled" | "no_show";
export type AppointmentKind = "appointment" | "block";
export type InsurancePath = "self_pay" | "insurance" | null;
export type IntakeStatus = "not_required" | "pending" | "received";

export interface Attendee { name: string; email: string; phone: string; }

export interface Appointment {
  id: string;
  seriesId: string | null;       // links a recurring series; null for one-offs
  kind: AppointmentKind;         // "block" = staff personal time, no client
  capacity: number;              // seats; 1 = individual, >1 = group
  attendees: Attendee[];         // group roster (empty for individual)
  clientId: string | null;       // the linked billing client record (set at booking)
  clientName: string;
  clientEmail: string;
  clinicianId: string;
  typeId: string | null;
  title: string;                 // block label, or a note shown on the calendar
  startAt: string;               // ISO UTC
  endAt: string;                 // ISO UTC
  mode: AppointmentMode;
  locationOrLink: string;
  status: AppointmentStatus;
  insurancePath: InsurancePath;
  insurerId: string | null;
  policyNo: string;
  intakeStatus: IntakeStatus;
  billingSessionId: string | null;
  // Derived (not stored): the billing session's state, attached by
  // withBillingFlags() so the calendar can show logged/billed/collected badges.
  billed?: boolean;              // the linked billing session has been submitted
  collected?: boolean;           // cash has come in on the linked session
  // Derived (not stored): whether to flag the intake as missing, attached by
  // withIntakeFlags(). TRUE only for a NEW patient (no earlier visit here) whose
  // intake is still pending — established/pre-existing patients (physical intake
  // on file) are never flagged, even if a stray record says pending.
  intakeMissing?: boolean;
  // Derived (not stored): the client's email address has bounced / been marked
  // spam, so their confirmation/reminder didn't land. Attached by withBounceFlags().
  emailBounced?: boolean;
  videoEventId: string | null;   // provider cancellation key (Google Calendar event id)
  intakeReminderAt: string | null; // when the intake reminder email was sent (dedupe)
  coupleId: string | null;       // ties a couple's two intake submissions together (couples services)
  answers: QuestionAnswer[];     // client's answers to the type's custom questions
  notes: string;
  createdBy: string;
  source: "staff" | "client";
  createdAt: string;
  updatedAt: string;
}

const APPT_FILE = "scheduling-appointments.local.json";
const STATUSES: AppointmentStatus[] = ["booked", "confirmed", "seen", "cancelled", "no_show"];
const asStatus = (v: unknown): AppointmentStatus => (STATUSES.includes(v as AppointmentStatus) ? (v as AppointmentStatus) : "booked");
const asPath = (v: unknown): InsurancePath => (v === "self_pay" || v === "insurance" ? v : null);
const asIntake = (v: unknown): IntakeStatus => (v === "pending" || v === "received" ? v : "not_required");
function parseAttendees(v: unknown): Attendee[] {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  if (!Array.isArray(raw)) return [];
  return raw.map((a: Record<string, unknown>) => ({ name: str(a.name).trim(), email: str(a.email).trim(), phone: str(a.phone).trim() })).filter((a) => a.name || a.email);
}

function rowToAppt(r: Record<string, unknown>): Appointment {
  return {
    id: str(r.id), seriesId: r.series_id ? str(r.series_id) : null, kind: r.kind === "block" ? "block" : "appointment",
    capacity: Math.max(1, num(r.capacity) || 1), attendees: parseAttendees(r.attendees),
    clientId: r.client_id ? str(r.client_id) : null, clientName: str(r.client_name), clientEmail: str(r.client_email),
    clinicianId: str(r.clinician_id), typeId: r.type_id ? str(r.type_id) : null, title: str(r.title),
    startAt: iso(r.start_at), endAt: iso(r.end_at), mode: asMode(r.mode), locationOrLink: str(r.location_or_link),
    status: asStatus(r.status), insurancePath: asPath(r.insurance_path), insurerId: r.insurer_id ? str(r.insurer_id) : null,
    policyNo: str(r.policy_no), intakeStatus: asIntake(r.intake_status), billingSessionId: r.billing_session_id ? str(r.billing_session_id) : null,
    videoEventId: r.video_event_id ? str(r.video_event_id) : null,
    intakeReminderAt: r.intake_reminder_at ? iso(r.intake_reminder_at) : null,
    coupleId: r.couple_id ? str(r.couple_id) : null,
    answers: parseAnswers(r.answers),
    notes: str(r.notes), createdBy: str(r.created_by), source: r.source === "client" ? "client" : "staff",
    createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  };
}

export async function listAppointments(opts: { from?: string; to?: string; clinicianId?: string } = {}): Promise<Appointment[]> {
  let rows: Appointment[];
  try {
    if (usePostgres) {
      const sql = await pg();
      const res = (await sql`SELECT * FROM scheduling_appointments
        WHERE (${opts.from ?? null}::timestamptz IS NULL OR end_at >= ${opts.from ?? null})
          AND (${opts.to ?? null}::timestamptz IS NULL OR start_at < ${opts.to ?? null})
          AND (${opts.clinicianId ?? null}::text IS NULL OR clinician_id = ${opts.clinicianId ?? null})`) as Record<string, unknown>[];
      rows = res.map(rowToAppt);
    } else {
      rows = readJson<Appointment[]>(APPT_FILE, []).filter((a) =>
        (!opts.from || a.endAt >= opts.from) && (!opts.to || a.startAt < opts.to) &&
        (!opts.clinicianId || a.clinicianId === opts.clinicianId));
    }
  } catch {
    return [];
  }
  return rows.sort((a, b) => a.startAt.localeCompare(b.startAt));
}

export async function getAppointment(id: string): Promise<Appointment | null> {
  if (usePostgres) {
    const sql = await pg();
    const res = (await sql`SELECT * FROM scheduling_appointments WHERE id = ${id}`) as Record<string, unknown>[];
    return res[0] ? rowToAppt(res[0]) : null;
  }
  return readJson<Appointment[]>(APPT_FILE, []).find((a) => a.id === id) ?? null;
}

// Has this person been booked before? True when there's another non-cancelled
// appointment for the same person, created earlier than the one in hand. Matched
// by client-hub id, else email, else name (so a returning client who books with
// a different email than we have on file is still recognised). Used to decide
// "established client -> no automatic intake": intake belongs on the FIRST
// appointment only, not on every repeat booking.
export async function hasEarlierAppointment(
  person: { clientId?: string | null; email?: string; name?: string },
  before?: { id?: string; createdAt?: string },
): Promise<boolean> {
  const norm = (s?: string) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const email = norm(person.email), name = norm(person.name);
  if (!person.clientId && !email && !name) return false;
  let all: Appointment[];
  try { all = await listAppointments({}); } catch { return false; }
  const cutoff = before?.createdAt || "";
  return all.some((a) => {
    if (a.kind !== "appointment" || a.status === "cancelled") return false;
    if (before?.id && a.id === before.id) return false;
    const match = (person.clientId && a.clientId === person.clientId) || (email && norm(a.clientEmail) === email) || (name && norm(a.clientName) === name);
    if (!match) return false;
    // When we know the appointment in hand, only count genuinely earlier ones, so
    // a later session booked in the same batch doesn't mark the booker returning
    // off their own booking.
    return cutoff ? (a.createdAt || "") < cutoff : true;
  });
}

// The email this person used on a PAST booking, matched by name. For auto-filling
// a staff booking where the clinician left the email blank, when the person isn't
// in the client hub but has booked online before. Returns the most recent email
// on file for that name; null if none. Read-only, never creates anything.
export async function emailForName(name: string): Promise<string | null> {
  const norm = (s?: string) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const key = norm(name);
  if (!key) return null;
  let all: Appointment[];
  try { all = await listAppointments({}); } catch { return null; }
  const matches = all
    .filter((a) => a.kind === "appointment" && norm(a.clientName) === key && (a.clientEmail || "").trim())
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  return matches[0]?.clientEmail.trim() || null;
}

// Find the booking a couples intake belongs to (both carry the same couple_id).
// Used to learn who booked, so the partner's screening can skip them.
export async function getAppointmentByCoupleId(coupleId: string): Promise<Appointment | null> {
  if (!coupleId) return null;
  if (usePostgres) {
    const sql = await pg();
    const res = (await sql`SELECT * FROM scheduling_appointments WHERE couple_id = ${coupleId} ORDER BY created_at ASC LIMIT 1`) as Record<string, unknown>[];
    return res[0] ? rowToAppt(res[0]) : null;
  }
  return readJson<Appointment[]>(APPT_FILE, []).find((a) => a.coupleId === coupleId) ?? null;
}

/** Repoint every appointment from one client record to another (client-merge
 *  tool). Returns how many appointments moved. */
export async function reassignAppointmentsClient(fromClientId: string, toClientId: string): Promise<number> {
  if (!fromClientId || !toClientId || fromClientId === toClientId) return 0;
  if (usePostgres) {
    const sql = await pg();
    const rows = (await sql`UPDATE scheduling_appointments SET client_id = ${toClientId} WHERE client_id = ${fromClientId} RETURNING id`) as { id: string }[];
    return rows.length;
  }
  const all = readJson<Appointment[]>(APPT_FILE, []);
  let n = 0;
  for (const a of all) if (a.clientId === fromClientId) { a.clientId = toClientId; n++; }
  if (n) writeJson(APPT_FILE, all);
  return n;
}

// Derived context the redesign shows on an appointment: whether the client
// attended (from status), where this sits in a recurring series ("6 of 12"), and
// when the client was last seen. All derived — no new columns. Best-effort.
export interface AppointmentContext {
  attended: boolean | null;   // status "seen" -> true, "no_show" -> false, else null
  seriesIndex: number | null; // 1-based position within its series
  seriesTotal: number | null; // total live sessions in the series
  lastSeen: string | null;    // ISO start of the client's previous completed (seen) session
}

export function attendedFromStatus(status: AppointmentStatus): boolean | null {
  return status === "seen" ? true : status === "no_show" ? false : null;
}

export async function appointmentContext(appt: Appointment): Promise<AppointmentContext> {
  const ctx: AppointmentContext = { attended: attendedFromStatus(appt.status), seriesIndex: null, seriesTotal: null, lastSeen: null };
  if (appt.kind === "block") return ctx;
  try {
    const from = new Date(Date.now() - 730 * 86400e3).toISOString(); // 2 years back
    const to = new Date(Date.now() + 365 * 86400e3).toISOString();   // 1 year forward
    const all = await listAppointments({ from, to, clinicianId: appt.clinicianId });
    if (appt.seriesId) {
      const series = all
        .filter((a) => a.seriesId === appt.seriesId && a.kind === "appointment" && a.status !== "cancelled")
        .sort((a, b) => a.startAt.localeCompare(b.startAt));
      if (series.length > 1) {
        ctx.seriesTotal = series.length;
        const i = series.findIndex((a) => a.id === appt.id);
        ctx.seriesIndex = i >= 0 ? i + 1 : null;
      }
    }
    const nm = appt.clientName.trim().toLowerCase(), em = appt.clientEmail.trim().toLowerCase();
    const sameClient = (a: Appointment) => appt.clientId
      ? a.clientId === appt.clientId
      : (!!nm && a.clientName.trim().toLowerCase() === nm && !!em && a.clientEmail.trim().toLowerCase() === em);
    const prior = all
      .filter((a) => a.id !== appt.id && a.kind === "appointment" && a.status === "seen" && a.startAt < appt.startAt && sameClient(a))
      .sort((a, b) => b.startAt.localeCompare(a.startAt));
    ctx.lastSeen = prior[0]?.startAt ?? null;
  } catch { /* best-effort: derived context is optional */ }
  return ctx;
}

type ApptInput = Partial<Omit<Appointment, "id" | "createdAt" | "updatedAt">>;

function normalizeAppt(input: ApptInput, base?: Appointment): Appointment {
  const t = now();
  const b: Appointment = base ?? {
    id: randomId(), seriesId: null, kind: "appointment", capacity: 1, attendees: [], clientId: null, clientName: "", clientEmail: "", clinicianId: "",
    typeId: null, title: "", startAt: t, endAt: t, mode: "in_person", locationOrLink: "", status: "booked",
    insurancePath: null, insurerId: null, policyNo: "", intakeStatus: "not_required", billingSessionId: null,
    videoEventId: null, intakeReminderAt: null, coupleId: null, answers: [], notes: "", createdBy: "", source: "staff", createdAt: t, updatedAt: t,
  };
  return {
    ...b,
    seriesId: input.seriesId !== undefined ? (input.seriesId ? str(input.seriesId) : null) : b.seriesId,
    capacity: input.capacity !== undefined ? Math.max(1, num(input.capacity)) : b.capacity,
    attendees: input.attendees !== undefined ? parseAttendees(input.attendees) : b.attendees,
    kind: input.kind === "block" ? "block" : (input.kind === "appointment" ? "appointment" : b.kind),
    clientId: input.clientId !== undefined ? (input.clientId ? str(input.clientId) : null) : b.clientId,
    clientName: input.clientName !== undefined ? str(input.clientName).trim() : b.clientName,
    clientEmail: input.clientEmail !== undefined ? str(input.clientEmail).trim() : b.clientEmail,
    clinicianId: input.clinicianId !== undefined ? str(input.clinicianId) : b.clinicianId,
    typeId: input.typeId !== undefined ? (input.typeId ? str(input.typeId) : null) : b.typeId,
    title: input.title !== undefined ? str(input.title).trim() : b.title,
    startAt: input.startAt !== undefined ? iso(input.startAt) : b.startAt,
    endAt: input.endAt !== undefined ? iso(input.endAt) : b.endAt,
    mode: input.mode !== undefined ? asMode(input.mode) : b.mode,
    locationOrLink: input.locationOrLink !== undefined ? str(input.locationOrLink).trim() : b.locationOrLink,
    status: input.status !== undefined ? asStatus(input.status) : b.status,
    insurancePath: input.insurancePath !== undefined ? asPath(input.insurancePath) : b.insurancePath,
    insurerId: input.insurerId !== undefined ? (input.insurerId ? str(input.insurerId) : null) : b.insurerId,
    policyNo: input.policyNo !== undefined ? str(input.policyNo).trim() : b.policyNo,
    intakeStatus: input.intakeStatus !== undefined ? asIntake(input.intakeStatus) : b.intakeStatus,
    billingSessionId: input.billingSessionId !== undefined ? (input.billingSessionId ? str(input.billingSessionId) : null) : b.billingSessionId,
    videoEventId: input.videoEventId !== undefined ? (input.videoEventId ? str(input.videoEventId) : null) : b.videoEventId,
    intakeReminderAt: input.intakeReminderAt !== undefined ? (input.intakeReminderAt ? iso(input.intakeReminderAt) : null) : b.intakeReminderAt,
    coupleId: input.coupleId !== undefined ? (input.coupleId ? str(input.coupleId) : null) : b.coupleId,
    answers: input.answers !== undefined ? parseAnswers(input.answers) : b.answers,
    notes: input.notes !== undefined ? str(input.notes) : b.notes,
    createdBy: input.createdBy !== undefined ? str(input.createdBy) : b.createdBy,
    source: input.source === "client" ? "client" : b.source,
    updatedAt: t,
  };
}

async function persistAppt(row: Appointment, isNew: boolean) {
  if (usePostgres) {
    const sql = await pg();
    if (isNew) {
      await sql`INSERT INTO scheduling_appointments
        (id, kind, client_id, client_name, client_email, clinician_id, type_id, title, start_at, end_at, mode,
         location_or_link, status, insurance_path, insurer_id, policy_no, intake_status, billing_session_id, notes,
         created_by, source, created_at, updated_at)
        VALUES (${row.id}, ${row.kind}, ${row.clientId}, ${row.clientName}, ${row.clientEmail}, ${row.clinicianId},
         ${row.typeId}, ${row.title}, ${row.startAt}, ${row.endAt}, ${row.mode}, ${row.locationOrLink}, ${row.status},
         ${row.insurancePath}, ${row.insurerId}, ${row.policyNo}, ${row.intakeStatus}, ${row.billingSessionId}, ${row.notes},
         ${row.createdBy}, ${row.source}, ${row.createdAt}, ${row.updatedAt})`;
      // Guarded: set series_id separately so a pre-migration table (without the
      // column) still books fine; the link just won't persist until migrated.
      if (row.seriesId) { try { await sql`UPDATE scheduling_appointments SET series_id = ${row.seriesId} WHERE id = ${row.id}`; } catch { /* column not migrated */ } }
    } else {
      await sql`UPDATE scheduling_appointments SET
        kind=${row.kind}, client_id=${row.clientId}, client_name=${row.clientName}, client_email=${row.clientEmail},
        clinician_id=${row.clinicianId}, type_id=${row.typeId}, title=${row.title}, start_at=${row.startAt}, end_at=${row.endAt},
        mode=${row.mode}, location_or_link=${row.locationOrLink}, status=${row.status}, insurance_path=${row.insurancePath},
        insurer_id=${row.insurerId}, policy_no=${row.policyNo}, intake_status=${row.intakeStatus},
        billing_session_id=${row.billingSessionId}, notes=${row.notes}, updated_at=${row.updatedAt}
        WHERE id=${row.id}`;
    }
    // Guarded: capacity + attendees were added later.
    try { await sql`UPDATE scheduling_appointments SET capacity=${row.capacity}, attendees=${JSON.stringify(row.attendees)}::jsonb WHERE id=${row.id}`; } catch { /* columns not migrated */ }
    // Guarded: answers to custom booking questions, added later still.
    try { await sql`UPDATE scheduling_appointments SET answers=${JSON.stringify(row.answers)}::jsonb WHERE id=${row.id}`; } catch { /* column not migrated */ }
    // Guarded: video_event_id (Google cancellation key), added later still.
    try { await sql`UPDATE scheduling_appointments SET video_event_id=${row.videoEventId} WHERE id=${row.id}`; } catch { /* column not migrated */ }
    // Guarded: intake_reminder_at (dedupe for the reminder email), added later still.
    try { await sql`UPDATE scheduling_appointments SET intake_reminder_at=${row.intakeReminderAt} WHERE id=${row.id}`; } catch { /* column not migrated */ }
    // Guarded: couple_id (links a couple's two intake submissions), added later still.
    try { await sql`UPDATE scheduling_appointments SET couple_id=${row.coupleId} WHERE id=${row.id}`; } catch { /* column not migrated */ }
  } else {
    const all = readJson<Appointment[]>(APPT_FILE, []);
    const i = all.findIndex((a) => a.id === row.id);
    if (i >= 0) all[i] = row; else all.push(row);
    writeJson(APPT_FILE, all);
  }
}

export async function createAppointment(input: ApptInput): Promise<Appointment> {
  const row = normalizeAppt(input);
  await persistAppt(row, true);
  return row;
}

// Idempotent upsert keyed by a caller-supplied stable id (e.g. "acuity-<id>"),
// so re-running an external import updates rather than duplicates. Unlike
// createAppointment it does NOT generate a random id, send email, or create any
// video link — it only writes the appointment row.
export async function importAppointment(stableId: string, input: ApptInput): Promise<{ appt: Appointment; created: boolean }> {
  const existing = await getAppointment(stableId);
  const row = normalizeAppt(input, existing ?? undefined);
  row.id = stableId; // force the stable id (normalizeAppt would randomise a new one)
  await persistAppt(row, !existing);
  return { appt: row, created: !existing };
}

export async function updateAppointment(id: string, input: ApptInput): Promise<Appointment | null> {
  const base = await getAppointment(id);
  if (!base) return null;
  const row = normalizeAppt(input, base);
  await persistAppt(row, false);
  return row;
}

export async function deleteAppointment(id: string): Promise<void> {
  if (usePostgres) {
    const sql = await pg();
    await sql`DELETE FROM scheduling_appointments WHERE id=${id}`;
  } else {
    writeJson(APPT_FILE, readJson<Appointment[]>(APPT_FILE, []).filter((a) => a.id !== id));
  }
}

/** Un-link any appointment that pointed at a billing session that's being
 *  deleted, so the calendar stops showing it as "logged" and the clinician can
 *  log it again. The visit's status (e.g. "seen") is left as-is — only the
 *  billing link is cleared. Returns the ids that were cleared. */
export async function clearBillingSessionLink(sessionId: string): Promise<string[]> {
  if (!sessionId) return [];
  if (usePostgres) {
    const sql = await pg();
    const res = (await sql`UPDATE scheduling_appointments SET billing_session_id=NULL, updated_at=${now()}
      WHERE billing_session_id=${sessionId} RETURNING id`) as { id: string }[];
    return res.map((r) => r.id);
  }
  const all = readJson<Appointment[]>(APPT_FILE, []);
  const cleared: string[] = [];
  for (const a of all) {
    if (a.billingSessionId === sessionId) { a.billingSessionId = null; a.updatedAt = now(); cleared.push(a.id); }
  }
  if (cleared.length) writeJson(APPT_FILE, all);
  return cleared;
}

/** True if this clinician already has a non-cancelled appointment or block
 *  overlapping [startAt, endAt). Used to keep a recurring series from
 *  double-booking a slot a later week already occupies. */
export async function hasConflict(clinicianId: string, startAt: string, endAt: string, excludeId?: string): Promise<boolean> {
  const overlapping = await listAppointments({ from: startAt, to: endAt, clinicianId });
  return overlapping.some((a) => a.id !== excludeId && a.status !== "cancelled" && a.startAt < endAt && a.endAt > startAt);
}

/** Create a recurring series: up to `count` copies spaced `everyDays` apart,
 *  sharing a seriesId. The first occurrence is always created (staff chose it);
 *  any later occurrence whose slot is already taken is skipped so the series
 *  never double-books. Returns the appointments made plus the skipped dates. */
export async function createRecurring(input: ApptInput, everyDays: number, count: number): Promise<{ created: Appointment[]; skipped: string[] }> {
  const seriesId = randomId();
  const n = Math.max(1, Math.min(52, Math.floor(count)));
  const step = Math.max(1, Math.floor(everyDays)) * 86400e3;
  const baseStart = iso(input.startAt ?? now());
  const baseEnd = iso(input.endAt ?? baseStart);
  const created: Appointment[] = [];
  const skipped: string[] = [];
  const clinicianId = str(input.clinicianId);
  for (let i = 0; i < n; i++) {
    const startAt = new Date(Date.parse(baseStart) + i * step).toISOString();
    const endAt = new Date(Date.parse(baseEnd) + i * step).toISOString();
    // The first is kept as chosen; later weeks yield to whatever's already booked.
    if (i > 0 && clinicianId && await hasConflict(clinicianId, startAt, endAt)) { skipped.push(startAt); continue; }
    created.push(await createAppointment({ ...input, seriesId, startAt, endAt }));
  }
  return { created, skipped };
}

/** Block off whole days across a date range (e.g. a vacation). Creates one
 *  full-day block (Cayman 00:00–23:59) per day from `fromDate` to `toDate`
 *  inclusive, all sharing a seriesId so "remove this and all later" clears the
 *  whole stretch. Unlike createRecurring it does NOT skip days that already have
 *  appointments — the day is blocked regardless (it just stops NEW bookings).
 *  Capped at ~6 months to guard against a runaway range. */
export async function createDayBlocks(input: ApptInput, fromDate: string, toDate: string): Promise<{ created: Appointment[]; days: number; truncated: boolean }> {
  const seriesId = randomId();
  const MAX = 184; // ~6 months
  const from = fromDate.slice(0, 10), to = toDate.slice(0, 10);
  const created: Appointment[] = [];
  let d = from, n = 0;
  while (d <= to && n < MAX) {
    created.push(await createAppointment({
      ...input, kind: "block", seriesId,
      startAt: utcAtCayMidnightStr(d),         // d 00:00 Cayman
      endAt: utcFromCayMinutes(d, 24 * 60 - 1), // d 23:59 Cayman — blocks the whole day
    }));
    d = addDaysStr(d, 1); n++;
  }
  return { created, days: n, truncated: d <= to };
}

/** Delete this occurrence and every later one in the same series. Guarded so a
 *  pre-migration table (no series_id) just removes the single appointment. */
export async function deleteSeriesFrom(seriesId: string, fromStartAt: string): Promise<number> {
  if (usePostgres) {
    const sql = await pg();
    try {
      const res = (await sql`DELETE FROM scheduling_appointments WHERE series_id = ${seriesId} AND start_at >= ${fromStartAt} RETURNING id`) as unknown[];
      return res.length;
    } catch { return 0; }
  }
  const all = readJson<Appointment[]>(APPT_FILE, []);
  const keep = all.filter((a) => !(a.seriesId === seriesId && a.startAt >= fromStartAt));
  writeJson(APPT_FILE, keep);
  return all.length - keep.length;
}

// =============================================================================
// Booking engine — open slots for the client-facing page. Read-only over
// availability + appointments; Cayman is fixed UTC-5.
// =============================================================================

const CAY_OFFSET = 5;
const toMinutes = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const addDaysStr = (dateStr: string, n: number) => { const [y, m, d] = dateStr.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const utcAtCayMidnightStr = (dateStr: string) => { const [y, m, d] = dateStr.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, CAY_OFFSET, 0)).toISOString(); };
export const utcFromCayMinutes = (dateStr: string, minutes: number) => { const [y, m, d] = dateStr.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, CAY_OFFSET + Math.floor(minutes / 60), minutes % 60)).toISOString(); };
const cayMinutesOf = (iso: string) => { const d = new Date(Date.parse(iso) - CAY_OFFSET * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

function workingBlocksForAvail(av: ClinicianAvailability, dateStr: string): { s: number; e: number }[] {
  const ov = av.overrides.find((o) => o.date === dateStr);
  if (ov) return ov.closed ? [] : ov.blocks.map((b) => ({ s: toMinutes(b.start), e: toMinutes(b.end) }));
  const [y, m, d] = dateStr.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dh = av.weekly.find((x) => x.day === wd);
  return dh ? dh.blocks.map((b) => ({ s: toMinutes(b.start), e: toMinutes(b.end) })) : [];
}

/** Open start times (Cayman minutes) for one clinician on one date, honouring
 *  their hours, existing appointments, min-notice, and max-per-day. */
export async function availableSlots(clinicianId: string, dateStr: string, durationMin: number, nowMs = Date.now(), bufBefore = 0, bufAfter = 0): Promise<number[]> {
  if (isCaymanHoliday(dateStr)) return []; // Cayman public holiday: closed to booking
  const av = await getAvailability(clinicianId);
  const blocks = workingBlocksForAvail(av, dateStr);
  if (!blocks.length) return [];
  const [apptsAll, types] = await Promise.all([
    listAppointments({ clinicianId, from: utcAtCayMidnightStr(dateStr), to: utcAtCayMidnightStr(addDaysStr(dateStr, 1)) }),
    listAppointmentTypes(),
  ]);
  const appts = apptsAll.filter((a) => a.status !== "cancelled");
  if (av.maxPerDay > 0 && appts.filter((a) => a.kind === "appointment").length >= av.maxPerDay) return [];
  // Each existing appointment blocks its time PLUS its type's padding, so back-to-
  // back bookings keep the clinician's buffer. The new slot's own padding must
  // clear too.
  const busy = appts.map((a) => {
    const ty = types.find((t) => t.id === a.typeId);
    return { s: cayMinutesOf(a.startAt) - (ty?.bufferBeforeMin || 0), e: cayMinutesOf(a.endAt) + (ty?.bufferAfterMin || 0) };
  });
  // Block over the clinician's OTHER calendars (their connected Google + any
  // saved iCal feeds), so clients can't book when they're busy elsewhere.
  // Best-effort: returns [] when nothing is connected, and never throws.
  try {
    const dayStartMs = Date.parse(utcAtCayMidnightStr(dateStr));
    const ext = await externalBusyIntervals(clinicianId, av.busyFeeds, utcAtCayMidnightStr(dateStr), utcAtCayMidnightStr(addDaysStr(dateStr, 1)));
    for (const iv of ext) {
      const s = Math.max(0, (Date.parse(iv.start) - dayStartMs) / 60000);
      const e = Math.min(1440, (Date.parse(iv.end) - dayStartMs) / 60000);
      if (e > s) busy.push({ s, e });
    }
  } catch { /* an external-calendar hiccup must not break booking */ }
  const step = av.slotIntervalMin || 30;
  const cutoff = nowMs + av.minNoticeHours * 3600e3;
  const out: number[] = [];
  for (const blk of blocks) {
    for (let t = blk.s; t + durationMin <= blk.e; t += step) {
      const ws = t - bufBefore, we = t + durationMin + bufAfter;
      if (busy.some((b) => ws < b.e && we > b.s)) continue;
      if (Date.parse(utcFromCayMinutes(dateStr, t)) < cutoff) continue;
      out.push(t);
    }
  }
  return out;
}

/** For "any available": the open minutes across a set of clinicians, each with
 *  the first free clinician for that time. */
export async function availableSlotsAny(clinicianIds: string[], dateStr: string, durationMin: number, nowMs = Date.now(), bufBefore = 0, bufAfter = 0): Promise<{ minute: number; clinicianId: string }[]> {
  const per = await Promise.all(clinicianIds.map(async (id) => ({ id, mins: new Set(await availableSlots(id, dateStr, durationMin, nowMs, bufBefore, bufAfter)) })));
  const all = new Set<number>();
  per.forEach((p) => p.mins.forEach((m) => all.add(m)));
  return [...all].sort((a, b) => a - b).map((minute) => ({ minute, clinicianId: per.find((p) => p.mins.has(minute))!.id }));
}

// =============================================================================
// Group sessions (e.g. PEERS): staff schedule a session with N seats; clients
// book a seat from the public page (they join the roster rather than reserving
// the whole slot). Seats used = attendees.length; a session is joinable while it
// has seats left and hasn't started.
// =============================================================================

export interface GroupSlot { minute: number; clinicianId: string; apptId: string; seatsLeft: number; }

/** Future, non-full group sessions of one type for one clinician on a Cayman day. */
export async function groupSessionSlots(clinicianId: string, typeId: string, dateStr: string, nowMs = Date.now()): Promise<GroupSlot[]> {
  if (isCaymanHoliday(dateStr)) return []; // Cayman public holiday: closed to booking
  const appts = await listAppointments({ clinicianId, from: utcAtCayMidnightStr(dateStr), to: utcAtCayMidnightStr(addDaysStr(dateStr, 1)) });
  return appts
    .filter((a) => a.kind === "appointment" && a.status !== "cancelled" && a.typeId === typeId && a.capacity > 1)
    .map((a) => ({ minute: cayMinutesOf(a.startAt), clinicianId, apptId: a.id, seatsLeft: a.capacity - a.attendees.length, startAt: a.startAt }))
    .filter((g) => g.seatsLeft > 0 && Date.parse(g.startAt) > nowMs)
    .map(({ minute, clinicianId, apptId, seatsLeft }) => ({ minute, clinicianId, apptId, seatsLeft }))
    .sort((a, b) => a.minute - b.minute);
}

/** Group sessions across a set of clinicians (for the "any available" pool). */
export async function groupSessionSlotsAny(clinicianIds: string[], typeId: string, dateStr: string, nowMs = Date.now()): Promise<GroupSlot[]> {
  const per = await Promise.all(clinicianIds.map((id) => groupSessionSlots(id, typeId, dateStr, nowMs)));
  return per.flat().sort((a, b) => a.minute - b.minute);
}

/** The joinable group session of a type at an exact start time (or null). */
export async function findGroupSession(clinicianId: string, typeId: string, startAt: string): Promise<Appointment | null> {
  const appts = await listAppointments({ clinicianId, from: startAt, to: new Date(Date.parse(startAt) + 60000).toISOString() });
  return appts.find((a) => a.kind === "appointment" && a.status !== "cancelled" && a.typeId === typeId && a.capacity > 1 && a.startAt === startAt) ?? null;
}

/** Add one attendee to a group session if a seat is free. Read-modify-write;
 *  returns the reason it couldn't join, or ok with the updated appointment. */
export async function joinGroupSession(apptId: string, attendee: { name: string; email: string; phone?: string }): Promise<{ ok: true; appt: Appointment } | { ok: false; reason: "not_found" | "full" | "duplicate" }> {
  const a = await getAppointment(apptId);
  if (!a || a.kind !== "appointment" || a.capacity <= 1 || a.status === "cancelled") return { ok: false, reason: "not_found" };
  if (a.attendees.length >= a.capacity) return { ok: false, reason: "full" };
  const email = attendee.email.trim().toLowerCase();
  // Dedup on name + email, not email alone: a parent registering two children
  // (e.g. siblings) shares one contact email but each child is a distinct seat.
  // The same person booked twice (same name + email) is still refused.
  const nameKey = attendee.name.trim().toLowerCase().replace(/\s+/g, " ");
  if (email && a.attendees.some((x) => x.email.trim().toLowerCase() === email && x.name.trim().toLowerCase().replace(/\s+/g, " ") === nameKey)) return { ok: false, reason: "duplicate" };
  const next = [...a.attendees, { name: attendee.name.trim(), email: attendee.email.trim(), phone: (attendee.phone || "").trim() }];
  const appt = await updateAppointment(apptId, { attendees: next } as never);
  return appt ? { ok: true, appt } : { ok: false, reason: "not_found" };
}

// =============================================================================
// Scheduling insights — read-only stats over appointments for a Cayman month.
// =============================================================================

const cayMonthOf = (isoStr: string) => new Date(Date.parse(isoStr) - CAY_OFFSET * 3600e3).toISOString().slice(0, 7);
const cayWeekdayMon = (isoStr: string) => (new Date(Date.parse(isoStr) - CAY_OFFSET * 3600e3).getUTCDay() + 6) % 7; // 0=Mon

export interface SchedulingStats {
  total: number; upcoming: number; seen: number; noShow: number; cancelled: number;
  noShowRate: number; cancelRate: number;
  newClients: number; returningClients: number; totalClients: number;
  clientBookings: number; staffBookings: number;
  popularTypes: { typeId: string | null; name: string; color: string; count: number }[];
  byClinician: { clinicianId: string; count: number }[];
  bySource: { source: string; count: number }[];   // new clients' self-reported "how did you hear about us?"
  byChannel: { channel: string; count: number }[];  // auto-captured booking channel (utm / referrer / link tag)
  byWeekday: number[]; // Mon..Sun
  bookedMinutes: number; // clinician time held by non-cancelled appointments this month
  bookedValue: number;   // sum of fees for non-cancelled appointments this month (scheduled, not collected)
  seenValue: number;     // sum of fees for appointments marked seen this month
}

export async function schedulingStats(year: number, month: number, clinicianId?: string): Promise<SchedulingStats> {
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  let all: Appointment[]; let types: AppointmentType[];
  try { [all, types] = await Promise.all([listAppointments({}), listAppointmentTypes()]); }
  catch { all = []; types = []; }
  let appts = all.filter((a) => a.kind === "appointment");
  if (clinicianId) appts = appts.filter((a) => a.clinicianId === clinicianId); // scope to one clinician
  const inMonth = appts.filter((a) => cayMonthOf(a.startAt) === monthKey);

  const total = inMonth.length;
  const seen = inMonth.filter((a) => a.status === "seen").length;
  const noShow = inMonth.filter((a) => a.status === "no_show").length;
  const cancelled = inMonth.filter((a) => a.status === "cancelled").length;
  const upcoming = inMonth.filter((a) => a.status === "booked" || a.status === "confirmed").length;
  const nonCancelled = total - cancelled;
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

  // Client identity = lowercased email (fallback to name). "New" = their earliest
  // appointment across all time falls in this month.
  const idOf = (a: Appointment) => (a.clientEmail || a.clientName || "").trim().toLowerCase();
  const firstSeen = new Map<string, string>();
  for (const a of appts) {
    const k = idOf(a); if (!k) continue;
    const cur = firstSeen.get(k);
    if (!cur || a.startAt < cur) firstSeen.set(k, a.startAt);
  }
  const monthClients = new Set(inMonth.map(idOf).filter(Boolean));
  let newClients = 0;
  for (const k of monthClients) if (cayMonthOf(firstSeen.get(k) || "") === monthKey) newClients++;
  const totalClients = monthClients.size;

  const clientBookings = inMonth.filter((a) => a.source === "client").length;
  const staffBookings = total - clientBookings;

  const typeCount = new Map<string, number>();
  for (const a of inMonth) typeCount.set(a.typeId || "none", (typeCount.get(a.typeId || "none") || 0) + 1);
  const popularTypes = [...typeCount.entries()].map(([tid, count]) => {
    const t = types.find((x) => x.id === tid);
    return { typeId: tid === "none" ? null : tid, name: t?.name || "Other", color: t?.color || "#8a929a", count };
  }).sort((a, b) => b.count - a.count);

  const clinCount = new Map<string, number>();
  for (const a of inMonth) clinCount.set(a.clinicianId, (clinCount.get(a.clinicianId) || 0) + 1);
  const byClinician = [...clinCount.entries()].map(([clinicianId, count]) => ({ clinicianId, count })).sort((a, b) => b.count - a.count);

  // Marketing attribution, from the reserved _mkt_* booking answers: the new
  // client's self-reported "how did you hear about us?" and the auto-captured
  // channel (utm / referring site / link tag). Only non-cancelled bookings count.
  const mktVal = (a: Appointment, id: string) => (a.answers.find((x) => x.questionId === id)?.value || "").trim();
  const sourceCount = new Map<string, number>();
  const channelCount = new Map<string, number>();
  for (const a of inMonth) {
    if (a.status === "cancelled") continue;
    const src = mktVal(a, "_mkt_source"); if (src) sourceCount.set(src, (sourceCount.get(src) || 0) + 1);
    const ch = mktVal(a, "_mkt_ref"); if (ch) channelCount.set(ch, (channelCount.get(ch) || 0) + 1);
  }
  const bySource = [...sourceCount.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count);
  const byChannel = [...channelCount.entries()].map(([channel, count]) => ({ channel, count })).sort((a, b) => b.count - a.count);

  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const a of inMonth) byWeekday[cayWeekdayMon(a.startAt)]++;

  // Booked time and scheduled value. Time held = the appointment's own duration
  // (a group session counts once, not per attendee). Value = the type's fee; it
  // is scheduled value, NOT cash collected (billing tracks collection).
  const priceOf = (a: Appointment) => types.find((t) => t.id === a.typeId)?.price || 0;
  const durMin = (a: Appointment) => Math.max(0, Math.round((Date.parse(a.endAt) - Date.parse(a.startAt)) / 60000));
  const kept = inMonth.filter((a) => a.status !== "cancelled");
  const bookedMinutes = kept.reduce((s, a) => s + durMin(a), 0);
  const bookedValue = kept.reduce((s, a) => s + priceOf(a), 0);
  const seenValue = inMonth.filter((a) => a.status === "seen").reduce((s, a) => s + priceOf(a), 0);

  return {
    total, upcoming, seen, noShow, cancelled,
    noShowRate: pct(noShow, nonCancelled), cancelRate: pct(cancelled, total),
    newClients, returningClients: totalClients - newClients, totalClients,
    clientBookings, staffBookings, popularTypes, byClinician, bySource, byChannel, byWeekday,
    bookedMinutes, bookedValue, seenValue,
  };
}

/** Total working minutes for a set of clinicians across a Cayman calendar month
 *  (their weekly hours + date overrides), used as the denominator for
 *  utilization. */
export async function monthlyCapacityMinutes(clinicianIds: string[], year: number, month: number): Promise<number> {
  if (clinicianIds.length === 0) return 0;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const avs = await Promise.all(clinicianIds.map((id) => getAvailability(id)));
  let total = 0;
  for (const av of avs) {
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      for (const b of workingBlocksForAvail(av, dateStr)) total += Math.max(0, b.e - b.s);
    }
  }
  return total;
}

// =============================================================================
// Waitlist — when a client can't find a time (or a group is full), they join a
// list. When a matching slot frees (a cancellation), everyone matching is emailed
// a one-tap claim link automatically (see lib/waitlistOffers + schedulingEmails);
// staff can also work the list by hand. Status flows waiting -> offered -> booked.
//   Postgres: scheduling_waitlist   Local: data/scheduling-waitlist.local.json
// =============================================================================

export type WaitStatus = "waiting" | "offered" | "booked" | "removed";
export interface WaitlistEntry {
  id: string; typeId: string | null; clinicianId: string | null;
  name: string; email: string; phone: string; note: string;
  status: WaitStatus; createdAt: string;
}
const WAIT_FILE = "scheduling-waitlist.local.json";
const asWait = (v: unknown): WaitStatus => (["waiting", "offered", "booked", "removed"].includes(v as string) ? (v as WaitStatus) : "waiting");
function rowToWait(r: Record<string, unknown>): WaitlistEntry {
  return {
    id: str(r.id), typeId: r.type_id ? str(r.type_id) : null, clinicianId: r.clinician_id ? str(r.clinician_id) : null,
    name: str(r.name), email: str(r.email), phone: str(r.phone), note: str(r.note),
    status: asWait(r.status), createdAt: iso(r.created_at),
  };
}

export async function listWaitlist(includeDone = false): Promise<WaitlistEntry[]> {
  let rows: WaitlistEntry[];
  try {
    if (usePostgres) { const sql = await pg(); rows = ((await sql`SELECT * FROM scheduling_waitlist`) as Record<string, unknown>[]).map(rowToWait); }
    else rows = readJson<WaitlistEntry[]>(WAIT_FILE, []);
  } catch { return []; }
  return rows.filter((w) => includeDone || (w.status !== "removed" && w.status !== "booked"))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function addWaitlist(input: Partial<WaitlistEntry>): Promise<WaitlistEntry> {
  const row: WaitlistEntry = {
    id: randomId(), typeId: input.typeId ? str(input.typeId) : null, clinicianId: input.clinicianId ? str(input.clinicianId) : null,
    name: str(input.name).trim(), email: str(input.email).trim(), phone: str(input.phone).trim(), note: str(input.note).trim(),
    status: "waiting", createdAt: now(),
  };
  if (usePostgres) {
    const sql = await pg();
    await sql`INSERT INTO scheduling_waitlist (id, type_id, clinician_id, name, email, phone, note, status, created_at)
      VALUES (${row.id}, ${row.typeId}, ${row.clinicianId}, ${row.name}, ${row.email}, ${row.phone}, ${row.note}, ${row.status}, ${row.createdAt})`;
  } else { const all = readJson<WaitlistEntry[]>(WAIT_FILE, []); all.push(row); writeJson(WAIT_FILE, all); }
  return row;
}

export async function getWaitlistEntry(id: string): Promise<WaitlistEntry | null> {
  if (!id) return null;
  try {
    if (usePostgres) { const sql = await pg(); const r = (await sql`SELECT * FROM scheduling_waitlist WHERE id=${id}`) as Record<string, unknown>[]; return r[0] ? rowToWait(r[0]) : null; }
    return readJson<WaitlistEntry[]>(WAIT_FILE, []).find((w) => w.id === id) ?? null;
  } catch { return null; }
}

export async function setWaitlistStatus(id: string, status: WaitStatus): Promise<void> {
  if (usePostgres) { const sql = await pg(); await sql`UPDATE scheduling_waitlist SET status=${status} WHERE id=${id}`; }
  else { const all = readJson<WaitlistEntry[]>(WAIT_FILE, []); const i = all.findIndex((w) => w.id === id); if (i >= 0) { all[i].status = status; writeJson(WAIT_FILE, all); } }
}

// =============================================================================
// Scheduling settings — booking-page branding + notification config. A single
// JSON row. Notifications are BUILT but OFF until the admin turns them on and
// gives the go (nothing sends in the prototype).
//   Postgres: scheduling_settings   Local: data/scheduling-settings.local.json
// =============================================================================

export interface NotifyTemplate { subject: string; body: string; }
export interface SchedulingSettings {
  booking: { welcome: string; accent: string; policy: string; cancelWindowHours: number };
  bridge: { seenToBilling: boolean }; // off by default; marking "seen" makes a billing session
  notifications: {
    enabled: boolean;                 // master switch; false = nothing sends
    confirmation: boolean; reminder: boolean; reschedule: boolean; cancellation: boolean;
    reminderOffsetsHours: number[];   // e.g. [24, 1]
    templates: { confirmation: NotifyTemplate; reminder: NotifyTemplate };
  };
}

const SET_FILE = "scheduling-settings.local.json";
export const DEFAULT_SETTINGS: SchedulingSettings = {
  booking: { welcome: "", accent: "#256e72", policy: "", cancelWindowHours: 24 },
  bridge: { seenToBilling: false },
  notifications: {
    enabled: false,
    confirmation: true, reminder: true, reschedule: true, cancellation: true,
    reminderOffsetsHours: [24, 1],
    templates: {
      confirmation: { subject: "Your appointment is booked", body: "Hi {client},\n\nYou're booked for {service} with {clinician} on {when}.\n\nSee you then,\n{practice}" },
      reminder: { subject: "Reminder: your appointment {when}", body: "Hi {client},\n\nThis is a friendly reminder of your {service} with {clinician} on {when}.\n\n{practice}" },
    },
  },
};

function mergeSettings(saved: Partial<SchedulingSettings> | null): SchedulingSettings {
  const d = DEFAULT_SETTINGS;
  if (!saved) return d;
  return {
    booking: { ...d.booking, ...(saved.booking || {}) },
    bridge: { ...d.bridge, ...(saved.bridge || {}) },
    notifications: {
      ...d.notifications, ...(saved.notifications || {}),
      templates: { ...d.notifications.templates, ...((saved.notifications || {}).templates || {}) },
      reminderOffsetsHours: Array.isArray(saved.notifications?.reminderOffsetsHours) ? saved.notifications!.reminderOffsetsHours.map((n) => Math.max(0, num(n))) : d.notifications.reminderOffsetsHours,
    },
  };
}

export async function getSchedulingSettings(): Promise<SchedulingSettings> {
  try {
    if (usePostgres) {
      const sql = await pg();
      const rows = (await sql`SELECT data FROM scheduling_settings WHERE id='default'`) as Record<string, unknown>[];
      const data = rows[0]?.data;
      return mergeSettings((typeof data === "string" ? JSON.parse(data) : data) as Partial<SchedulingSettings> | null);
    }
    return mergeSettings(readJson<Partial<SchedulingSettings> | null>(SET_FILE, null));
  } catch { return DEFAULT_SETTINGS; }
}

export async function saveSchedulingSettings(patch: Partial<SchedulingSettings>): Promise<SchedulingSettings> {
  const next = mergeSettings({ ...(await getSchedulingSettings()), ...patch });
  if (usePostgres) {
    const sql = await pg();
    await sql`INSERT INTO scheduling_settings (id, data) VALUES ('default', ${JSON.stringify(next)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`;
  } else { writeJson(SET_FILE, next); }
  return next;
}
