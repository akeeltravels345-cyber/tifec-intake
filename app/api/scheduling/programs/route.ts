import { NextResponse } from "next/server";
import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin, type Clinician } from "@/lib/clinicians";
import { runsPeers, isPeersProgram } from "@/lib/peers";
import {
  listAppointmentTypes, listAppointments, getAppointment,
  createAppointment, updateAppointment, utcFromCayMinutes,
} from "@/lib/scheduling";
import {
  listEnrollment, listAllEnrollments, enrollStudent, unenrollStudent,
  applyEnrollmentToUpcoming, removeStudentFromUpcoming, seedSessionFromEnrollment,
  type EnrolledStudent,
} from "@/lib/peersPrograms";

export const dynamic = "force-dynamic";

// Sofia runs PEERS, so she manages enrollment; the managers who oversee the whole
// practice (owner / admin / Donnet / Nick) can too.
const canManagePeers = (c: Clinician) =>
  isSystemAdmin(c) || c.contact === "owner" || c.id === "donnet-oconnor" || c.id === "nick-oconnor" || runsPeers(c);

const clean = (v: unknown, max = 200) => (v == null ? "" : String(v)).trim().slice(0, max);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const cayMinutesOfTime = (time: string): number | null => {
  const m = TIME_RE.exec(time.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

async function upcomingFor(typeId: string) {
  const appts = await listAppointments({ from: new Date().toISOString() });
  return appts
    .filter((a) => a.typeId === typeId && a.kind === "appointment" && a.status !== "cancelled" && a.capacity > 1)
    .map((a) => ({ id: a.id, startAt: a.startAt, attendees: (a.attendees || []).length, capacity: a.capacity }));
}

export async function GET(req: Request) {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!canManagePeers(user.clinician)) return NextResponse.json({ error: "Not permitted." }, { status: 403 });

  const typeId = new URL(req.url).searchParams.get("typeId") || "";
  const types = await listAppointmentTypes();

  if (typeId) {
    const t = types.find((x) => x.id === typeId);
    if (!t || !isPeersProgram(t)) return NextResponse.json({ error: "Not a PEERS program." }, { status: 404 });
    const [students, upcoming] = await Promise.all([listEnrollment(typeId), upcomingFor(typeId)]);
    return NextResponse.json({ program: { id: t.id, name: t.name, capacity: t.capacity }, students, upcoming });
  }

  const programs = types.filter(isPeersProgram);
  const all = await listAllEnrollments();
  return NextResponse.json({
    programs: programs.map((t) => ({ id: t.id, name: t.name, capacity: t.capacity, enrolled: (all[t.id] || []).length })),
  });
}

export async function POST(req: Request) {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!canManagePeers(user.clinician)) return NextResponse.json({ error: "Not permitted." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const typeId = clean(body.typeId, 64);
  if (!typeId) return NextResponse.json({ error: "Which program?" }, { status: 400 });

  const types = await listAppointmentTypes();
  const t = types.find((x) => x.id === typeId);
  if (!t || !isPeersProgram(t)) return NextResponse.json({ error: "Not a PEERS program." }, { status: 404 });

  if (action === "enroll") {
    const name = clean(body.name, 120);
    if (!name) return NextResponse.json({ error: "Who are you adding?" }, { status: 400 });
    const student: Partial<EnrolledStudent> = {
      name, email: clean(body.email, 160), phone: clean(body.phone, 40),
      clientId: body.clientId ? clean(body.clientId, 64) : null,
    };
    const students = await enrollStudent(typeId, student);
    // Add them straight onto every upcoming session of this group.
    const applied = await applyEnrollmentToUpcoming(typeId);
    const upcoming = await upcomingFor(typeId);
    return NextResponse.json({ ok: true, students, applied, upcoming });
  }

  if (action === "unenroll") {
    const key = clean(body.key, 300);
    if (!key) return NextResponse.json({ error: "Who are you removing?" }, { status: 400 });
    const students = await unenrollStudent(typeId, key);
    const removedFrom = await removeStudentFromUpcoming(typeId, key);
    const upcoming = await upcomingFor(typeId);
    return NextResponse.json({ ok: true, students, removedFrom, upcoming });
  }

  // --- managing the group's weekly sessions straight from this page ---------
  // All silent: moving or cancelling a session here does NOT email attendees
  // (per the practice's "no client email without direction" rule).

  if (action === "reschedule") {
    const sessionId = clean(body.sessionId, 64);
    const date = clean(body.date, 10);
    const time = clean(body.time, 5);
    const mins = cayMinutesOfTime(time);
    if (!sessionId || !DATE_RE.test(date) || mins == null) return NextResponse.json({ error: "Pick a valid date and time." }, { status: 400 });
    const appt = await getAppointment(sessionId);
    if (!appt || appt.typeId !== typeId || appt.capacity <= 1) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    // Keep the session the same length when we move its start.
    const lenMs = Math.max(0, Date.parse(appt.endAt) - Date.parse(appt.startAt)) || (t.durationMin || 60) * 60000;
    const startAt = utcFromCayMinutes(date, mins);
    const endAt = new Date(Date.parse(startAt) + lenMs).toISOString();
    await updateAppointment(sessionId, { startAt, endAt } as never);
    return NextResponse.json({ ok: true, upcoming: await upcomingFor(typeId) });
  }

  if (action === "cancelSession") {
    const sessionId = clean(body.sessionId, 64);
    const appt = await getAppointment(sessionId);
    if (!appt || appt.typeId !== typeId || appt.capacity <= 1) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    await updateAppointment(sessionId, { status: "cancelled" } as never);
    return NextResponse.json({ ok: true, upcoming: await upcomingFor(typeId) });
  }

  if (action === "addSession") {
    const date = clean(body.date, 10);
    const time = clean(body.time, 5);
    const mins = cayMinutesOfTime(time);
    if (!DATE_RE.test(date) || mins == null) return NextResponse.json({ error: "Pick a valid date and time." }, { status: 400 });
    // A program is a service, not a clinician. Infer whose session this is: the
    // clinician of an existing session of this group, else the current user if
    // they run PEERS.
    const all = await listAppointments({});
    const existing = all
      .filter((a) => a.typeId === typeId && a.kind === "appointment" && a.capacity > 1)
      .sort((a, b) => b.startAt.localeCompare(a.startAt))[0];
    const clinicianId = existing?.clinicianId || (runsPeers(user.clinician) ? user.clinician.id : "");
    if (!clinicianId) return NextResponse.json({ error: "Create the first session on the calendar so we know who runs it." }, { status: 400 });
    const startAt = utcFromCayMinutes(date, mins);
    const endAt = new Date(Date.parse(startAt) + (t.durationMin || 90) * 60000).toISOString();
    const created = await createAppointment({
      kind: "appointment", clinicianId, typeId, clientName: t.name,
      capacity: t.capacity, mode: t.mode === "either" ? "in_person" : t.mode,
      startAt, endAt, status: "booked", source: "staff",
    } as never);
    // New session inherits the enrolled roster.
    await seedSessionFromEnrollment(created);
    return NextResponse.json({ ok: true, upcoming: await upcomingFor(typeId) });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
