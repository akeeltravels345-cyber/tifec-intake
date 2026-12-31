// =============================================================================
// PEERS Programs — a saved student roster per PEERS group, so Sofia enrolls a
// student ONCE and they appear on every weekly session of that group.
//
// A "program" is a PEERS group appointment type (capacity > 1, isPeersService).
// Enrollment is keyed by that type id. Enrolling applies the roster to every
// upcoming session of the type, and newly created sessions are seeded from it
// (see seedSessionFromEnrollment, called on the appointment-create path), so a
// stable weekly group never has to be re-typed.
//
// ADDITIVE: attendees still live on each appointment ({name,email,phone}); this
// just keeps a master list and pushes it onto the sessions. Writing a roster
// NEVER emails anyone (updateAppointment is silent). Degrades to empty if the
// table/file isn't there yet.
//   • Production: Neon Postgres, scheduling_peers_enrollments (self-migrating).
//   • Local dev:  data/peers-enrollments.local.json (gitignored).
// =============================================================================

import fs from "fs";
import path from "path";
import { listAppointments, updateAppointment, type Appointment } from "./scheduling";

export interface EnrolledStudent {
  name: string;
  email: string;
  phone: string;
  clientId: string | null; // hub record when added from the directory
  enrolledAt: string;
}

const usePostgres = !!process.env.DATABASE_URL;
async function pg() {
  const { neon } = await import("@neondatabase/serverless");
  return neon(process.env.DATABASE_URL as string);
}
type Sql = Awaited<ReturnType<typeof pg>>;

const FILE = "peers-enrollments.local.json";
const dir = (f: string) => path.join(process.cwd(), "data", f);
function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(dir(file), "utf8")) as T; } catch { return fallback; }
}
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(dir(file)), { recursive: true });
  fs.writeFileSync(dir(file), JSON.stringify(data, null, 2));
}

async function ensureTable(sql: Sql) {
  await sql`CREATE TABLE IF NOT EXISTS scheduling_peers_enrollments (
    type_id    text PRIMARY KEY,
    students   jsonb DEFAULT '[]'::jsonb,
    updated_at text
  )`;
}

const clean = (v: unknown) => (v == null ? "" : String(v)).trim();
const normStudent = (s: Partial<EnrolledStudent>): EnrolledStudent => ({
  name: clean(s.name),
  email: clean(s.email),
  phone: clean(s.phone),
  clientId: s.clientId ? clean(s.clientId) : null,
  enrolledAt: clean(s.enrolledAt) || new Date().toISOString(),
});
// De-dup key: a parent registering two children shares one email, so a seat is
// identified by name + email together (mirrors joinGroupSession's dedup).
const keyOf = (s: { name: string; email: string }) =>
  `${s.name.trim().toLowerCase().replace(/\s+/g, " ")}|${(s.email || "").trim().toLowerCase()}`;
export const studentKey = keyOf;

function parseStudents(v: unknown): EnrolledStudent[] {
  const raw = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  if (!Array.isArray(raw)) return [];
  return raw.map((s) => normStudent(s as Partial<EnrolledStudent>)).filter((s) => s.name);
}

export async function listEnrollment(typeId: string): Promise<EnrolledStudent[]> {
  try {
    if (usePostgres) {
      const sql = await pg(); await ensureTable(sql);
      const rows = (await sql`SELECT students FROM scheduling_peers_enrollments WHERE type_id=${typeId}`) as Record<string, unknown>[];
      return parseStudents(rows[0]?.students);
    }
    return parseStudents(readJson<Record<string, unknown[]>>(FILE, {})[typeId]);
  } catch { return []; }
}

export async function listAllEnrollments(): Promise<Record<string, EnrolledStudent[]>> {
  try {
    if (usePostgres) {
      const sql = await pg(); await ensureTable(sql);
      const rows = (await sql`SELECT type_id, students FROM scheduling_peers_enrollments`) as Record<string, unknown>[];
      const out: Record<string, EnrolledStudent[]> = {};
      for (const r of rows) out[String(r.type_id)] = parseStudents(r.students);
      return out;
    }
    const raw = readJson<Record<string, unknown[]>>(FILE, {});
    const out: Record<string, EnrolledStudent[]> = {};
    for (const k of Object.keys(raw)) out[k] = parseStudents(raw[k]);
    return out;
  } catch { return {}; }
}

