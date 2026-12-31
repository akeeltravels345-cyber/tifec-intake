import { NextResponse } from "next/server";
import { getPaysentryConfig, verifyNotification, parseNotification } from "@/lib/paysentry";
import { getPaymentByUuid, updatePayment } from "@/lib/payments";
import { getSession, applyClientPayment } from "@/lib/billing";
import { selfPayOutstanding, uncollectedCopay } from "@/lib/billingCalc";
import { caymanToday } from "@/lib/caymanTime";
import { notifyClinician } from "@/lib/notifications";
import { logChange } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PUBLIC webhook — PaySentry POSTs the result of a hosted payment here. We verify
// the HMAC signature (X-CG-* headers), find the pending payment by the uuid in
// the path, and on an approved result apply the money to the client's owed
// visits exactly as /api/billing/collect does. Idempotent: a payment already
// settled is never applied twice.

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export async function POST(req: Request, { params }: { params: Promise<{ uuid: string }> }) {
  const { uuid } = await params;

  const gateway = getPaysentryConfig();
  if (!gateway) return NextResponse.json({ error: "Not configured" }, { status: 503 });

  // The signature covers the RAW body — read it before parsing.
  const rawBody = await req.text();
  const ok = verifyNotification(gateway, rawBody, {
    timestamp: req.headers.get("x-cg-timestamp"),
    signature: req.headers.get("x-cg-signature"),
    merchant: req.headers.get("x-cg-merchant"),
  });
  if (!ok) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  let json: Record<string, unknown>;
  try { json = JSON.parse(rawBody) as Record<string, unknown>; } catch { return NextResponse.json({ error: "Bad payload" }, { status: 400 }); }
  const note = parseNotification(json);

  const payment = await getPaymentByUuid(uuid);
  if (!payment) return NextResponse.json({ error: "Unknown payment" }, { status: 404 });

  // Already settled — acknowledge without re-applying (duplicate / retried notice).
  if (payment.status === "paid") return NextResponse.json({ ok: true, status: "already paid" });

  if (!note.approved) {
    await updatePayment(payment.id, { status: "failed", maskedPAN: note.maskedPAN || undefined, resultText: note.resultText });
    return NextResponse.json({ ok: false, status: "declined" });
  }

  // Apply the paid amount across the owed visits, oldest-first. applyClientPayment
  // caps per visit, so we never over-collect even if the balance shrank since the
  // link was created.
  const items: { id: string; owed: number; dos: string }[] = [];
  for (const id of payment.sessionIds) {
    const s = await getSession(id);
    if (!s) continue;
    const owed = r2(uncollectedCopay(s) + selfPayOutstanding(s));
    if (owed > 0) items.push({ id, owed, dos: s.dateOfService });
  }
  items.sort((a, b) => a.dos.localeCompare(b.dos));

  const date = caymanToday();
  let remaining = payment.amount;
  let applied = 0;
  for (const it of items) {
    if (remaining <= 0) break;
    const take = Math.min(it.owed, remaining);
    const got = await applyClientPayment(it.id, take, date);
    applied = r2(applied + got);
    remaining = r2(remaining - take);
  }

  await updatePayment(payment.id, { status: "paid", maskedPAN: note.maskedPAN || undefined, appliedAmount: applied });

  // Audit + notify the clinicians whose clients just paid. No PHI in the body.
  try {
    await logChange(payment.clinicianIds[0] ?? "system", `client:${payment.clientId}`, "status", `received an online payment of ${applied.toFixed(2)} via PaySentry`);
    const body = `A client paid ${payment.currency} ${applied.toFixed(2)} online. The balance has been updated.`;
    for (const cid of payment.clinicianIds) {
      await notifyClinician(cid, { type: "alert", title: "Online payment received", body, url: `/billing/clients/${payment.clientId}` });
    }
  } catch (err) {
    console.error("pay notify post-process failed:", err);
  }

  return NextResponse.json({ ok: true, status: "paid", applied });
}
