import { NextResponse } from "next/server";
import { getCurrentClinician } from "@/lib/auth";
import { sendBrandedEmail } from "@/lib/email";
import { templateLabel, type FormTemplateKey } from "@/lib/forms";
import { findClientIdByEmail, getClient } from "@/lib/clients";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Email a client one or more of this clinician's forms in a single branded
// message, each as its own secure link. Triggered only by the clinician on the
// Forms page (never automatically). The links are the same public per-form links
// the Forms page already exposes via "Copy link" — this just delivers several at
// once by email instead of copying each one by hand.
export async function POST(req: Request) {
  const me = await getCurrentClinician();
  if (!me) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }

  const email = String(body.email || "").trim();
  const clientName = String(body.clientName || "").trim();
  const requested = Array.isArray(body.forms) ? body.forms.map(String) : [];

  if (!EMAIL_RE.test(email)) return NextResponse.json({ error: "Enter a valid client email." }, { status: 400 });

  // Only forms this clinician actually offers can be sent.
  const mine = new Set<string>(me.forms || []);
  const forms = requested.filter((k) => mine.has(k)) as FormTemplateKey[];
  if (!forms.length) return NextResponse.json({ error: "Choose at least one form to send." }, { status: 400 });

  const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
  const buttons = forms.map((k) => ({ label: `Open your ${templateLabel(k)}`, url: `${origin}/intake?clinician=${me.id}&form=${k}` }));

  // Link the email to a client record so it lands in their "Emails sent" history.
  // Prefer the exact client the clinician picked from the name typeahead (checked
  // against the recipient address so it can't be pointed at an unrelated record);
  // this resolves siblings/guardians who share one email. Otherwise fall back to
  // matching the recipient address.
  let clientId: string | null = null;
  try {
    const asked = String(body.clientId || "").trim();
    if (asked) {
      const c = await getClient(asked);
      const emails = [c?.profile.email, c?.profile.guardian?.email].map((e) => (e || "").trim().toLowerCase());
      if (c && emails.includes(email.toLowerCase())) clientId = asked;
    }
    if (!clientId) clientId = await findClientIdByEmail(email);
  } catch { clientId = null; }

  const res = await sendBrandedEmail(email, "Your forms from The Institute for Essential Care", {
    heading: forms.length > 1 ? "A few forms to complete" : "A form to complete",
    greetingName: clientName ? clientName.split(/\s+/)[0] : undefined,
    intro: `${me.name} has sent you the following to complete. Each one takes a few minutes and is kept confidential:`,
    buttons,
    note: "If you have any trouble opening a form, just reply to this email.",
    replyTo: me.email ? { name: me.name, email: me.email } : undefined,
    log: { kind: "intake", clientId },
  });

  if (!res.sent) return NextResponse.json({ error: res.reason || "Could not send the email." }, { status: 502 });
  return NextResponse.json({ ok: true, count: forms.length });
}
