// Shared client notices for a moved appointment, so the client Manage page and
// a staff drag-reschedule send exactly the same branded email + calendar update.
import { sendBrandedEmail } from "./email";
import { appointmentInvite } from "./ical";
import { caymanWhen } from "./caymanTime";
import { type Appointment, listAppointmentTypes, listWaitlist, setWaitlistStatus } from "./scheduling";
import { getClinician, isPublicBookable, CLINICIANS } from "./clinicians";
import { matchingWaiters, createOfferForSlot, expireStaleOffers, lastAutoOfferByEntry, listOffers } from "./waitlistOffers";
import { findWaitlistOpenings } from "./waitlistOpenings";

const firstNameOf = (full: string) => full.trim().split(/\s+/)[0] || undefined;
const organizerEmail = () => process.env.SMTP_FROM || process.env.SMTP_USER || undefined;

export interface RescheduleNotice {
  to: string; clientName: string; serviceName: string; clinicianName: string; clinicianEmail?: string;
  id: string; startAt: string; endAt: string; location?: string; clientId?: string | null;
}

/** Email the client that their appointment moved, with an updated calendar
 *  invite. Best-effort; never throws. */
export async function notifyClientReschedule(a: RescheduleNotice): Promise<void> {
  if (!a.to) return;
  const ics = appointmentInvite({
    id: a.id, startAt: a.startAt, endAt: a.endAt, serviceName: a.serviceName, clinicianName: a.clinicianName,
    location: a.location, clientName: a.clientName, clientEmail: a.to, organizerEmail: organizerEmail(), method: "REQUEST",
  });
  try {
    await sendBrandedEmail(a.to, "Your appointment has been rescheduled", {
      heading: "Your appointment has moved",
      greetingName: firstNameOf(a.clientName),
      intro: "Here are the new details:",
      rows: [
        { label: "Service", value: a.serviceName },
        { label: "Clinician", value: a.clinicianName },
        { label: "New time", value: caymanWhen(a.startAt) },
      ],
      outro: "Need to change it again? Manage your booking from the link in your original confirmation, or reply to this email. We look forward to seeing you.",
      replyTo: a.clinicianEmail ? { name: a.clinicianName, email: a.clinicianEmail } : undefined,
      log: { kind: "reschedule", clientId: a.clientId },
    }, { content: ics, method: "REQUEST", filename: "appointment.ics" });
  } catch { /* never block the change on email */ }
}

/** A friendly reminder to the CLIENT so they don't miss the visit: `when`
 *  "tomorrow" (day before) or "today" (morning of). Replies go to the booking
 *  clinician. Best-effort; never throws. */
export async function sendClientAppointmentReminder(a: {
  to: string; clientName: string; serviceName: string; clinicianId: string;
  id: string; startAt: string; mode: string; locationOrLink: string; origin: string;
  when: "today" | "tomorrow"; clientId?: string | null;
}): Promise<void> {
  if (!a.to) return;
  const clin = getClinician(a.clinicianId);
  const clinicianName = clin?.name || "your clinician";
  const base = a.origin.replace(/\/$/, "");
  const isLink = /^https?:\/\//.test(a.locationOrLink || "");
  const location = a.mode === "virtual" ? (isLink ? "Online (video)" : "Online") : (a.locationOrLink || "The Institute for Essential Care");
  const today = a.when === "today";
  const buttons: { label: string; url: string }[] = [];
  if (a.mode === "virtual" && isLink) buttons.push({ label: "Join the video call", url: a.locationOrLink });
  buttons.push({ label: "Manage or cancel your booking", url: `${base}/book/manage?preview=peek&id=${a.id}` });
  try {
    await sendBrandedEmail(a.to, today ? "Reminder: your appointment is today" : "Reminder: your appointment is tomorrow", {
      heading: today ? "See you today" : "See you tomorrow",
      greetingName: firstNameOf(a.clientName),
      intro: today ? "Just a reminder that we're looking forward to seeing you today:" : "A friendly reminder of your upcoming appointment with us:",
      rows: [
        { label: "Service", value: a.serviceName },
        { label: "Clinician", value: clinicianName },
        { label: "When", value: caymanWhen(a.startAt) },
        { label: a.mode === "virtual" ? "Link" : "Where", value: location },
      ],
      buttons,
      outro: today
        ? (a.mode === "virtual" ? "You can join using the link above a few minutes before your time. Reply to this email if anything comes up." : "Please arrive a few minutes early. Reply to this email if anything comes up.")
        : "If you can no longer make it, please let us know as soon as possible so we can offer the time to someone else. Reply to this email with any questions.",
      replyTo: clin?.email ? { name: clinicianName, email: clin.email } : undefined,
      log: { kind: "reminder", clientId: a.clientId },
    });
  } catch { /* a reminder must never throw */ }
}