async function writeEnrollment(typeId: string, students: EnrolledStudent[]): Promise<void> {
  if (usePostgres) {
    const sql = await pg(); await ensureTable(sql);
    await sql`INSERT INTO scheduling_peers_enrollments (type_id, students, updated_at)
      VALUES (${typeId}, ${JSON.stringify(students)}::jsonb, ${new Date().toISOString()})
      ON CONFLICT (type_id) DO UPDATE SET students = EXCLUDED.students, updated_at = EXCLUDED.updated_at`;
  } else {
    const raw = readJson<Record<string, unknown[]>>(FILE, {});
    raw[typeId] = students as unknown[];
    writeJson(FILE, raw);
  }
}

/** Add a student to a program's saved roster (de-duped on name+email). */
export async function enrollStudent(typeId: string, student: Partial<EnrolledStudent>): Promise<EnrolledStudent[]> {
  const s = normStudent(student);
  if (!s.name) return listEnrollment(typeId);
  const cur = await listEnrollment(typeId);
  if (cur.some((x) => keyOf(x) === keyOf(s))) return cur;
  const next = [...cur, s];
  await writeEnrollment(typeId, next);
  return next;
}

/** Remove a student from a program's saved roster by name+email key. */
export async function unenrollStudent(typeId: string, key: string): Promise<EnrolledStudent[]> {
  const cur = await listEnrollment(typeId);
  const next = cur.filter((x) => keyOf(x) !== key);
  if (next.length !== cur.length) await writeEnrollment(typeId, next);
  return next;
}

// --- applying the saved roster to the calendar sessions ----------------------

function upcomingGroupSessions(appts: Appointment[], typeId: string, nowMs: number): Appointment[] {
  return appts.filter((a) =>
    a.typeId === typeId && a.kind === "appointment" && a.status !== "cancelled" &&
    a.capacity > 1 && Date.parse(a.startAt) >= nowMs);
}

/** Merge the program's enrolled students into every UPCOMING (not cancelled)
 *  session of this type, de-duped on name+email and capped at each session's
 *  seats. Returns how many sessions were touched. Silent (no emails). */
export async function applyEnrollmentToUpcoming(typeId: string, nowMs = Date.now()): Promise<{ sessions: number; added: number }> {
  const students = await listEnrollment(typeId);
  if (students.length === 0) return { sessions: 0, added: 0 };
  const appts = await listAppointments({ from: new Date(nowMs).toISOString() });
  const groups = upcomingGroupSessions(appts, typeId, nowMs);
  let sessions = 0, added = 0;
  for (const a of groups) {
    const have = new Set((a.attendees || []).map(keyOf));
    const next = [...(a.attendees || [])];
    let changed = false;
    for (const s of students) {
      if (next.length >= a.capacity) break;
      if (have.has(keyOf(s))) continue;
      next.push({ name: s.name, email: s.email, phone: s.phone });
      have.add(keyOf(s)); changed = true; added++;
    }
    if (changed) { await updateAppointment(a.id, { attendees: next } as never); sessions++; }
  }
  return { sessions, added };
}

/** Remove a student (by name+email key) from every upcoming session of a type. */
export async function removeStudentFromUpcoming(typeId: string, key: string, nowMs = Date.now()): Promise<number> {
  const appts = await listAppointments({ from: new Date(nowMs).toISOString() });
  const groups = upcomingGroupSessions(appts, typeId, nowMs);
  let touched = 0;
  for (const a of groups) {
    const next = (a.attendees || []).filter((x) => keyOf(x) !== key);
    if (next.length !== (a.attendees || []).length) { await updateAppointment(a.id, { attendees: next } as never); touched++; }
  }
  return touched;
}

/** Seed a newly created group session's roster from its program enrollment, so
 *  every future weekly session inherits the enrolled students. No-op for a type
 *  with no enrollment or a past session. Returns the updated appointment. */
export async function seedSessionFromEnrollment(appt: Appointment, nowMs = Date.now()): Promise<Appointment> {
  if (!appt || appt.kind !== "appointment" || appt.capacity <= 1 || !appt.typeId) return appt;
  if (Date.parse(appt.startAt) < nowMs) return appt; // don't backfill past sessions
  const students = await listEnrollment(appt.typeId);
  if (students.length === 0) return appt;
  const have = new Set((appt.attendees || []).map(keyOf));
  const next = [...(appt.attendees || [])];
  let changed = false;
  for (const s of students) {
    if (next.length >= appt.capacity) break;
    if (have.has(keyOf(s))) continue;
    next.push({ name: s.name, email: s.email, phone: s.phone });
    have.add(keyOf(s)); changed = true;
  }
  if (!changed) return appt;
  const updated = await updateAppointment(appt.id, { attendees: next } as never);
  return updated || appt;
}
