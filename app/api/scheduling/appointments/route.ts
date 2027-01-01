import { NextResponse } from "next/server";
import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin, canTreatClients, CLINICIANS, getClinician, type Clinician } from "@/lib/clinicians";
import {
  listAppointments, createAppointment, updateAppointment, deleteAppointment,
  createRecurring, createDayBlocks, deleteSeriesFrom, getAppointment, getAvailability, listAppointmentTypes,
  hasEarlierAppointment, emailForName,
  type Appointment,
} from "@/lib/scheduling";
import { externalBusyIntervals } from "@/lib/externalBusy";
import { notifyClientReschedule, offerFreedSlotToWaitlist, notifyClientRebook } from "@/lib/schedulingEmails";
import { maybeBridgeSeen, withBillingFlags, withIntakeFlags, withBounceFlags } from "@/lib/schedulingBridge";
import { createVideoLink, cancelVideoLink, hasGoogleConnection, upsertGoogleEvent, deleteGoogleEvent } from "@/lib/videoConnections";
import { sendBookingConfirmation, sendIntakeInvite } from "@/lib/bookingCore";
import { assessClientIntake, intakeLinkPath, formShortLabel } from "@/lib/intakeRouting";
import { clientInSystem, findClientByName } from "@/lib/clients";
import { seedSessionFromEnrollment } from "@/lib/peersPrograms";
import { isPeersService, runsPeers } from "@/lib/peers";
import { notifyClinician } from "@/lib/notifications";
import { caymanWhen } from "@/lib/caymanTime";
import { portalToken } from "@/lib/portalAuth";
import { randomBytes } from "crypto";

export const dynamic = "force-dynamic";

// PEERS services (the groups and the 1:1 trainings) may only be run by a PEERS
// provider, i.e. a clinician who handles the PEERS intake (today just Sofia).
// This is the authoritative lock behind the calendar's own UI restriction, so a
// crafted request can't assign a PEERS session to anyone else. Returns an error
// string when the pairing isn't allowed, else null.
async function peersLockError(typeId: unknown, clinicianId: string): Promise<string | null> {
  if (!typeId) return null;
  const type = (await listAppointmentTypes()).find((t) => t.id === String(typeId));
  if (!type || !isPeersService(type.name)) return null;
  const c = getClinician(clinicianId);
  if (c && runsPeers(c)) return null;
  return "PEERS sessions can only be assigned to a PEERS provider (Sofia).";
}

// A staff-booked appointment can email the client the same "you're booked"
// confirmation (and any required intake) that a public booking sends. Best-effort.
async function notifyClientOfBooking(
  appt: Appointment,
  origin: string,
  // When this booking is one of a recurring series, pass every session's pretty
  // date so the client gets ONE confirmation listing them all (with a recurring
  // calendar invite) instead of a confirmation for only the first occurrence.
  series?: { dates: string[]; skipped?: string[]; recurrence?: { everyDays: number; count: number } },
): Promise<string[]> {
  if (appt.kind === "block" || !appt.clientEmail) return [];
  const type = (await listAppointmentTypes()).find((t) => t.id === appt.typeId);
  const clinicianName = getClinician(appt.clinicianId)?.name || "your clinician";
  const assessment = await assessClientIntake(appt.clientName, type?.name || "", appt.clientEmail);
  const missingForms = assessment.missingForms;
  // Don't auto-send intake to someone already in our client system — they're an
  // established client, so only a brand-new name gets intake. (Staff can still
  // send it by hand from the appointment.) Scheduling doesn't create the client
  // record, so this reflects the pre-booking roster.
  // Established = in the client hub (name + email), or has booked with us before
  // (so a long-time client or a different email than we hold still counts).
  const alreadyClient = (await clientInSystem(appt.clientName, appt.clientEmail))
    || (await hasEarlierAppointment({ clientId: appt.clientId, email: appt.clientEmail, name: appt.clientName }, { id: appt.id, createdAt: appt.createdAt }));
  const needsIntake = assessment.requiredForms.length > 0 && missingForms.length > 0 && !alreadyClient;
  const coupleId = needsIntake && missingForms.includes("couples") ? (appt.coupleId || randomBytes(6).toString("hex")) : undefined;
  if (needsIntake) {
    const forms = missingForms.map((form) => ({ form, url: `${origin}${intakeLinkPath(appt.clinicianId, form, coupleId)}` }));
    await sendIntakeInvite({ to: appt.clientEmail, clientName: appt.clientName, clinicianName, clinicianEmail: getClinician(appt.clinicianId)?.email, serviceName: type?.name || "your appointment", whenText: caymanWhen(appt.startAt), forms, clientId: appt.clientId });
  }
  await sendBookingConfirmation({
    id: appt.id, startAt: appt.startAt, endAt: appt.endAt,
    to: appt.clientEmail, clientName: appt.clientName, serviceName: type?.name || "your appointment", clinicianName, clinicianEmail: getClinician(appt.clinicianId)?.email, clientId: appt.clientId,
    whenText: caymanWhen(appt.startAt), mode: appt.mode, locationOrLink: appt.locationOrLink,
    manageUrl: `${origin}/book/manage?preview=peek&id=${appt.id}`,
    portalUrl: `${origin}/portal/${portalToken(appt.clientEmail)}`,
    intakeForms: needsIntake ? missingForms.map((f) => formShortLabel(f)) : [],
    seriesDates: series?.dates,
    skippedDates: series?.skipped,
    recurrence: series?.recurrence,
  });
  return needsIntake ? missingForms.map((f) => formShortLabel(f)) : [];
}