/** Clinician-initiated: "I can't keep this appointment — please rebook." Cancels
 *  on the clinician's side; this email apologises and gives the client a link to
 *  choose a new time with the same clinician. Best-effort; never throws. */
export async function notifyClientRebook(a: {
  to: string; clientName: string; serviceName: string; clinicianName: string;
  clinicianId: string; typeId?: string | null; origin: string; wasStartAt: string; message?: string; clientId?: string | null;
}): Promise<void> {
  if (!a.to) return;
  // Include the service type so the booking page opens straight on the date/time
  // picker for the right clinician + service (BookingFlow jumps to "time").
  const q = new URLSearchParams({ clinician: a.clinicianId });
  if (a.typeId) q.set("type", a.typeId);
  const bookUrl = `${a.origin.replace(/\/$/, "")}/book?${q.toString()}`;
  const intro = a.message?.trim()
    || `I'm so sorry, but I'm no longer able to keep our upcoming ${a.serviceName} appointment. I'd really like to find another time that works for you.`;
  try {
    await sendBrandedEmail(a.to, "About your upcoming appointment", {
      heading: "A change to your appointment",
      greetingName: firstNameOf(a.clientName),
      intro,
      rows: [
        { label: "Service", value: a.serviceName },
        { label: "Clinician", value: a.clinicianName },
        { label: "Was", value: caymanWhen(a.wasStartAt) },
      ],
      buttons: [{ label: "Choose a new time", url: bookUrl }],
      outro: "Please pick a new time that suits you, or reply to this email and we'll be glad to help. Apologies again for the inconvenience.",
      replyTo: (() => { const e = getClinician(a.clinicianId)?.email; return e ? { name: a.clinicianName, email: e } : undefined; })(),
      log: { kind: "cancel", clientId: a.clientId },
    });
  } catch { /* never block the cancellation on email */ }
}

/** A cancellation just freed this slot. Offer it to every matching waitlisted
 *  client at once, each with a personal one-tap claim link (first to confirm
 *  wins). Best-effort: never throws, and does nothing if nobody's waiting or the
 *  offers table isn't migrated yet. Returns how many clients were notified. */
export async function offerFreedSlotToWaitlist(a: Appointment, origin: string): Promise<number> {
  try {
    // Only future, real appointments are worth re-offering.
    if (a.kind !== "appointment" || Date.parse(a.startAt) <= Date.now()) return 0;
    // Never offer a non-public clinician's slot to the public waitlist (e.g. Nick,
    // a practicum/trainee bookable only via a private link).
    const freedClin = getClinician(a.clinicianId);
    if (!freedClin || !isPublicBookable(freedClin)) return 0;
    // Release anyone frozen in "offered" by an earlier, now-lapsed offer so they
    // are eligible for this freed slot too.
    await expireStaleOffers().catch(() => {});
    const matched = await matchingWaiters(a.clinicianId, a.typeId);
    if (!matched.length) return 0;
    const made = await createOfferForSlot(a, matched);
    if (!made) return 0;

    const type = a.typeId ? (await listAppointmentTypes()).find((t) => t.id === a.typeId) : null;
    const serviceName = type?.name || "an appointment";
    const clinician = getClinician(a.clinicianId);
    const clinicianName = clinician?.name || "your clinician";
    const whenText = caymanWhen(a.startAt);
    const base = origin.replace(/\/$/, "");

    let sent = 0;
    for (const { entryId, token } of made.tokens) {
      const entry = matched.find((m) => m.id === entryId);
      if (!entry) continue;
      const claimUrl = `${base}/waitlist/claim/${token}`;
      try {
        await sendBrandedEmail(entry.email, "A spot just opened up", {
          heading: "A spot just opened 🎉",
          greetingName: firstNameOf(entry.name),
          intro: `Good news, a time for ${serviceName} with ${clinicianName} just became available. You're on our waitlist, so we wanted to offer it to you first:`,
          rows: [
            { label: "Service", value: serviceName },
            { label: "Clinician", value: clinicianName },
            { label: "When", value: whenText },
          ],
          buttons: [{ label: "Claim this time", url: claimUrl }],
          note: "This time is open to everyone on the waitlist, so it goes to whoever claims it first. If it's already taken when you tap through, you'll stay on the list for the next opening.",
          outro: "If this time doesn't suit you, no action is needed and you'll keep your place on the waitlist.",
          replyTo: clinician?.email ? { name: clinicianName, email: clinician.email } : undefined,
          log: { kind: "waitlist" },
        });
        await setWaitlistStatus(entryId, "offered");
        sent++;
      } catch { /* skip a single failed send */ }
    }
    return sent;
  } catch { return 0; }
}

