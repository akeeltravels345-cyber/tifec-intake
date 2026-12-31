import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { CLINICIANS, getClinician, isBookableClinician, offersFreeConsult, isFreeConsultName } from "@/lib/clinicians";
import { listAppointmentTypes, availableSlots, createAppointment, utcFromCayMinutes, findGroupSession, joinGroupSession, hasEarlierAppointment, type Appointment, type QuestionAnswer } from "@/lib/scheduling";
import { assessClientIntake, intakeLinkPath, formShortLabel, isCoupleService } from "@/lib/intakeRouting";
import { isMinorPeersService, isPeersService } from "@/lib/peers";
import { caymanHoliday } from "@/lib/caymanHolidays";
import { caymanWhen } from "@/lib/caymanTime";
import { attachVideoAndCalendar, sendIntakeInvite, sendBookingConfirmation } from "@/lib/bookingCore";
import { portalToken } from "@/lib/portalAuth";
import { addClients, clientInSystem, linkPartners } from "@/lib/clients";
import { listInsurers } from "@/lib/billing";
import { notifyClinician } from "@/lib/notifications";
import { resolveDuration } from "@/lib/durationOptions";

export const dynamic = "force-dynamic";

/** Find-or-create the billing client this booking is for, linked to the
 *  clinician, so a new person who books lands in the client hub (and an existing
 *  one just links). Best-effort — booking must never fail because of this.
 *  Returns the client id, or null if it couldn't be resolved. */
async function ensureBookingClient(clinicianId: string, name: string, email: string, phone: string, dob?: string): Promise<string | null> {
  try {
    const parts = name.trim().replace(/\s+/g, " ").split(" ");
    const first = parts[0] ?? "";
    const last = parts.length > 1 ? parts.slice(1).join(" ") : "";
    if (!first && !last) return null;
    const { ids } = await addClients(clinicianId, [{ first, last, insurerId: null, profile: { email: email || undefined, phone: phone || undefined, dob: dob || undefined } }]);
    return ids[0] ?? null;
  } catch (err) {
    console.error("booking -> client sync failed:", err);
    return null;
  }
}

/** Like ensureBookingClient, but the client is a CHILD and the booker is their
 *  parent/guardian: the child lands in the hub with the guardian recorded as
 *  the responsible/billing party, so invoices and receipts default to the
 *  guardian (see ClientProfile.guardian). The guardian's email/phone are the
 *  contact for the child's record. */
async function ensureChildClient(
  clinicianId: string,
  childName: string,
  childDob: string,
  guardian: { name: string; relationship?: string; email: string; phone?: string },
): Promise<string | null> {
  try {
    const parts = childName.trim().replace(/\s+/g, " ").split(" ");
    const first = parts[0] ?? "";
    const last = parts.length > 1 ? parts.slice(1).join(" ") : "";
    if (!first && !last) return null;
    const { ids } = await addClients(clinicianId, [{
      first, last, insurerId: null,
      profile: {
        dob: childDob || undefined,
        email: guardian.email || undefined,   // reach the child through the guardian
        phone: guardian.phone || undefined,
        guardian: {
          name: guardian.name || undefined,
          relationship: guardian.relationship || undefined,
          email: guardian.email || undefined,
          phone: guardian.phone || undefined,
        },
      },
    }]);
    return ids[0] ?? null;
  } catch (err) {
    console.error("booking -> child client sync failed:", err);
    return null;
  }
}