// Ping the appointment's clinician (in-app inbox + push) about activity on their
// schedule. Skips the clinician who made the change themselves (actorId), skips
// blocks, and never throws — purely a best-effort heads-up.
async function notifyClinicianOfAppt(appt: Appointment, kind: "booking" | "reschedule" | "cancel", actorId: string): Promise<void> {
  if (appt.kind === "block") return;
  try {
    const svc = (await listAppointmentTypes()).find((t) => t.id === appt.typeId)?.name || "Appointment";
    const who = appt.clientName || "A client";
    const when = caymanWhen(appt.startAt);
    const copy = {
      booking: { title: "New appointment", body: `${who} · ${svc}\n${when}` },
      reschedule: { title: "Appointment moved", body: `${who} · ${svc}\nNow ${when}` },
      cancel: { title: "Appointment cancelled", body: `${who} · ${svc}\nWas ${when}` },
    }[kind];
    await notifyClinician(appt.clinicianId, { type: kind, title: copy.title, body: copy.body, apptId: appt.id }, { actorId });
  } catch (e) { console.error("clinician notify failed", e); }
}

// For a virtual individual appointment with no link yet, auto-create a meeting
// on the clinician's OWN connected Zoom/Meet account. Best-effort: never blocks.
async function attachVideo(appt: Appointment): Promise<Appointment> {
  let a = appt;
  // 1. Virtual individual appointment: auto-create a meeting on the clinician's
  //    OWN connected Zoom/Meet account. Best-effort; never blocks.
  if (a.kind !== "block" && a.mode === "virtual" && !a.locationOrLink && a.capacity <= 1) {
    const link = await createVideoLink(a.clinicianId, {
      topic: `TIFEC session${a.clientName ? ` - ${a.clientName}` : ""}`,
      startAtISO: a.startAt, durationMin: Math.round((Date.parse(a.endAt) - Date.parse(a.startAt)) / 60000),
    });
    if (link) a = (await updateAppointment(a.id, { locationOrLink: link.url, videoEventId: link.ref || null })) || a;
  }
  // 2. Mirror onto the clinician's Google Calendar (any mode) if connected and
  //    a Google Meet event didn't already create it.
  if (a.kind !== "block" && !a.videoEventId && await hasGoogleConnection(a.clinicianId)) {
    const location = a.mode === "virtual" ? (a.locationOrLink || "Online") : (a.locationOrLink || "The Institute for Essential Care");
    const eventId = await upsertGoogleEvent(a.clinicianId, {
      summary: a.clientName || "Appointment", location, startAtISO: a.startAt, endAtISO: a.endAt,
    });
    if (eventId) a = (await updateAppointment(a.id, { videoEventId: eventId })) || a;
  }
  return a;
}