/** Daily "openings that fit" outreach. For each person still only *waiting* (no
 *  live offer) with an email, find the earliest free slot in the next 10 days that
 *  fits their request — same rules as the public booking page, via
 *  findWaitlistOpenings — and email them a personal one-tap claim link. Reuses the
 *  same offer machinery as the cancellation auto-fill: the slot is re-checked at
 *  claim time and the first to claim wins. Emailing flips the person to "offered",
 *  so nobody is emailed twice until that offer lapses (expireStaleOffers releases
 *  them once the offered time has passed). Only publicly-bookable, non-test
 *  clinicians are ever suggested. Best-effort; never throws. Returns how many
 *  clients were emailed. */
export async function offerFittingOpeningsToWaitlist(origin: string): Promise<number> {
  try {
    // Release anyone frozen in "offered" by a now-lapsed offer so they're eligible.
    await expireStaleOffers().catch(() => {});
    const bookableIds = CLINICIANS.filter((c) => isPublicBookable(c) && !c.test).map((c) => c.id);
    const [all, types, offers] = await Promise.all([listWaitlist(false), listAppointmentTypes(), listOffers().catch(() => [])]);
    // Eligible = anyone on the list with an email who is NOT currently holding a
    // LIVE claim link (an open offer whose time hasn't passed). This deliberately
    // includes people stuck at "offered" by a stale/lapsed offer or an old manual
    // "contacted" note, so a long-waiter never sits here uncontacted. Passing the
    // whole eligible set to the matcher keeps slot allocation fair (longest-wait
    // first, one distinct slot each); emailing someone gives them a fresh live
    // offer, so the next run skips them (no double send).
    const nowIso = new Date().toISOString();
    const live = new Set<string>();
    for (const o of offers) if (o.status === "open" && o.expiresAt > nowIso) for (const id of o.notifiedEntryIds) live.add(id);
    const eligible = all.filter((e) => !!e.email && !live.has(e.id));
    if (!eligible.length) return 0;
    const openings = await findWaitlistOpenings(eligible, types, bookableIds).catch(() => []);
    if (!openings.length) return 0;

    const base = origin.replace(/\/$/, "");
    let sent = 0;
    for (const o of openings) {
      const entry = eligible.find((e) => e.id === o.entryId);
      if (!entry || !entry.email) continue;
      const type = entry.typeId ? types.find((t) => t.id === entry.typeId) : null;
      if (!type) continue; // need a sized service to build the slot
      const endAt = new Date(Date.parse(o.startAt) + type.durationMin * 60000).toISOString();
      const made = await createOfferForSlot(
        { clinicianId: o.clinicianId, typeId: type.id, startAt: o.startAt, endAt, mode: type.mode, locationOrLink: "" },
        [{ id: entry.id }],
      );
      if (!made) continue;
      const clinician = getClinician(o.clinicianId);
      const clinicianName = clinician?.name || "your clinician";
      const claimUrl = `${base}/waitlist/claim/${made.tokens[0].token}`;
      try {
        await sendBrandedEmail(entry.email, "A time that fits your waitlist request is open", {
          heading: "A time that fits just opened \u{1F389}",
          greetingName: firstNameOf(entry.name),
          intro: `You're on our waitlist for ${type.name} with ${clinicianName}. A time that matches your request is available, so we wanted to offer it to you first:`,
          rows: [
            { label: "Service", value: type.name },
            { label: "Clinician", value: clinicianName },
            { label: "When", value: caymanWhen(o.startAt) },
          ],
          buttons: [{ label: "Claim this time", url: claimUrl }],
          note: "This time is open to everyone on the waitlist, so it goes to whoever claims it first. If it's already taken when you tap through, you'll stay on the list for the next opening.",
          outro: "If this time doesn't suit you, no action is needed and you'll keep your place on the waitlist.",
          replyTo: clinician?.email ? { name: clinicianName, email: clinician.email } : undefined,
          log: { kind: "waitlist" },
        });
        await setWaitlistStatus(entry.id, "offered");
        sent++;
      } catch { /* skip a single failed send */ }
    }
    return sent;
  } catch { return 0; }
}

