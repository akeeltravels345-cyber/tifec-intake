import { NextResponse } from "next/server";
import { offerFittingOpeningsToWaitlist } from "@/lib/schedulingEmails";

export const dynamic = "force-dynamic";

// Daily "openings that fit" waitlist outreach. An external scheduler (Vercel cron)
// hits this once a day with the shared secret. For each person still only waiting
// (no live offer), it finds the earliest free slot in the next 10 days that fits
// their request and emails them a one-tap claim link (first to claim wins). Sending
// flips that person to "offered", so nobody is emailed twice until their offer
// lapses. Idempotent in practice via that status, and best-effort end to end.
// Requires CRON_SECRET (same guard as the other cron routes).
function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return key === secret;
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
  const sent = await offerFittingOpeningsToWaitlist(origin);
  return NextResponse.json({ ok: true, sent });
}