// Reads and writes are scoped: a treating clinician sees and edits only their
// own agenda; the owner, Donnet O'Connor and the admin see and edit everyone.
// Edit-all (managers): must match seesAllSchedule in app/schedule/layout.tsx —
// Nick (biller + practicum) oversees the practice, so he's included here too.
const seesAll = (c: Clinician) => isSystemAdmin(c) || c.contact === "owner" || c.id === "donnet-oconnor" || c.id === "nick-oconnor";
// Can VIEW the calendar: any treating clinician — including a practicum biller
// like Nick (canTreatClients allows a biller who is also practicum) — plus test
// accounts. Admins come in via seesAll. Mirrors canTreatClients so this gate
// never drifts from the roster rules again.
const isTreating = (c: Clinician) => !!c.test || canTreatClients(c);

export async function GET(req: Request) {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const me = user.clinician;
  const all = seesAll(me);
  if (!all && !isTreating(me)) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
  const p = new URL(req.url).searchParams;
  // Everyone on the team can VIEW any clinician's calendar (or all). Editing is
  // still restricted per-appointment below; colleague event titles stay hidden.
  const clinicianId = p.get("clinicianId") || undefined;
  const from = p.get("from") || undefined;
  const to = p.get("to") || undefined;
  const appointments = await withBounceFlags(await withIntakeFlags(await withBillingFlags(await listAppointments({ from, to, clinicianId }))));

  // External busy blocks (their connected Google + iCal feeds) for the clinician(s)
  // in view, so a clinician sees when they're busy elsewhere. Best-effort.
  let externalBusy: { clinicianId: string; start: string; end: string; title?: string; source?: string }[] = [];
  if (from && to) {
    const ids = clinicianId ? [clinicianId] : CLINICIANS.filter(isTreating).map((c) => c.id);
    // Show the real event title only on the viewer's OWN calendar; elsewhere
    // (all-clinicians view, or an admin looking at someone else) it stays "Blocked"
    // and the title never leaves the server.
    const ownCalendar = clinicianId === me.id;
    try {
      const per = await Promise.all(ids.map(async (id) => {
        const av = await getAvailability(id);
        const iv = await externalBusyIntervals(id, av.busyFeeds, from, to);
        return iv.map((b) => ({ clinicianId: id, start: b.start, end: b.end, title: ownCalendar ? b.title : undefined, source: b.source }));
      }));
      externalBusy = per.flat();
      // Drop external events that are really our own appointments mirrored onto
      // the clinician's Google Calendar (same clinician, overlapping time), so a
      // booking never also shows as a grey "Blocked" block.
      const ranges = appointments.filter((a) => a.status !== "cancelled").map((a) => ({ c: a.clinicianId, s: Date.parse(a.startAt), e: Date.parse(a.endAt) }));
      externalBusy = externalBusy.filter((b) => {
        const bs = Date.parse(b.start), be = Date.parse(b.end);
        return !ranges.some((r) => r.c === b.clinicianId && bs < r.e && be > r.s);
      });
    } catch { /* best-effort */ }
  }
  return NextResponse.json({ appointments, externalBusy, viewer: { seesAll: all, meId: me.id } });
}

