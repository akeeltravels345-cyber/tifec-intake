// =============================================================================
// The seen -> billing bridge. When an appointment is marked "seen" AND the admin
// has turned the bridge on (scheduling settings, off by default), it creates a
// billing session from the appointment and links it back. This is the one place
// scheduling writes into billing, so it is gated and idempotent.
// =============================================================================

import { insertSession, listSessions } from "./billing";
import { collectedAtVisit, insuranceCash } from "./billingCalc";
import { getAppointment, updateAppointment, listAppointmentTypes, getSchedulingSettings, listAppointments, type Appointment } from "./scheduling";

const CAY = 5; // Cayman UTC-5
const cayDate = (iso: string) => new Date(Date.parse(iso) - CAY * 3600e3).toISOString().slice(0, 10);

/** If the bridge is on and this seen appointment isn't already billed, make a
 *  billing session for it. Returns the session id, or null if nothing was done. */
export async function maybeBridgeSeen(appointmentId: string): Promise<string | null> {
  const settings = await getSchedulingSettings();
  if (!settings.bridge.seenToBilling) return null;

  const a = await getAppointment(appointmentId);
  if (!a || a.kind !== "appointment" || a.status !== "seen" || a.billingSessionId) return null;
  if (a.capacity > 1) return null; // group sessions would need one session per attendee — later

  const type = (await listAppointmentTypes()).find((t) => t.id === a.typeId);
  const parts = a.clientName.trim().split(/\s+/);
  const clientFirst = parts.length > 1 ? parts.slice(0, -1).join(" ") : (parts[0] || a.clientName);
  const clientLast = parts.length > 1 ? parts[parts.length - 1] : "";
  const durationHours = Math.max(0, (Date.parse(a.endAt) - Date.parse(a.startAt)) / 3600000);

  const session = await insertSession({
    clinicianId: a.clinicianId,
    clientFirst, clientLast, clientId: null,
    insurerId: a.insurancePath === "insurance" ? (a.insurerId || null) : null,
    dateOfService: cayDate(a.startAt),
    cptCodes: type?.baselineCptCodes ?? [],
    durationHours,
    totalCost: type?.price ?? 0,
    copayCollected: 0,
    notes: a.notes || "",
    createdBy: "scheduling",
  });
  await updateAppointment(a.id, { billingSessionId: session.id } as never);
  return session.id;
}

/** Attach the derived `billed` / `collected` flags to a batch of appointments by
 *  joining each one's billingSessionId to its billing session. Mutates in place
 *  and returns the same array. Appointments without a linked session are left as
 *  logged=false (no billingSessionId) and untouched. Loads sessions once. */
export async function withBillingFlags(appts: Appointment[]): Promise<Appointment[]> {
  if (!appts.some((a) => a.billingSessionId)) return appts;
  const sessions = await listSessions().catch(() => []);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  for (const a of appts) {
    if (!a.billingSessionId) continue;
    const s = byId.get(a.billingSessionId);
    if (!s) continue;
    a.billed = !!s.billedDate;
    a.collected = collectedAtVisit(s) > 0 || insuranceCash(s) > 0;
  }
  return appts;
}

/** Attach the derived `intakeMissing` flag. The intake is only "missing" for a
 *  NEW patient whose intake is still pending — patients who predate this system
 *  (physical intake on file) or who already have an earlier visit here are never
 *  flagged, even if a stray record says pending. "Pending" is itself set only
 *  when the online booking actually sent an intake, so this flags exactly new
 *  clients and clients who were sent one. Mutates in place; loads the appointment
 *  history once (only when some appointment is actually pending). */
export async function withIntakeFlags(appts: Appointment[]): Promise<Appointment[]> {
  const anyPending = appts.some((a) => a.kind === "appointment" && a.intakeStatus === "pending");
  if (!anyPending) { for (const a of appts) a.intakeMissing = false; return appts; }
  const all = await listAppointments({}).catch(() => [] as Appointment[]);
  const norm = (s?: string) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();
  for (const a of appts) {
    if (a.kind !== "appointment" || a.intakeStatus !== "pending") { a.intakeMissing = false; continue; }
    const ae = norm(a.clientEmail), an = norm(a.clientName), cutoff = a.createdAt || "";
    // Established here = they have an earlier (non-cancelled) appointment on record.
    const established = all.some((x) => {
      if (x.id === a.id || x.kind !== "appointment" || x.status === "cancelled") return false;
      const match = (!!a.clientId && x.clientId === a.clientId) || (!!ae && norm(x.clientEmail) === ae) || (!!an && norm(x.clientName) === an);
      return match && (x.createdAt || "") < cutoff;
    });
    a.intakeMissing = !established;
  }
  return appts;
}