const PREVIEW = "peek";
const canBook = (id: string) => { const c = CLINICIANS.find((x) => x.id === id); return !!c && isBookableClinician(c); };
const clean = (v: unknown, cap = 200) => String(v ?? "").trim().slice(0, cap);
const addDaysStr = (dateStr: string, n: number) => { const [y, m, d] = dateStr.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }
  if (body.preview !== PREVIEW) return NextResponse.json({ error: "Not available." }, { status: 403 });

  const typeId = clean(body.typeId, 64);
  const clinicianId = clean(body.clinicianId, 64);
  const date = clean(body.date, 10);
  const minute = Number(body.minute);
  const name = clean(body.name, 120);
  const email = clean(body.email, 160);
  const phone = clean(body.phone, 40);
  // Couple services: the partner captured at booking (optional), so both are on
  // file and linked from the start, and the partner gets their own DSM-5 now.
  const partnerName = clean(body.partnerName, 120);
  const partnerEmail = clean(body.partnerEmail, 160);
  const partnerPhone = clean(body.partnerPhone, 40);
  const partnerDob = clean(body.partnerDob, 10);
  const bookerDob = clean(body.bookerDob, 10);
  // Couple insurance: one shared policy (we record WHICH partner holds it) or
  // each partner on their own (we record each one's insurer + member no.), so
  // the biller always knows who the insured is.
  const coupleInsArrangement = body.coupleInsArrangement === "separate" ? "separate" : "shared";
  const coupleInsHolder = body.coupleInsHolder === "p2" ? "p2" : "p1"; // p1 = booker, p2 = partner
  const partnerInsurerId = clean(body.partnerInsurerId, 64);
  const partnerPolicyNo = clean(body.partnerPolicyNo, 60);
  // Minor PEERS groups: a parent/guardian registers a child. name/email/phone
  // above are the GUARDIAN (the booker + billing contact); the child is the
  // participant captured here.
  const childName = clean(body.childName, 120);
  const childDob = clean(body.childDob, 10);
  const guardianRelationship = clean(body.guardianRelationship, 40);

  // "Book several this month": a list of chosen open times, each booked only if
  // it's still free. Capped so the public page can't create an unbounded batch.
  const sessions = Array.isArray(body.sessions)
    ? (body.sessions as unknown[])
        .map((x) => ({ date: clean((x as Record<string, unknown>)?.date, 10), minute: Number((x as Record<string, unknown>)?.minute) }))
        .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && Number.isFinite(s.minute))
        .slice(0, 8)
    : [];
  const isMonth = sessions.length > 0;

  if (!name) return NextResponse.json({ error: "Please give your name." }, { status: 400 });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return NextResponse.json({ error: "Please give a valid email." }, { status: 400 });
  if (!isMonth && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(minute))) return NextResponse.json({ error: "Pick a time." }, { status: 400 });

  // Cayman public holiday: the clinic is closed, so no client booking that day.
  // (A month booking skips any holiday dates via the per-slot availability check.)
  if (!isMonth) {
    const hol = caymanHoliday(date);
    if (hol) return NextResponse.json({ error: `We're closed for ${hol} that day. Please pick another.` }, { status: 409 });
  }

  const type = (await listAppointmentTypes()).find((t) => t.id === typeId && t.active);
  if (!type) return NextResponse.json({ error: "That service is unavailable." }, { status: 404 });
  if (!canBook(clinicianId)) return NextResponse.json({ error: "That clinician is unavailable." }, { status: 404 });
  // The free consult is offered by the clinical leads only — refuse a booking of
  // it with a clinician who doesn't take it (defends direct links / stale forms).
  const bookingClin = getClinician(clinicianId);
  if (isFreeConsultName(type.name) && bookingClin && !offersFreeConsult(bookingClin)) {
    return NextResponse.json({ error: "That clinician does not offer the free consultation." }, { status: 400 });
  }
  // The client may have chosen a longer session on a 60-min service (60 or 90);
  // coerce to a length the service actually allows, else its default. Group
  // sessions keep their fixed length (handled on their own path below).
  const dur = resolveDuration(type, body.durationMin);

  // A non-PEERS 1:1 booking made FOR A CHILD: the booker (name/email/phone) is the
  // guardian, the named child is the client, and intake is the Child Intake + the
  // parent/guardian-rated child DSM-5. Couples and PEERS have their own handling.
  const forChild = body.forChild === true
    && !isCoupleService(type.name)
    && !isPeersService(type.name)
    && (type.capacity || 1) <= 1;
  if (forChild && !childName) {
    return NextResponse.json({ error: "Please tell us the child's name." }, { status: 400 });
  }

  // Don't auto-send intake to a returning client. We trust two signals, in order:
  //   1. The booking form's own question ("Have you completed an intake with us
  //      before?"): "Yes, I have" => body.returning. We honour that on its own —
  //      requiring an exact name+email hub match on top of it was shutting out
  //      returning clients who book with a different email than we have on file.
  //   2. Otherwise, a hub match on name + email (covers the case where they
  //      didn't answer the question).
  // A client who says they're NEW ("No, I'm new" => firstVisit) always gets
  // intake, so a genuine namesake is never shut out. Snapshot this BEFORE
  // ensureBookingClient runs below, or it would see the record it just created.
  // (If a returning client genuinely needs a new form for a new service, staff
  // can still send it by hand from the appointment.)
  const firstVisit = body.firstVisit === true;
  const saidReturning = body.returning === true;
  // Established = said so, OR already in the client hub (name + email), OR has
  // booked with us before (matched by email or name, so a different email than
  // we have on file still counts). A self-reported NEW client always gets intake.
  const suppressIntake = !firstVisit && (saidReturning || await clientInSystem(name, email) || await hasEarlierAppointment({ email, name }));

  // Group session (e.g. PEERS): the client reserves a SEAT in a staff-scheduled
  // session (single booking only; month bookings are for 1:1 services).
  // session rather than booking the whole slot. They join the roster; a full or
  // vanished session is refused so nobody over-fills it.
  if (!isMonth && (type.capacity || 1) > 1) {
    // Minor PEERS group: a parent/guardian (name/email/phone) registers a child
    // (participant). The child becomes the seat + client; the guardian is the
    // billing/contact party and the one who completes the intake forms.
    const isMinor = isMinorPeersService(type.name);
    if (isMinor && !childName) {
      return NextResponse.json({ error: "Please tell us the child's name." }, { status: 400 });
    }
    const participantName = isMinor ? childName : name;

    const startAt = utcFromCayMinutes(date, minute);
    const session = await findGroupSession(clinicianId, type.id, startAt);
    if (!session || session.attendees.length >= session.capacity) {
      return NextResponse.json({ error: "Sorry, that session is full or no longer available. Please pick another." }, { status: 409 });
    }
    // The roster shows the participant (child); the guardian's email/phone are
    // the contact we reach them on.
    const joined = await joinGroupSession(session.id, { name: participantName, email, phone });
    if (!joined.ok) {
      if (joined.reason === "duplicate") return NextResponse.json({ error: isMinor ? "That child is already booked into this session." : "You're already booked into this session." }, { status: 409 });
      return NextResponse.json({ error: "Sorry, that session just filled. Please pick another." }, { status: 409 });
    }
    // A group attendee is still a client — give them the hub record too. For a
    // minor, create the CHILD with the guardian recorded as the payer/contact.
    const seatClientId = isMinor
      ? await ensureChildClient(clinicianId, childName, childDob, { name, relationship: guardianRelationship, email, phone })
      : await ensureBookingClient(clinicianId, name, email, phone);
    const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
    const clinicianName = getClinician(clinicianId)?.name || "your clinician";

    // Intake is assessed on the PARTICIPANT (the child), so the child's PEERS
    // intake + age-appropriate DSM-5 are matched/sent — not the guardian's. For
    // a minor we always send whatever the child is still missing (the guardian
    // being an existing client must not suppress the child's forms); the email
    // itself goes to the guardian, addressed to them.
    const assessment = await assessClientIntake(participantName, type.name, email);
    const forceAll = firstVisit && !isMinor && assessment.requiredForms.length > 0;
    const missingForms = forceAll ? assessment.requiredForms : assessment.missingForms;
    const needsIntake = assessment.requiredForms.length > 0 && missingForms.length > 0 && (isMinor || !suppressIntake);
    const coupleId = missingForms.includes("couples") ? randomBytes(6).toString("hex") : null;
    if (needsIntake) {
      const forms = missingForms.map((form) => ({ form, url: `${origin}${intakeLinkPath(clinicianId, form, coupleId || undefined)}` }));
      await sendIntakeInvite({ to: email, clientName: name, clinicianName, clinicianEmail: getClinician(clinicianId)?.email, serviceName: isMinor ? `${type.name} (for ${childName})` : type.name, whenText: caymanWhen(session.startAt), forms, clientId: seatClientId });
    }
    await sendBookingConfirmation({
      id: session.id, startAt: session.startAt, endAt: session.endAt,
      to: email, clientName: name, serviceName: type.name, clinicianName, clinicianEmail: getClinician(clinicianId)?.email, clientId: seatClientId,
      whenText: caymanWhen(session.startAt), mode: session.mode, locationOrLink: session.locationOrLink,
      manageUrl: "", // a group attendee must not get the session's cancel link
      portalUrl: `${origin}/portal/${portalToken(email)}`,
      intakeForms: needsIntake ? missingForms.map((f) => formShortLabel(f)) : [],
      extraNotes: [
        ...(isMinor ? [`This booking is for ${childName}.`] : []),
        "To change or cancel your seat, just reply to this email and we'll help.",
      ],
    });
    // Notify the clinician: inbox entry + push to their devices.
    const notifyBody = isMinor
      ? `${childName} (guardian: ${name}) · ${type.name}\n${caymanWhen(session.startAt)}`
      : `${name} · ${type.name}\n${caymanWhen(session.startAt)}`;
    await notifyClinician(clinicianId, { type: "booking", title: "New booking", body: notifyBody, apptId: session.id }).catch(() => {});
    return NextResponse.json({
      ok: true,
      appointment: { id: session.id, startAt: session.startAt, endAt: session.endAt },
      intakeSent: needsIntake ? missingForms.map((f) => formShortLabel(f)) : [],
    });
  }

  // Re-check the slot is still free, so two people can't grab the same time.
  if (!isMonth) {
    const free = await availableSlots(clinicianId, date, dur, Date.now(), type.bufferBeforeMin, type.bufferAfterMin);
    if (!free.includes(minute)) return NextResponse.json({ error: "Sorry, that time was just taken. Please pick another." }, { status: 409 });
  }

  // Custom booking questions: validate the required ones and record answers.
  const ansMap = (body.answers && typeof body.answers === "object") ? (body.answers as Record<string, unknown>) : {};
  const missing = type.questions.find((q) => q.required && !clean(ansMap[q.id], 1000));
  if (missing) return NextResponse.json({ error: `Please answer: ${missing.label}` }, { status: 400 });
  const answers: QuestionAnswer[] = type.questions
    .map((q) => ({ questionId: q.id, label: q.label, value: clean(ansMap[q.id], 1000) }))
    .filter((a) => a.value);

  // Marketing attribution. A new client's self-reported "How did you hear about
  // us?" (we don't ask returning clients), plus the auto-captured booking
  // channel (utm_source / referring site / a link's ?src tag). Stored as
  // reserved _mkt_* answers so it needs no schema change; hidden from the
  // clinician's booking-answers view and rolled up in Scheduling insights.
  const heardFrom = clean((body as Record<string, unknown>).heardFrom, 60);
  const referralChannel = clean((body as Record<string, unknown>).referralChannel, 60);
  if (heardFrom && body.firstVisit === true) answers.push({ questionId: "_mkt_source", label: "How did you hear about us?", value: heardFrom });
  if (referralChannel) answers.push({ questionId: "_mkt_ref", label: "Booking channel", value: referralChannel });

  const path = body.insurancePath === "insurance" ? "insurance" : "self_pay";
  // For an "either" service the client picks; otherwise the service dictates.
  const mode = type.mode === "either" ? (body.mode === "virtual" ? "virtual" : "in_person") : type.mode;

  // New-client intake: which forms this service needs and whether the client
  // already has them on file (matched by name). Couples/Marriage/Pre-Marital
  // get the Couples Intake + DSM-5; other services get General + DSM-5; the free
  // consultation needs none. If the client tells us they're new, treat every
  // required form as outstanding even if a same-name match exists.
  // For a child booking the intake subject is the CHILD (assessed under their
  // name, with the child routing); otherwise it's the booker themselves.
  const subjectName = forChild ? childName : name;
  const assessment = await assessClientIntake(subjectName, type.name, email, { isMinor: forChild });
  // A new client (self-reported) gets every required form; a new child always gets
  // whatever the child is still missing (the guardian being on file must not
  // suppress the child's forms).
  const missingForms = (firstVisit && !forChild && assessment.requiredForms.length > 0) ? assessment.requiredForms : assessment.missingForms;
  const needsIntake = assessment.requiredForms.length > 0 && missingForms.length > 0 && (forChild || !suppressIntake);
  // An established client we're skipping intake for is "not_required" (nothing to
  // collect or remind about), not "received" (which would imply they filed it).
  const intakeStatus = assessment.requiredForms.length === 0 || (!forChild && suppressIntake) ? "not_required" : (needsIntake ? "pending" : "received");
  // One couple id, stored on the appointment, so the invite and any later
  // reminder share the same link and both partners' submissions group together.
  const coupleId = missingForms.includes("couples") ? randomBytes(6).toString("hex") : null;

  // The times to book: a single slot, or the month's chosen sessions. Each is
  // availability-checked at booking time, so a slot taken since selection is
  // skipped and reported rather than double-booked (never silently dropped).
  const toBook = isMonth ? sessions : [{ date, minute }];
  const isMulti = toBook.length > 1;
  const seriesId = isMulti ? randomBytes(8).toString("hex") : null;

  // The client hub: find-or-create this person's client record and link the
  // appointment(s) to it, so a new booker gets a profile and an existing one links.
  // A child booking creates the CHILD with the booker recorded as their guardian.
  const clientId = forChild
    ? await ensureChildClient(clinicianId, childName, childDob, { name, relationship: guardianRelationship, email, phone })
    : await ensureBookingClient(clinicianId, name, email, phone, bookerDob);

  // Couple service with a partner given: create the partner's full client record
  // too (name, email, phone, DOB), link the two profiles, and record the partner
  // on the appointment (so staff see them and the couples intake won't re-invite).
  const isCouple = isCoupleService(type.name);
  const partnerValid = isCouple && !!partnerName && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(partnerEmail);
  let partnerClientId: string | null = null;
  if (isCouple && bookerDob) answers.push({ questionId: "_dob", label: "Date of birth", value: bookerDob });
  if (partnerValid) {
    answers.push({ questionId: "_partner_name", label: "Partner", value: partnerName });
    answers.push({ questionId: "_partner_email", label: "Partner email", value: partnerEmail });
    if (partnerPhone) answers.push({ questionId: "_partner_phone", label: "Partner phone", value: partnerPhone });
    if (partnerDob) answers.push({ questionId: "_partner_dob", label: "Partner date of birth", value: partnerDob });
    partnerClientId = await ensureBookingClient(clinicianId, partnerName, partnerEmail, partnerPhone, partnerDob);
    if (clientId && partnerClientId) { try { await linkPartners(clientId, partnerClientId); } catch { /* best-effort */ } }
  }

  // Insurance on the appointment. The booker's insurer/policy go in the standard
  // fields; for a couple we also record the arrangement and WHO holds the policy
  // so the biller knows the insured for each partner.
  const apptInsurerId = path === "insurance" ? (clean(body.insurerId, 64) || null) : null;
  const apptPolicyNo = path === "insurance" ? clean(body.policyNo, 60) : "";
  if (path === "insurance" && isCouple) {
    if (coupleInsArrangement === "shared") {
      const holderName = coupleInsHolder === "p2" ? (partnerName || "Partner") : name;
      answers.push({ questionId: "_ins_arrangement", label: "Insurance", value: "One shared policy" });
      answers.push({ questionId: "_ins_holder", label: "Policy holder", value: holderName });
    } else {
      const insurers = await listInsurers().catch(() => [] as { id: string; name: string }[]);
      const nameOf = (id: string) => insurers.find((i) => i.id === id)?.name || id;
      answers.push({ questionId: "_ins_arrangement", label: "Insurance", value: "Each partner their own policy" });
      if (apptInsurerId) answers.push({ questionId: "_ins_primary", label: `${name || "Booker"} insurer`, value: `${nameOf(apptInsurerId)}${apptPolicyNo ? ` · ${apptPolicyNo}` : ""}` });
      if (partnerInsurerId) answers.push({ questionId: "_partner_insurer", label: `${partnerName || "Partner"} insurer`, value: `${nameOf(partnerInsurerId)}${partnerPolicyNo ? ` · ${partnerPolicyNo}` : ""}` });
    }
  }

  const apptFields = {
    kind: "appointment" as const, clientId, clientName: forChild ? childName : name, clientEmail: email, clinicianId, typeId: type.id,
    mode, status: "booked" as const, source: "client" as const,
    insurancePath: path, insurerId: apptInsurerId,
    policyNo: apptPolicyNo,
    intakeStatus, coupleId, answers,
    notes: [forChild ? `Guardian: ${name}${guardianRelationship ? ` (${guardianRelationship})` : ""}` : "", phone ? `Phone: ${phone}` : "", clean(body.notes, 500)].filter(Boolean).join(" · "),
  };

  const vidCtx = { clientName: name, email, phone, serviceName: type.name, durationMin: dur };
  const booked: Appointment[] = [];
  const skippedWhen: string[] = [];

  // Book earliest-first so the confirmation's "first session" is the soonest.
  for (const s of [...toBook].sort((a, b) => (a.date === b.date ? a.minute - b.minute : a.date.localeCompare(b.date)))) {
    const freeS = await availableSlots(clinicianId, s.date, dur, Date.now(), type.bufferBeforeMin, type.bufferAfterMin);
    if (!freeS.includes(s.minute)) { skippedWhen.push(caymanWhen(utcFromCayMinutes(s.date, s.minute))); continue; }
    const sAt = utcFromCayMinutes(s.date, s.minute);
    const eAt = utcFromCayMinutes(s.date, s.minute + dur);
    let a = await createAppointment({ ...apptFields, seriesId, startAt: sAt, endAt: eAt } as never);
    a = await attachVideoAndCalendar(a, vidCtx);
    booked.push(a);
  }

  if (booked.length === 0) return NextResponse.json({ error: "Sorry, those times were just taken. Please pick again." }, { status: 409 });
  const appt = booked[0];
  const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
  const clinicianName = getClinician(clinicianId)?.name || "your clinician";

  // Auto-email the outstanding intake link(s) once (per client, not per session).
  if (needsIntake) {
    const forms = missingForms.map((form) => ({ form, url: `${origin}${intakeLinkPath(clinicianId, form, coupleId || undefined)}` }));
    // For a child the invite goes to the guardian (name/email), addressed to them,
    // and the service line names the child so it's clear who the forms are for.
    await sendIntakeInvite({ to: email, clientName: name, clinicianName, clinicianEmail: getClinician(clinicianId)?.email, serviceName: forChild ? `${type.name} (for ${childName})` : type.name, whenText: caymanWhen(appt.startAt), forms, clientId });
    // Couple service: send the partner their OWN adult DSM-5 now (grouped by the
    // same couple id), instead of waiting for the booker to file the joint intake.
    if (partnerValid) {
      await sendIntakeInvite({ to: partnerEmail, clientName: partnerName, clinicianName, clinicianEmail: getClinician(clinicianId)?.email, serviceName: type.name, whenText: caymanWhen(appt.startAt), forms: [{ form: "dsm5-level1-adult", url: `${origin}${intakeLinkPath(clinicianId, "dsm5-level1-adult", coupleId || undefined)}` }], clientId: partnerClientId });
    }
  }

  // One "you're booked" confirmation. For a month booking it lists every booked
  // session, notes any that couldn't be reserved, and the .ics carries them all.
  await sendBookingConfirmation({
    id: appt.id, startAt: appt.startAt, endAt: appt.endAt,
    to: email, clientName: name, serviceName: type.name, clinicianName, clinicianEmail: getClinician(clinicianId)?.email, clientId,
    whenText: caymanWhen(appt.startAt), mode, locationOrLink: appt.locationOrLink,
    manageUrl: `${origin}/book/manage?preview=${PREVIEW}&id=${appt.id}`,
    portalUrl: `${origin}/portal/${portalToken(email)}`,
    intakeForms: needsIntake ? missingForms.map((f) => formShortLabel(f)) : [],
    seriesDates: isMulti ? booked.map((b) => caymanWhen(b.startAt)) : undefined,
    skippedDates: skippedWhen.length ? skippedWhen : undefined,
    events: isMulti ? booked.map((b) => ({ id: b.id, startAt: b.startAt, endAt: b.endAt })) : undefined,
  });

  // Alert the clinician: inbox entry + push to their devices (best-effort).
  const extra = booked.length > 1 ? ` (+${booked.length - 1} more)` : "";
  await notifyClinician(clinicianId, {
    type: "booking", title: "New booking",
    body: `${forChild ? `${childName} (guardian: ${name})` : name} · ${type.name}${extra}\n${caymanWhen(appt.startAt)}`,
    apptId: appt.id,
  }).catch(() => { /* non-fatal */ });

  return NextResponse.json({
    ok: true,
    appointment: { id: appt.id, startAt: appt.startAt, endAt: appt.endAt },
    intakeSent: needsIntake ? missingForms.map((f) => formShortLabel(f)) : [],
    series: isMulti ? { booked: booked.length, skipped: skippedWhen.length } : undefined,
  });
}