export async function POST(req: Request) {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const me = user.clinician;
  const all = seesAll(me);
  if (!all && !isTreating(me)) return NextResponse.json({ error: "Not permitted." }, { status: 403 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const action = String(body.action || "");

  // A treating clinician may only touch their own appointments.
  async function ownsTarget(id: string): Promise<boolean> {
    if (all) return true;
    const existing = await getAppointment(id);
    return !!existing && existing.clinicianId === me.id;
  }

  try {
    if (action === "create") {
      // Clinicians are forced onto their own id; owner/Donnet/admin may pick anyone.
      const clinicianId = all ? String(body.clinicianId || "") : me.id;
      if (!clinicianId) return NextResponse.json({ error: "Pick a clinician." }, { status: 400 });
      const peersErr = await peersLockError(body.typeId, clinicianId);
      if (peersErr) return NextResponse.json({ error: peersErr }, { status: 400 });
      if (!body.startAt || !body.endAt) return NextResponse.json({ error: "When is it?" }, { status: 400 });
      if (body.kind !== "block" && !String(body.clientName || "").trim()) {
        return NextResponse.json({ error: "Who is it for?" }, { status: 400 });
      }
      const base = { ...body, clinicianId, createdBy: me.id, source: "staff" } as Record<string, unknown>;
      delete base.repeatEveryDays; delete base.repeatCount; delete base.repeatUntil;
      // Clinicians often book a known client by name and skip the email, so the
      // client never gets their confirmation or reminders. Auto-fill it from an
      // EXISTING record: the client hub first (also links the hub id), then a past
      // booking under the same name. READ-ONLY lookups — this never creates a
      // client. Only fills on an unambiguous match (one email on file).
      if (body.kind !== "block" && !String(base.clientEmail || "").trim()) {
        const nm = String(body.clientName || "").trim();
        if (nm) {
          const hit = await findClientByName(nm);
          if (hit?.email) { base.clientEmail = hit.email; if (!String(base.clientId || "")) base.clientId = hit.id; }
          else { const em = await emailForName(nm); if (em) base.clientEmail = em; }
        }
      }
      // Block off whole days across a date range (e.g. a vacation): one full-day
      // block per day, so every day in the range stops taking bookings.
      if (body.kind === "block" && body.allDay && body.blockThrough) {
        const from = String(body.blockFrom || "").slice(0, 10);
        const to = String(body.blockThrough).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) {
          return NextResponse.json({ error: "Pick a valid start and end date." }, { status: 400 });
        }
        delete base.allDay; delete base.blockFrom; delete base.blockThrough;
        const { created, days, truncated } = await createDayBlocks(base as never, from, to);
        return NextResponse.json({ ok: true, appointment: created[0], count: days, truncated });
      }
      const everyDays = Number(body.repeatEveryDays) || 0;
      // Series can end after a fixed number of occurrences, or on a date.
      let count = Number(body.repeatCount) || 1;
      const until = String(body.repeatUntil || "");
      if (everyDays > 0 && /^\d{4}-\d{2}-\d{2}$/.test(until) && body.startAt) {
        const startMs = Date.parse(String(body.startAt));
        const untilMs = Date.parse(`${until}T23:59:59`);
        if (Number.isFinite(startMs) && Number.isFinite(untilMs) && untilMs > startMs) {
          count = Math.min(52, Math.floor((untilMs - startMs) / (everyDays * 86400e3)) + 1);
        }
      }
      const notify = body.notifyClient !== false; // default: email the client their confirmation
      const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
      if (everyDays > 0 && count > 1) {
        const { created, skipped } = await createRecurring(base as never, everyDays, count);
        // PEERS group: seed each new weekly session from the program's enrolled
        // students, so enrolling once carries across the whole series.
        const seeded = await Promise.all(created.map((a) => seedSessionFromEnrollment(a)));
        const withVideo = await Promise.all(seeded.map((a) => attachVideo(a)));
        // One confirmation covering the WHOLE series, so the client sees every
        // session (not just the first) and gets a recurring calendar invite.
        if (notify && withVideo[0]) {
          const series = {
            dates: withVideo.map((a) => caymanWhen(a.startAt)),
            skipped: skipped.map((s) => caymanWhen(s)),
            recurrence: { everyDays, count: withVideo.length },
          };
          try { await notifyClientOfBooking(withVideo[0], origin, series); } catch (e) { console.error("staff booking email failed", e); }
        }
        if (withVideo[0]) await notifyClinicianOfAppt(withVideo[0], "booking", me.id);
        return NextResponse.json({ ok: true, appointment: withVideo[0], count: withVideo.length, skipped: skipped.length });
      }
      const appt = await attachVideo(await seedSessionFromEnrollment(await createAppointment(base as never)));
      let intakeSent: string[] = [];
      if (notify) { try { intakeSent = await notifyClientOfBooking(appt, origin); } catch (e) { console.error("staff booking email failed", e); } }
      await notifyClinicianOfAppt(appt, "booking", me.id);
      return NextResponse.json({ ok: true, appointment: appt, intakeSent });
    }

    if (action === "resendConfirmation") {
      // Re-send the booking confirmation for an existing appointment — e.g. the
      // client's email was mistyped at booking and has since been corrected, so
      // the original confirmation never reached them. Sends the SAME email a new
      // booking sends (minus any intake invite), and first makes sure a virtual
      // session has its join link (no-op if it already does).
      const id = String(body.id || "");
      if (!id) return NextResponse.json({ error: "Missing appointment id." }, { status: 400 });
      if (!(await ownsTarget(id))) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
      let appt = await getAppointment(id);
      if (!appt) return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
      if (appt.kind === "block") return NextResponse.json({ error: "Not an appointment." }, { status: 400 });
      if (!appt.clientEmail) return NextResponse.json({ error: "No client email on file to send to." }, { status: 400 });
      const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
      appt = await attachVideo(appt);
      const type = (await listAppointmentTypes()).find((t) => t.id === appt.typeId);
      const clinicianName = getClinician(appt.clinicianId)?.name || "your clinician";
      try {
        await sendBookingConfirmation({
          id: appt.id, startAt: appt.startAt, endAt: appt.endAt,
          to: appt.clientEmail, clientName: appt.clientName, serviceName: type?.name || "your appointment", clinicianName, clinicianEmail: getClinician(appt.clinicianId)?.email, clientId: appt.clientId,
          whenText: caymanWhen(appt.startAt), mode: appt.mode, locationOrLink: appt.locationOrLink,
          manageUrl: `${origin}/book/manage?preview=peek&id=${appt.id}`,
          portalUrl: `${origin}/portal/${portalToken(appt.clientEmail)}`,
          intakeForms: [],
        });
      } catch (e) {
        console.error("resend confirmation failed", e);
        return NextResponse.json({ error: "Could not send the email. Try again." }, { status: 502 });
      }
      return NextResponse.json({ ok: true, sentTo: appt.clientEmail, appointment: appt });
    }

    if (action === "ensureLink") {
      // Backfill a video link onto an existing virtual appointment that has none
      // (imported from Acuity, or booked before the clinician connected a video
      // provider). Generates the meeting on the clinician's connected Zoom/Google
      // account. No-op if it isn't virtual, already has a link, or the clinician
      // has no connected provider. Never emails anyone.
      const id = String(body.id || "");
      if (!id) return NextResponse.json({ error: "Missing appointment id." }, { status: 400 });
      if (!(await ownsTarget(id))) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
      let appt = await getAppointment(id);
      if (!appt) return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
      if (appt.kind === "block") return NextResponse.json({ error: "Not an appointment." }, { status: 400 });
      const had = /^https?:\/\//.test(appt.locationOrLink || "");
      appt = await attachVideo(appt);
      const linked = /^https?:\/\//.test(appt.locationOrLink || "");
      return NextResponse.json({ ok: true, linked, generated: linked && !had, alreadyHad: had, locationOrLink: appt.locationOrLink || "", appointment: appt });
    }

    if (action === "regenerateLink") {
      // Replace an existing video link with a fresh one on the clinician's
      // CURRENTLY connected account, then email the client the new link.
      // Needed when a clinician reconnects a different account: Zoom/Meet links
      // stay owned by the account that created them, so the old link leaves the
      // clinician as a guest (or dead, if that account is gone). Regenerating
      // mints a new meeting the clinician owns. The old meeting is cancelled
      // best-effort (a no-op 404 when it lived on the now-disconnected account).
      const id = String(body.id || "");
      if (!id) return NextResponse.json({ error: "Missing appointment id." }, { status: 400 });
      if (!(await ownsTarget(id))) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
      let appt = await getAppointment(id);
      if (!appt) return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
      if (appt.kind === "block") return NextResponse.json({ error: "Not an appointment." }, { status: 400 });
      if (appt.mode !== "virtual") return NextResponse.json({ error: "This isn't a virtual appointment." }, { status: 400 });
      const oldLink = appt.locationOrLink || "";
      if (!/^https?:\/\//.test(oldLink)) {
        return NextResponse.json({ error: "No video link to regenerate. Use “Generate link” instead." }, { status: 400 });
      }
      // Mint the new meeting FIRST, so a missing/failed connection never strands
      // the appointment without any link.
      const link = await createVideoLink(appt.clinicianId, {
        topic: `TIFEC session${appt.clientName ? ` - ${appt.clientName}` : ""}`,
        startAtISO: appt.startAt, durationMin: Math.round((Date.parse(appt.endAt) - Date.parse(appt.startAt)) / 60000),
      });
      if (!link) {
        return NextResponse.json({ error: "No connected video account to generate a new link. Connect Zoom or Google first." }, { status: 400 });
      }
      // Tear down the previous meeting/event (best-effort; never throws).
      await cancelVideoLink(appt.clinicianId, oldLink, appt.videoEventId || undefined);
      appt = (await updateAppointment(appt.id, { locationOrLink: link.url, videoEventId: link.ref || null })) || appt;
      // Mirror onto Google Calendar when the new link is Zoom (a Meet link
      // already carries its own calendar event).
      appt = await attachVideo(appt);
      // Auto-email the client their new link (same confirmation a booking sends).
      let sentTo = "";
      if (appt.clientEmail) {
        const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
        const type = (await listAppointmentTypes()).find((t) => t.id === appt.typeId);
        const clinicianName = getClinician(appt.clinicianId)?.name || "your clinician";
        try {
          await sendBookingConfirmation({
            id: appt.id, startAt: appt.startAt, endAt: appt.endAt,
            to: appt.clientEmail, clientName: appt.clientName, serviceName: type?.name || "your appointment", clinicianName, clinicianEmail: getClinician(appt.clinicianId)?.email, clientId: appt.clientId,
            whenText: caymanWhen(appt.startAt), mode: appt.mode, locationOrLink: appt.locationOrLink,
            manageUrl: `${origin}/book/manage?preview=peek&id=${appt.id}`,
            portalUrl: `${origin}/portal/${portalToken(appt.clientEmail)}`,
            intakeForms: [],
          });
          sentTo = appt.clientEmail;
        } catch (e) { console.error("regenerate link email failed", e); }
      }
      return NextResponse.json({ ok: true, oldLink, newLink: appt.locationOrLink || "", sentTo, appointment: appt });
    }

    if (action === "series:removeFrom") {
      // Bulk series delete stays with the schedule owners only.
      if (!all) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
      const removed = await deleteSeriesFrom(String(body.seriesId), String(body.fromStartAt));
      return NextResponse.json({ ok: true, removed });
    }
    if (action === "update" || action === "status") {
      const id = String(body.id);
      if (!(await ownsTarget(id))) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
      const before = await getAppointment(id);
      // Only when this edit actually changes the clinician or the service: keep
      // PEERS sessions on a PEERS provider. (Status/time-only edits and legacy
      // rows are left alone so they can still be cancelled or moved.)
      if (action === "update" && (body.clinicianId !== undefined || body.typeId !== undefined)) {
        const nextTypeId = body.typeId ?? before?.typeId;
        const nextClinicianId = String((all ? body.clinicianId : me.id) ?? before?.clinicianId ?? "");
        const peersErr = await peersLockError(nextTypeId, nextClinicianId);
        if (peersErr) return NextResponse.json({ error: peersErr }, { status: 400 });
      }
      // A clinician can't reassign their appointment to someone else.
      const patch = all ? body : { ...body, clinicianId: me.id };
      let appt = await updateAppointment(id, patch as never);
      if (!appt) return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
      // Changed to online (e.g. in-person -> virtual) with no link yet: mint a
      // meeting on the clinician's connected Zoom/Meet so they can share it.
      if (action === "update" && appt.kind !== "block" && appt.mode === "virtual" && !appt.locationOrLink && appt.capacity <= 1) {
        appt = await attachVideo(appt);
      }
      // Heads-up to the appointment's clinician when someone else moved or
      // cancelled their appointment (push + inbox; skipped if they did it).
      if (before && appt.kind !== "block" && body.status !== "cancelled" && before.startAt !== appt.startAt) {
        await notifyClinicianOfAppt(appt, "reschedule", me.id);
      }
      if (appt.kind !== "block" && body.status === "cancelled") {
        await notifyClinicianOfAppt(appt, "cancel", me.id);
      }
      // A drag/edit that moved the time can email the client (staff chose to).
      if (body.notifyClient && appt.kind !== "block" && appt.clientEmail && before && before.startAt !== appt.startAt) {
        const type = (await listAppointmentTypes()).find((t) => t.id === appt.typeId);
        const loc = appt.mode === "virtual" ? appt.locationOrLink : (appt.locationOrLink || "The Institute for Essential Care");
        await notifyClientReschedule({
          to: appt.clientEmail, clientName: appt.clientName, serviceName: type?.name || "Appointment",
          clinicianName: getClinician(appt.clinicianId)?.name || "your clinician", clinicianEmail: getClinician(appt.clinicianId)?.email,
          id: appt.id, startAt: appt.startAt, endAt: appt.endAt, location: loc, clientId: appt.clientId,
        });
      }
      // Cancelling frees the Zoom / Meet meeting and removes the Google event.
      if (body.status === "cancelled") {
        if (appt.mode === "virtual" && appt.locationOrLink) await cancelVideoLink(appt.clinicianId, appt.locationOrLink, appt.videoEventId || undefined);
        if (appt.videoEventId && !/meet\.google\.com/i.test(appt.locationOrLink || "")) await deleteGoogleEvent(appt.clinicianId, appt.videoEventId);
        // Offer the freed slot to matching waitlisted clients (first to claim wins).
        const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
        await offerFreedSlotToWaitlist(appt, origin);
      } else if ((body.startAt || body.endAt) && appt.kind !== "block" && appt.videoEventId) {
        // A drag/edit that moved the time: keep the Google Calendar event in sync.
        await upsertGoogleEvent(appt.clinicianId, { eventId: appt.videoEventId, summary: appt.clientName || "Appointment", startAtISO: appt.startAt, endAtISO: appt.endAt });
      }
      // Seen -> billing session, only if the admin turned the bridge on.
      let billingSessionId: string | null = appt.billingSessionId;
      if (appt.status === "seen" && !appt.billingSessionId) {
        try { billingSessionId = (await maybeBridgeSeen(appt.id)) ?? appt.billingSessionId; } catch (e) { console.error("bridge failed", e); }
      }
      return NextResponse.json({ ok: true, appointment: { ...appt, billingSessionId } });
    }
    // Clinician can't keep an upcoming appointment: cancel it AND email the
    // client an apology + a link to rebook a new time with the same clinician.
    if (action === "cancelRebook") {
      const id = String(body.id);
      if (!(await ownsTarget(id))) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
      const existing = await getAppointment(id);
      if (!existing || existing.kind !== "appointment") return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
      const appt = await updateAppointment(id, { status: "cancelled" } as never);
      await notifyClinicianOfAppt(existing, "cancel", me.id);
      // Free the meeting + remove the mirrored Google event.
      if (existing.mode === "virtual" && existing.locationOrLink) await cancelVideoLink(existing.clinicianId, existing.locationOrLink, existing.videoEventId || undefined);
      if (existing.videoEventId && !/meet\.google\.com/i.test(existing.locationOrLink || "")) await deleteGoogleEvent(existing.clinicianId, existing.videoEventId);
      const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
      let emailed = false;
      if (existing.clientEmail) {
        const type = (await listAppointmentTypes()).find((t) => t.id === existing.typeId);
        await notifyClientRebook({
          to: existing.clientEmail, clientName: existing.clientName,
          serviceName: type?.name || "appointment", clinicianName: getClinician(existing.clinicianId)?.name || "your clinician",
          clinicianId: existing.clinicianId, typeId: existing.typeId, origin, wasStartAt: existing.startAt,
          message: typeof body.message === "string" ? body.message : undefined, clientId: existing.clientId,
        });
        emailed = true;
      }
      return NextResponse.json({ ok: true, appointment: appt, emailed });
    }
    if (action === "delete") {
      const id = String(body.id);
      if (!(await ownsTarget(id))) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
      // Cancel the meeting + remove the Google event, so nothing is orphaned.
      const existing = await getAppointment(id);
      if (existing?.mode === "virtual" && existing.locationOrLink) await cancelVideoLink(existing.clinicianId, existing.locationOrLink, existing.videoEventId || undefined);
      if (existing?.videoEventId && !/meet\.google\.com/i.test(existing.locationOrLink || "")) await deleteGoogleEvent(existing.clinicianId, existing.videoEventId);
      await deleteAppointment(id);
      // Offer the freed slot to matching waitlisted clients (first to claim wins).
      if (existing) { const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, ""); await offerFreedSlotToWaitlist(existing, origin); }
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    console.error("appointments action failed", e);
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
  }
}
