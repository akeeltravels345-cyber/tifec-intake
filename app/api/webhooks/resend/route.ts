// Resend delivery webhook. Resend calls this on every email event; we act on hard
// bounces and spam complaints for CLIENT emails: flag the address (so the calendar
// shows the bounced confirmation/reminder) and alert the client's own clinician to
// fix it. Everything else is acknowledged and ignored.
//
// Public endpoint (not in middleware's authenticated namespaces) — it is instead
// authenticated by the Svix signature Resend sends, verified against
// RESEND_WEBHOOK_SECRET (the "whsec_..." signing secret from the Resend dashboard).
//
// Setup (one time, in the Resend dashboard → Webhooks):
//   1. Add endpoint  https://<your-app>/api/webhooks/resend
//   2. Subscribe to  email.bounced  and  email.complained
//   3. Copy the signing secret into the RESEND_WEBHOOK_SECRET env var
//   4. Turn OFF Resend's own "email me about bounces" so they stop reaching you.

import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { recordBounce } from "@/lib/emailBounces";
import { findClientIdByEmail, notifyClientEmailProblem } from "@/lib/clients";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Svix signature check (the scheme Resend uses). Returns true only for a genuine,
// in-window, correctly-signed delivery.
function verify(secret: string, body: string, headers: Headers): boolean {
  const id = headers.get("svix-id");
  const ts = headers.get("svix-timestamp");
  const sigHeader = headers.get("svix-signature");
  if (!id || !ts || !sigHeader) return false;
  // Reject stale deliveries (replay guard): 5-minute tolerance.
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) return false;
  const key = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let expected: string;
  try {
    expected = crypto.createHmac("sha256", Buffer.from(key, "base64")).update(`${id}.${ts}.${body}`).digest("base64");
  } catch { return false; }
  const expBuf = Buffer.from(expected);
  // Header is space-separated "v1,<sig>" entries; any match (timing-safe) passes.
  for (const part of sigHeader.split(" ")) {
    const sig = part.includes(",") ? part.split(",")[1] : part;
    const sigBuf = Buffer.from(sig);
    if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) return true;
  }
  return false;
}

export async function POST(req: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "webhook not configured" }, { status: 503 });

  const body = await req.text();
  if (!verify(secret, body, req.headers)) return NextResponse.json({ error: "bad signature" }, { status: 401 });

  let evt: { type?: string; data?: { to?: string[] | string; bounce?: { message?: string; subType?: string; type?: string } } };
  try { evt = JSON.parse(body); } catch { return NextResponse.json({ ok: true }); }

  const type = evt.type || "";
  const kind: "bounce" | "complaint" | null =
    type === "email.bounced" ? "bounce" : type === "email.complained" ? "complaint" : null;
  if (!kind) return NextResponse.json({ ok: true }); // delivered/opened/etc — ignore

  const to = evt.data?.to;
  const recipients = (Array.isArray(to) ? to : to ? [to] : []).filter(Boolean);
  const reason = kind === "complaint"
    ? "marked as spam"
    : (evt.data?.bounce?.message || evt.data?.bounce?.subType || "address rejected the message");

  for (const addr of recipients) {
    try {
      await recordBounce(addr, reason, kind);
      const clientId = await findClientIdByEmail(addr);
      if (clientId) await notifyClientEmailProblem(clientId, { reason, bounced: true });
    } catch { /* keep going; one bad recipient must not drop the rest */ }
  }
  return NextResponse.json({ ok: true });
}