export interface NewYearInviteRow {
  name: string; email: string; service: string; clinician: string;
  waitingDays: number; status: string; lastEmailedDaysAgo: number | null;
}
export interface NewYearInviteResult {
  dryRun: boolean; include: "waiting" | "all"; sent: number;
  toSend: NewYearInviteRow[]; alsoOnList: NewYearInviteRow[];
}

/** One-off "new year, would you like to schedule?" nudge for people on the
 *  waitlist. This is NOT the openings cron: it carries no specific slot, just a
 *  warm note and a booking link (prefilled to their service/clinician when known),
 *  for people who have been waiting a while with nothing booked.
 *
 *  include "waiting" (default) targets only people still plainly waiting (not those
 *  with a live offer who were just contacted); "all" also includes the offered ones
 *  (use when the longest-waiters you want were just auto-offered and you still want
 *  to reach them). dryRun sends nothing and returns exactly who would be emailed
 *  plus everyone else on the list, so staff can preview before it goes out.
 *  Best-effort; never throws. */
export async function sendNewYearWaitlistInvite(
  origin: string,
  opts: { dryRun?: boolean; include?: "waiting" | "all" } = {},
): Promise<NewYearInviteResult> {
  const include = opts.include === "all" ? "all" : "waiting";
  const base = origin.replace(/\/$/, "");
  const [all, types, lastOffer] = await Promise.all([listWaitlist(false), listAppointmentTypes(), lastAutoOfferByEntry().catch(() => ({} as Record<string, string>))]);
  const dayMs = 86400e3;
  const now = Date.now();
  const active = all.filter((e) => (e.status === "waiting" || e.status === "offered") && !!e.email);
  const decorate = (e: (typeof active)[number]) => {
    const t = e.typeId ? types.find((x) => x.id === e.typeId) : null;
    const last = lastOffer[e.id];
    return {
      entry: e,
      row: {
        name: e.name, email: e.email as string,
        service: t?.name || "", clinician: e.clinicianId ? (getClinician(e.clinicianId)?.name || "") : "",
        waitingDays: Math.max(0, Math.floor((now - Date.parse(e.createdAt)) / dayMs)),
        status: e.status,
        lastEmailedDaysAgo: last ? Math.max(0, Math.floor((now - Date.parse(last)) / dayMs)) : null,
      } as NewYearInviteRow,
    };
  };
  const decorated = active.map(decorate).sort((a, b) => b.row.waitingDays - a.row.waitingDays);
  const targetThis = (status: string) => (include === "all" ? true : status === "waiting");
  const toSend = decorated.filter((d) => targetThis(d.row.status));
  const alsoOnList = decorated.filter((d) => !targetThis(d.row.status));

  if (opts.dryRun) {
    return { dryRun: true, include, sent: 0, toSend: toSend.map((d) => d.row), alsoOnList: alsoOnList.map((d) => d.row) };
  }

  let sent = 0;
  for (const { entry: e, row } of toSend) {
    const q = new URLSearchParams();
    if (e.clinicianId) q.set("clinician", e.clinicianId);
    if (e.typeId) q.set("type", e.typeId);
    const bookUrl = q.toString() ? `${base}/book?${q.toString()}` : `${base}/book`;
    const clinician = e.clinicianId ? getClinician(e.clinicianId) : undefined;
    const serviceBit = row.service ? ` for ${row.service}${row.clinician ? ` with ${row.clinician}` : ""}` : "";
    try {
      await sendBrandedEmail(e.email as string, "A fresh start for the new year?", {
        heading: "A fresh start for the new year",
        greetingName: firstNameOf(e.name),
        intro: `Happy New Year from all of us at The Institute for Essential Care. You're on our waitlist${serviceBit}, and with the new year here we'd love to help you get booked in.`,
        buttons: [{ label: "Book a time", url: bookUrl }],
        note: "If now isn't the right moment, there's nothing you need to do and you'll keep your place on the waitlist.",
        outro: "Or just reply to this email and we'll be glad to help find a time that suits you.",
        replyTo: clinician?.email ? { name: clinician.name, email: clinician.email } : undefined,
        log: { kind: "waitlist" },
      });
      sent++;
    } catch { /* skip a single failed send */ }
  }
  return { dryRun: false, include, sent, toSend: toSend.map((d) => d.row), alsoOnList: alsoOnList.map((d) => d.row) };
}
