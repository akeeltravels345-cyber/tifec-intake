import { NextResponse } from "next/server";
import { CLINICIANS, isPublicBookable, isBookableClinician, offersFreeConsult, isFreeConsultName } from "@/lib/clinicians";
import { listAppointmentTypes, availableSlots, availableSlotsAny, groupSessionSlots, groupSessionSlotsAny } from "@/lib/scheduling";
import { caymanHoliday } from "@/lib/caymanHolidays";
import { resolveDuration } from "@/lib/durationOptions";

export const dynamic = "force-dynamic";

// Prototype gate: the public booking flow is unlisted and requires a preview
// token, so no real client can reach it until it's ready.
const PREVIEW = "peek";

export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  if (p.get("preview") !== PREVIEW) return NextResponse.json({ error: "Not available." }, { status: 403 });

  const typeId = p.get("typeId") || "";
  const date = p.get("date") || "";
  const clinicianId = p.get("clinicianId") || "any";
  if (!typeId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "Bad request." }, { status: 400 });

  const type = (await listAppointmentTypes()).find((t) => t.id === typeId && t.active);
  if (!type) return NextResponse.json({ error: "Unknown service." }, { status: 404 });

  // Cayman public holiday: the clinic is closed, so offer no times and tell the
  // client why (covers both 1:1 and group services in one place).
  const holiday = caymanHoliday(date);
  if (holiday) return NextResponse.json({ slots: [], closed: holiday });

  const isGroup = (type.capacity || 1) > 1;
  const freeConsult = isFreeConsultName(type.name);
  // A 60-min service can also be booked at 90; honour the client's chosen length
  // (falls back to the service default) so only times that fit are offered.
  const dur = resolveDuration(type, p.get("dur"));

  if (clinicianId !== "any") {
    // A specific clinician may be private (Nick, reached by direct link).
    const c = CLINICIANS.find((x) => x.id === clinicianId);
    if (!c || !isBookableClinician(c)) return NextResponse.json({ error: "Unknown clinician." }, { status: 404 });
    // The free consult is offered by the clinical leads only — even a direct
    // ?clinician= link to someone who doesn't take it gets no consult times.
    if (freeConsult && !offersFreeConsult(c)) return NextResponse.json({ slots: [] });
    if (isGroup) {
      const g = await groupSessionSlots(clinicianId, typeId, date);
      return NextResponse.json({ group: true, slots: g.map(({ minute, clinicianId, seatsLeft }) => ({ minute, clinicianId, seatsLeft })) });
    }
    const mins = await availableSlots(clinicianId, date, dur, Date.now(), type.bufferBeforeMin, type.bufferAfterMin);
    return NextResponse.json({ slots: mins.map((minute) => ({ minute, clinicianId })) });
  }
  // "Any available" only ever draws from the public pool (never a private one),
  // and excludes clinicians who don't take the free consult.
  const ids = CLINICIANS.filter((c) => isPublicBookable(c) && (!freeConsult || offersFreeConsult(c))).map((c) => c.id);
  if (isGroup) {
    const g = await groupSessionSlotsAny(ids, typeId, date);
    return NextResponse.json({ group: true, slots: g.map(({ minute, clinicianId, seatsLeft }) => ({ minute, clinicianId, seatsLeft })) });
  }
  return NextResponse.json({ slots: await availableSlotsAny(ids, date, dur, Date.now(), type.bufferBeforeMin, type.bufferAfterMin) });
}
