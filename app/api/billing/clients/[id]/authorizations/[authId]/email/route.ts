import { NextResponse } from "next/server";
import { caymanToday } from "@/lib/caymanTime";
import { getBillingUser, isBiller, isOwner, billingRoleOf } from "@/lib/billingRole";
import { getClient, clinicianSeesClient, updateClient, recordSentEmail, type ClientDocument } from "@/lib/clients";
import { CLINICIANS } from "@/lib/clinicians";
import { getPracticeConfig } from "@/lib/billing";
import { getAuthorization, canUseAuthorizations, AUTH_HSA_EMAIL_ENABLED } from "@/lib/authorizations";
import { referralPdf } from "@/lib/authorizations/referralPdf";
import { roiPdf } from "@/lib/authorizations/roiPdf";
import { authFormPdf } from "@/lib/authorizations/authFormPdf";
import { defaultAuthMessage, sendAuthPacketEmail, type AuthPacketAttachment } from "@/lib/email";
import { saveDocFile } from "@/lib/clientDocs";
import { randomId } from "@/lib/crypto";
import { logChange } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_HSA_EMAIL = "behaviouralhealth@hsa.ky";

// Load the client + authorization, check access, and resolve who the packet goes
// to (HSA Behavioural Health) and who replies come back to (the sender, then the
// biller, then the practice inbox).
async function load(id: string, authId: string) {
  const user = await getBillingUser();
  if (!user) return { error: NextResponse.json({ error: "Not signed in." }, { status: 401 }) };

  const client = await getClient(id);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  const seesAll = isBiller(user.role) || isOwner(user.role);
  if (!seesAll && !(await clinicianSeesClient(id, user.clinician.id)))
    return { error: NextResponse.json({ error: "Not allowed." }, { status: 403 }) };

  const auth = await getAuthorization(authId);
  if (!auth || auth.clientId !== id) return { error: NextResponse.json({ error: "Authorization not found." }, { status: 404 }) };

  const cfg = await getPracticeConfig();
  const prov = cfg.provider ?? {};
  const to = (prov.hsaAuthEmail || DEFAULT_HSA_EMAIL).trim();

  // Replies (HSA queries about the authorization) go to the clinician who owns it,
  // then the biller, then the practice inbox.
  const biller = CLINICIANS.find((c) => billingRoleOf(c) === "biller" && c.email);
  const replyToEmail = user.clinician.email || biller?.email || prov.email || "";
  const replyToName = user.clinician.name || biller?.name || "";

  const patientName = `${client.last}, ${client.first}`;
  const memberId = auth.authForm?.fields?.memberId || client.profile.insurance?.memberId || "";
  const subject = `Authorization request — ${patientName}${memberId ? ` (member ${memberId})` : ""}`;

  return {
    user, client, auth, prov, to, replyToEmail, replyToName, patientName, memberId, subject,
    practiceName: prov.practiceName || "The Institute for Essential Care",
  };
}

// Preview: recipient, default subject + cover note, and what will be attached.
// Nothing is generated or sent here.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; authId: string }> }) {
  if (!AUTH_HSA_EMAIL_ENABLED) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const { id, authId } = await params;
  const r = await load(id, authId);
  if ("error" in r) return r.error;
  if (!canUseAuthorizations(r.user.role)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({
    ok: true,
    to: r.to,
    hasEmail: Boolean(r.to),
    subject: r.subject,
    message: defaultAuthMessage(r.patientName, r.memberId || undefined),
    replyTo: r.replyToEmail,
    replyToName: r.replyToName,
    attachments: ["HSA Referral", "Release of Information", "HSA Authorization"],
    patientName: r.patientName,
  });
}

// Send: generate the three PDFs, email them to HSA, store the packet in the
// client's Documents, and record the send on the client record. Side effects
// happen only on a successful send.
export async function POST(req: Request, { params }: { params: Promise<{ id: string; authId: string }> }) {
  if (!AUTH_HSA_EMAIL_ENABLED) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const { id, authId } = await params;
  const r = await load(id, authId);
  if ("error" in r) return r.error;
  if (!canUseAuthorizations(r.user.role)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const { user, client, auth, prov, to, replyToEmail, replyToName, patientName, memberId, subject: defSubject, practiceName } = r;

  if (!to) return NextResponse.json({ error: "No HSA email is set. Add one in Setup first." }, { status: 400 });

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* defaults */ }
  const subject = typeof body.subject === "string" && body.subject.trim() ? body.subject.trim() : defSubject;
  const message = typeof body.message === "string" && body.message.trim() ? body.message : defaultAuthMessage(patientName, memberId || undefined);

  // Build the three PDFs from the SAVED record.
  const safe = `${client.last}, ${client.first}`.replace(/[^\w ,.-]/g, "").trim();
  const [refBytes, roiBytes, authBytes] = await Promise.all([
    referralPdf(auth.referral),
    roiPdf(auth.roi ?? {}),
    authFormPdf(auth.authForm ?? { checks: {}, fields: {} }),
  ]);
  const attachments: AuthPacketAttachment[] = [
    { filename: `HSA Referral - ${safe}.pdf`, pdf: refBytes },
    { filename: `Release of Information - ${safe}.pdf`, pdf: roiBytes },
    { filename: `HSA Authorization - ${safe}.pdf`, pdf: authBytes },
  ];

  const result = await sendAuthPacketEmail({
    to, patientName, practiceName, memberId: memberId || undefined,
    subject, message, replyToName, replyToEmail: replyToEmail || undefined,
    practice: {
      addressLines: [prov.addressLine1, prov.addressLine2, [prov.city, prov.region, prov.postal].filter(Boolean).join(" ")].filter(Boolean) as string[],
      phone: prov.phone, email: prov.email, website: prov.website,
    },
    attachments,
  });

  // Truthful paper trail whether or not it sent.
  await recordSentEmail(id, {
    kind: "authorization", to, subject,
    byId: user.clinician.id, byName: user.clinician.name,
    ok: result.sent, reason: result.sent ? undefined : result.reason,
  });

  if (!result.sent) {
    return NextResponse.json({ ok: false, error: result.reason || "Could not send the authorization." }, { status: 502 });
  }

  // Store the exact packet that went out in the client's Documents (one combined
  // record per PDF), so Documents mirrors what HSA received.
  const today = caymanToday();
  const newDocs: ClientDocument[] = [];
  for (const a of attachments) {
    const bytes = Buffer.from(a.pdf);
    const docId = randomId();
    const name = a.filename.replace(/\.pdf$/i, "");
    await saveDocFile(docId, id, bytes.toString("base64"), "application/pdf", bytes.length, a.filename);
    newDocs.push({ id: docId, name, kind: "authorization", stored: true, mime: "application/pdf", size: bytes.length, addedAt: today });
  }
  const documents = [...(client.profile.documents ?? []), ...newDocs];
  await updateClient(id, client.insurerId, { ...client.profile, documents });

  await logChange(user.clinician.id, `client:${id}`, "status", `emailed the HSA authorization packet (referral, ROI, authorization) to ${to} and stored it in documents`);
  return NextResponse.json({ ok: true, sent: true, to, subject });
}
