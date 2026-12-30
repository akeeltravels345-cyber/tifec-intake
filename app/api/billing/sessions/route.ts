import { NextResponse } from "next/server";
import { getCurrentClinician } from "@/lib/auth";
import { insertSession, listExternalClinicians, isExternalId } from "@/lib/billing";
import { billingRoleOf, isBiller } from "@/lib/billingRole";
import { resolveClient, getClient, setClientDiagnoses, type ClientProfile } from "@/lib/clients";
import { getAppointment, updateAppointment } from "@/lib/scheduling";
import { logChange } from "@/lib/db";

export async function POST(req: Request) {
  const me = await getCurrentClinician();
  if (!me) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const clientFirst = String(body.clientFirst ?? "").trim();
  const clientLast = String(body.clientLast ?? "").trim();
  const dateOfService = String(body.dateOfService ?? "").trim();
  const totalCost = Number(body.totalCost);

  if (!clientFirst || !clientLast) return NextResponse.json({ error: "Client name is required." }, { status: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfService)) return NextResponse.json({ error: "A valid date of service is required." }, { status: 400 });
  if (isNaN(totalCost) || totalCost < 0) return NextResponse.json({ error: "Total service cost must be a number." }, { status: 400 });

  const cptCodes = Array.isArray(body.cptCodes) ? body.cptCodes.map((c) => String(c)).filter(Boolean) : [];

  // A session is logged against yourself, unless the biller is logging one for
  // an OUTSIDE clinician he bills for. Deliberately narrow: the target must be
  // an active external id, so this can never attribute work to a real
  // clinician on the roster.
  let clinicianId = me.id;
  const forId = body.clinicianId ? String(body.clinicianId) : "";
  if (forId && forId !== me.id) {
    if (!isBiller(billingRoleOf(me)) || !isExternalId(forId)) {
      return NextResponse.json({ error: "You can only log your own sessions." }, { status: 403 });
    }
    const ext = (await listExternalClinicians()).find((c) => c.id === forId && c.active);
    if (!ext) return NextResponse.json({ error: "Unknown outside clinician." }, { status: 400 });
    clinicianId = ext.id;
  }

  // Logging from a scheduled appointment? Guard against a duplicate: if that
  // appointment is already linked to a session, don't create a second one. This
  // is the server-side backstop for a stale calendar or a double submit — the
  // clinician who "forgets they already logged it" gets the existing session,
  // never a duplicate.
  const appointmentId = body.appointmentId ? String(body.appointmentId) : "";
  const linkAppt = appointmentId ? await getAppointment(appointmentId) : null;
  if (linkAppt && linkAppt.kind === "appointment" && linkAppt.billingSessionId) {
    return NextResponse.json({ ok: true, id: linkAppt.billingSessionId, alreadyLogged: true });
  }

  const insurerId = body.insurerId ? String(body.insurerId) : null;

  // Resolve the practice-level client (find-or-create by name + DOB) and link
  // this clinician to them, so the same person seen by several clinicians is one
  // record. The returned id is stamped on the session.
  const dob = /^\d{4}-\d{2}-\d{2}$/.test(String(body.dob ?? "")) ? String(body.dob) : undefined;
  const profile: ClientProfile = dob ? { dob } : {};
  const clientId = await resolveClient(clinicianId, { first: clientFirst, last: clientLast, insurerId, profile });

  // A diagnosis entered when logging a NEW client (the form only sends it then):
  // record it on the client with the audited setter. Only when none is on file, so
  // a name that happens to match an existing record is never overwritten.
  const dxCodes = Array.isArray(body.diagnosis)
    ? [...new Set((body.diagnosis as unknown[]).map((d) => String(d).trim().toUpperCase()).filter(Boolean))]
    : [];
  if (dxCodes.length) {
    const existing = await getClient(clientId);
    if (existing && !(existing.profile.diagnosis?.length)) {
      await setClientDiagnoses(clientId, dxCodes, me.id, me.name).catch(() => {});
    }
  }

  const session = await insertSession({
    clinicianId,
    createdBy: me.id,
    clientFirst,
    clientLast,
    clientId,
    insurerId,
    dateOfService,
    cptCodes,
    durationHours: Number(body.durationHours) || 0,
    totalCost,
    copayCollected: Number(body.copayCollected) || 0,
    copayDue: body.copayDue == null ? undefined : Number(body.copayDue) || 0,
    // Disposition of the uncollected amount: self-pay can be owing, waived, or
    // pro bono (free care); an insured co-pay can only be waived (write-off) —
    // otherwise null.
    selfPayStatus: insurerId
      ? (body.selfPayStatus === "waived" ? "waived" : null)
      : (body.selfPayStatus === "owing" || body.selfPayStatus === "waived" || body.selfPayStatus === "probono" ? body.selfPayStatus : null),
    notes: typeof body.notes === "string" ? body.notes : "",
  });

  // Link the session back to its appointment atomically (marks it seen + billed
  // so it drops off the calendar's "to log"). Done here, in the same request
  // that created the session, so there's no window where a second log can slip
  // in. Only links the clinician's OWN appointment.
  let linked = false;
  if (linkAppt && linkAppt.kind === "appointment" && !linkAppt.billingSessionId && linkAppt.clinicianId === clinicianId) {
    try { await updateAppointment(appointmentId, { status: "seen", billingSessionId: session.id } as never); linked = true; }
    catch (e) { console.error("link appointment to session failed", e); }
  }

  await logChange(me.id, `session:${session.id}`, "create", "logged a session");
  return NextResponse.json({ ok: true, id: session.id, linked });
}
