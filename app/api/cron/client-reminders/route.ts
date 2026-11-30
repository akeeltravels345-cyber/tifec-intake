import { NextResponse } from "next/server";
import { listAppointments, listAppointmentTypes } from "@/lib/scheduling";
import { sendClientAppointmentReminder } from "@/lib/schedulingEmails";
import { caymanToday } from "@/lib/caymanTime";

export const dynamic = "force-dynamic";

// Day-before appointment reminders for CLIENTS, so they don't miss their visit.
// An external scheduler (Vercel Cron) hits this once a day with the shared
// secret; it emails every client whose appointment falls on the NEXT Cayman
// calendar day. Running once daily is the dedupe: each appointment lands in the
// "tomorrow" window on exactly one run. Group sessions remind every attendee.
// Requires CRON_SECRET.
function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return key === secret;
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const now = Date.now();
  const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
  const targetDay = caymanToday(new Date(now + 24 * 3600 * 1000)); // tomorrow, Cayman

  const from = new Date(now).toISOString();
  const to = new Date(now + 3 * 86400000).toISOString();
  const [appts, types] = await Promise.all([listAppointments({ from, to }), listAppointmentTypes()]);
  const typeName = (id: string | null) => types.find((t) => t.id === id)?.name || "your appointment";

  let sent = 0, skipped = 0;
  for (const a of appts) {
    if (a.kind !== "appointment" || a.status === "cancelled") { skipped++; continue; }
    if (Date.parse(a.startAt) <= now) { skipped++; continue; }
    if (caymanToday(new Date(a.startAt)) !== targetDay) { skipped++; continue; }

    // 1:1 reminds the client; a group session (PEERS) reminds each attendee.
    const recipients = (a.capacity > 1 && a.attendees.length)
      ? a.attendees.filter((x) => x.email).map((x) => ({ email: x.email, name: x.name }))
      : (a.clientEmail ? [{ email: a.clientEmail, name: a.clientName }] : []);
    if (recipients.length === 0) { skipped++; continue; }

    for (const r of recipients) {
      await sendClientAppointmentReminder({
        to: r.email, clientName: r.name, serviceName: typeName(a.typeId), clinicianId: a.clinicianId,
        id: a.id, startAt: a.startAt, mode: a.mode, locationOrLink: a.locationOrLink, origin,
      });
      sent++;
    }
  }

  return NextResponse.json({ ok: true, sent, skipped, forDate: targetDay });
}
