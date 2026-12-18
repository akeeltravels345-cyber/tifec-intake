import { NextResponse } from "next/server";
import { listAppointments, listAppointmentTypes } from "@/lib/scheduling";
import { sendClientAppointmentReminder } from "@/lib/schedulingEmails";
import { caymanToday } from "@/lib/caymanTime";

export const dynamic = "force-dynamic";

// Client appointment reminders, so they don't miss their visit. Two passes,
// each a separate daily cron (see vercel.json):
//   ?mode=before -> appointments on the NEXT Cayman day  ("see you tomorrow")
//   ?mode=of     -> appointments LATER TODAY (Cayman)     ("see you today")
// Running each pass once a day is the dedupe: a given appointment matches each
// mode on exactly one run, so it gets at most one "tomorrow" and one "today"
// email. Group sessions remind every attendee. Requires CRON_SECRET.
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
  const mode = new URL(req.url).searchParams.get("mode") === "of" ? "of" : "before";
  const when: "today" | "tomorrow" = mode === "of" ? "today" : "tomorrow";
  const targetDay = mode === "of" ? caymanToday(new Date(now)) : caymanToday(new Date(now + 24 * 3600 * 1000));

  const from = new Date(now).toISOString();
  const to = new Date(now + 3 * 86400000).toISOString();
  const [appts, types] = await Promise.all([listAppointments({ from, to }), listAppointmentTypes()]);
  const typeName = (id: string | null) => types.find((t) => t.id === id)?.name || "your appointment";

  let sent = 0, skipped = 0;
  for (const a of appts) {
    if (a.kind !== "appointment" || a.status === "cancelled") { skipped++; continue; }
    if (Date.parse(a.startAt) <= now) { skipped++; continue; } // already started / passed
    if (caymanToday(new Date(a.startAt)) !== targetDay) { skipped++; continue; }

    const recipients = (a.capacity > 1 && a.attendees.length)
      ? a.attendees.filter((x) => x.email).map((x) => ({ email: x.email, name: x.name, clientId: null as string | null }))
      : (a.clientEmail ? [{ email: a.clientEmail, name: a.clientName, clientId: a.clientId }] : []);
    if (recipients.length === 0) { skipped++; continue; }

    for (const r of recipients) {
      await sendClientAppointmentReminder({
        to: r.email, clientName: r.name, serviceName: typeName(a.typeId), clinicianId: a.clinicianId,
        id: a.id, startAt: a.startAt, mode: a.mode, locationOrLink: a.locationOrLink, origin, when, clientId: r.clientId,
      });
      sent++;
    }
  }

  return NextResponse.json({ ok: true, mode, when, forDate: targetDay, sent, skipped });
}
