import { NextResponse } from "next/server";
import { readPayLinkToken } from "@/lib/payLinkAuth";
import { getClient } from "@/lib/clients";
import { listSessions, getPracticeConfig } from "@/lib/billing";
import { selfPayOutstanding, uncollectedCopay } from "@/lib/billingCalc";
import { getPaysentryConfig, createSale } from "@/lib/paysentry";
import { createPayment, updatePayment } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PUBLIC — a client opens a signed pay link and taps "Pay". We verify the token,
// recompute what they currently owe (authoritative, never trust the client),
// create a hosted PaySentry payment, and return the URL to redirect them to.
// Not an authenticated namespace (like /api/book, /intake); the pay-link token
// is the authorization. No middleware change needed (/api/pay isn't blocked).

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }

  const parsed = readPayLinkToken(String(body.token ?? ""));
  if (!parsed) return NextResponse.json({ error: "This payment link is invalid or has expired. Please ask for a new one." }, { status: 401 });

  const cfg = await getPracticeConfig();
  if (!cfg.payments?.enabled) return NextResponse.json({ error: "Online payments aren't available right now." }, { status: 503 });
  const gateway = getPaysentryConfig();
  if (!gateway) return NextResponse.json({ error: "Online payments aren't set up yet." }, { status: 503 });

  const client = await getClient(parsed.clientId);
  if (!client) return NextResponse.json({ error: "We couldn't find your record." }, { status: 404 });

  // Recompute the current balance from the client's visits, oldest-first.
  const sessions = (await listSessions({ clientId: client.id }))
    .map((s) => ({ s, owed: r2(uncollectedCopay(s) + selfPayOutstanding(s)) }))
    .filter((x) => x.owed > 0)
    .sort((a, b) => a.s.dateOfService.localeCompare(b.s.dateOfService));

  const total = r2(sessions.reduce((t, x) => t + x.owed, 0));
  if (total <= 0) return NextResponse.json({ error: "There's nothing outstanding on your account." }, { status: 400 });

  const currency: "KYD" | "USD" = cfg.payments?.currency === "USD" ? "USD" : "KYD";
  const email = (client.profile?.email || client.profile?.guardian?.email || "").trim();
  const clinicianIds = [...new Set(sessions.map((x) => x.s.clinicianId).filter(Boolean))];

  // Record the pending payment first so the webhook can find it by its uuid.
  const payment = await createPayment({
    clientId: client.id,
    sessionIds: sessions.map((x) => x.s.id),
    clinicianIds,
    amount: total,
    currency,
  });

  const base = (process.env.APP_URL || new URL(req.url).origin).replace(/\/+$/, "");
  const sale = await createSale(gateway, {
    amount: total,
    currency,
    email,
    firstName: client.first,
    lastName: client.last,
    notificationUrl: `${base}/api/pay/notify/${payment.uuid}`,
    returnUrl: `${base}/pay/return?ref=${payment.id}`,
  });

  if ("error" in sale) {
    await updatePayment(payment.id, { status: "failed", resultText: sale.error });
    return NextResponse.json({ error: "We couldn't start the payment. Please try again shortly." }, { status: 502 });
  }

  await updatePayment(payment.id, { transactionId: sale.transactionId });
  return NextResponse.json({ ok: true, url: sale.consumerUrl });
}
