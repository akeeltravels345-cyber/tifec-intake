import { NextResponse } from "next/server";
import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin, type Clinician } from "@/lib/clinicians";
import { runsPeers, isPeersProgram } from "@/lib/peers";
import { listAppointmentTypes, listAppointments } from "@/lib/scheduling";
import {
  listEnrollment, listAllEnrollments, enrollStudent, unenrollStudent,
  applyEnrollmentToUpcoming, removeStudentFromUpcoming, type EnrolledStudent,
} from "@/lib/peersPrograms";

export const dynamic = "force-dynamic";

// Sofia runs PEERS, so she manages enrollment; the managers who oversee the whole
// practice (owner / admin / Donnet / Nick) can too.
const canManagePeers = (c: Clinician) =>
  isSystemAdmin(c) || c.contact === "owner" || c.id === "donnet-oconnor" || c.id === "nick-oconnor" || runsPeers(c);

const clean = (v: unknown, max = 200) => (v == null ? "" : String(v)).trim().slice(0, max);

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

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
