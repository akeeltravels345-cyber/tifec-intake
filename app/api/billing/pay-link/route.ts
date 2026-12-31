import { NextResponse } from "next/server";
import { getBillingUser, isBiller, isOwner } from "@/lib/billingRole";
import { getClient, clinicianSeesClient } from "@/lib/clients";
import { listSessions, getPracticeConfig } from "@/lib/billing";
import { selfPayOutstanding, uncollectedCopay } from "@/lib/billingCalc";
import { paysentryConfigured } from "@/lib/paysentry";
import { payLinkToken } from "@/lib/payLinkAuth";
import { sendBrandedEmail } from "@/lib/email";
import { logChange } from "@/lib/db";

export const runtime = "nodejs";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// AUTHENTICATED — a staff member sends a client a "Pay now" link by email. Under
// /api/billing (a blocked prefix) so view-as can't trigger a send. The send is a
// deliberate staff action (the human directs it), not an automatic email.
export async function POST(req: Request) {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }
  const clientId = String(body.clientId ?? "").trim();
  if (!clientId) return NextResponse.json({ error: "No client given." }, { status: 400 });

  const cfg = await getPracticeConfig();
  if (!cfg.payments?.enabled || !paysentryConfigured()) {
    return NextResponse.json({ error: "Online payments aren't enabled yet." }, { status: 400 });
  }

  const client = await getClient(clientId);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });

  // Biller / owner / admin may send for any client; a clinician only for theirs.
  const isAdmin = user.clinician.contact === "admin";
  const canAll = isBiller(user.role) || isOwner(user.role) || isAdmin;
  if (!canAll && !(await clinicianSeesClient(clientId, user.clinician.id))) {
    return NextResponse.json({ error: "You can only send a pay link to your own clients." }, { status: 403 });
  }

  const to = (client.profile?.email || client.profile?.guardian?.email || "").trim();
  if (!to) return NextResponse.json({ error: "This client has no email on file. Add one on their record first." }, { status: 400 });

  const sessions = await listSessions({ clientId });
  const total = r2(sessions.reduce((t, s) => t + uncollectedCopay(s) + selfPayOutstanding(s), 0));
  if (total <= 0) return NextResponse.json({ error: "This client has nothing outstanding." }, { status: 400 });

  const currency: "KYD" | "USD" = cfg.payments?.currency === "USD" ? "USD" : "KYD";
  const money = `${currency} ${total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const base = (process.env.APP_URL || new URL(req.url).origin).replace(/\/+$/, "");
  const url = `${base}/pay/${payLinkToken(clientId)}`;

  const result = await sendBrandedEmail(
    to,
    "Settle your balance online",
    {
      heading: "Settle your balance",
      greetingName: client.first || undefined,
      intro: "You can pay your outstanding balance securely online using the button below.",
      rows: [{ label: "Amount due", value: money }],
      buttons: [{ label: `Pay ${money}`, url }],
      note: "Your card details are processed securely by PaySentry and are never stored on our systems. This link expires in 14 days.",
      log: { kind: "payment", clientId },
    },
  );

  await logChange(user.clinician.id, `client:${clientId}`, "status", `sent a pay link for ${money}`);

  if (!result.sent) {
    return NextResponse.json({ ok: true, sent: false, reason: result.reason ?? "Email not sent (check email setup)." });
  }
  return NextResponse.json({ ok: true, sent: true });
}
