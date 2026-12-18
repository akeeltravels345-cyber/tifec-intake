import { NextResponse } from "next/server";
import { clientsWithBirthdayToday, sendBirthdayGreeting, birthdayGreetingsEnabled } from "@/lib/birthdays";

export const dynamic = "force-dynamic";

// Daily birthday greetings. An external scheduler (Vercel Cron) hits this once a
// day with the shared secret. Sending is GATED behind BIRTHDAY_GREETINGS_ENABLED
// so the practice arms it deliberately; until then this is a safe dry run that
// just reports how many greetings it WOULD send today. Requires CRON_SECRET.
function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return key === secret;
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const list = await clientsWithBirthdayToday();
  if (!birthdayGreetingsEnabled()) {
    return NextResponse.json({ ok: true, armed: false, wouldSend: list.length });
  }
  let sent = 0, failed = 0;
  for (const c of list) {
    try { (await sendBirthdayGreeting(c.email, c.first, c.clinicianId, c.id)) ? sent++ : failed++; }
    catch { failed++; }
  }
  return NextResponse.json({ ok: true, armed: true, total: list.length, sent, failed });
}
