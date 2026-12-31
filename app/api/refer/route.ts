import { NextResponse } from "next/server";
import { randomId } from "@/lib/crypto";
import { saveDocFile } from "@/lib/clientDocs";
import { createReferralSubmission, type ReferralAttachment } from "@/lib/referralInbox";
import { CLINICIANS, isBookableClinician } from "@/lib/clinicians";
import { billingRoleOf } from "@/lib/billingRole";
import { notifyClinician } from "@/lib/notifications";
import { sendClientEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

// PUBLIC endpoint — an outside party submits a patient referral at /refer. Not in
// middleware's authenticated namespaces (like /api/book and intake submit). The
// submission lands PENDING in the referral inbox; the owner reviews and accepts.

const clean = (v: unknown, cap = 400) => String(v ?? "").trim().slice(0, cap);
const MAX_FILES = 5;
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB each
const ALLOWED = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/msword", // .doc
]);

export async function POST(req: Request) {
  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }

  // Honeypot: a hidden field real users never fill. A bot that fills it is
  // silently accepted (200) but nothing is stored, so it can't tell it failed.
  if (clean(form.get("company"), 100)) return NextResponse.json({ ok: true });

  const referrerName = clean(form.get("referrerName"), 120);
  const referrerEmail = clean(form.get("referrerEmail"), 160);
  const patientFirst = clean(form.get("patientFirst"), 80);
  const patientLast = clean(form.get("patientLast"), 80);
  const reason = clean(form.get("reason"), 2000);

  if (!referrerName || !referrerEmail) return NextResponse.json({ error: "Your name and email are required." }, { status: 400 });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(referrerEmail)) return NextResponse.json({ error: "Please enter a valid email." }, { status: 400 });
  if (!patientFirst || !patientLast) return NextResponse.json({ error: "The patient's first and last name are required." }, { status: 400 });

  // Optional "refer to a specific clinician" — only honour a real, bookable id.
  const requested = clean(form.get("requestedClinicianId"), 64);
  const requestedClinicianId = requested && CLINICIANS.some((c) => c.id === requested && isBookableClinician(c)) ? requested : undefined;

  // Collect + validate attachments before persisting anything.
  const rawFiles = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (rawFiles.length > MAX_FILES) return NextResponse.json({ error: `Please attach at most ${MAX_FILES} files.` }, { status: 400 });
  const staged: { docId: string; base64: string; mime: string; size: number; name: string }[] = [];
  for (const f of rawFiles) {
    if (f.size > MAX_BYTES) return NextResponse.json({ error: `"${f.name}" is too large (max 10 MB).` }, { status: 400 });
    const mime = f.type || "application/octet-stream";
    if (!ALLOWED.has(mime)) return NextResponse.json({ error: `"${f.name}" is not an accepted file type (PDF, JPG, PNG, or Word).` }, { status: 400 });
    const base64 = Buffer.from(await f.arrayBuffer()).toString("base64");
    staged.push({ docId: randomId(), base64, mime, size: f.size, name: clean(f.name, 200) || "attachment" });
  }

  const attachments: ReferralAttachment[] = staged.map((s) => ({ docId: s.docId, name: s.name, mime: s.mime, size: s.size }));

  let sub;
  try {
    sub = await createReferralSubmission({
      referrer: {
        name: referrerName,
        org: clean(form.get("referrerOrg"), 160) || undefined,
        email: referrerEmail,
        phone: clean(form.get("referrerPhone"), 60) || undefined,
      },
      patient: {
        first: patientFirst,
        last: patientLast,
        dob: clean(form.get("patientDob"), 20) || undefined,
        phone: clean(form.get("patientPhone"), 60) || undefined,
        email: clean(form.get("patientEmail"), 160) || undefined,
        insurerName: clean(form.get("patientInsurer"), 120) || undefined,
        memberId: clean(form.get("patientMemberId"), 80) || undefined,
      },
      reason,
      requestedClinicianId,
      notes: clean(form.get("notes"), 2000) || undefined,
      attachments,
    });
  } catch (err) {
    console.error("referral submit failed:", err);
    return NextResponse.json({ error: "Something went wrong saving your referral. Please try again." }, { status: 500 });
  }

  // Store the uploaded files keyed to this submission; re-pointed to the real
  // client on Accept. Best-effort: a file failure must not lose the referral.
  for (const s of staged) {
    try { await saveDocFile(s.docId, `referral:${sub.id}`, s.base64, s.mime, s.size, s.name); }
    catch (err) { console.error("referral attachment save failed:", err); }
  }

  // Notify the owner (who distributes) + the specifically-requested clinician.
  // No patient PHI in notification/email bodies — just a pointer to the queue.
  try {
    const owner = CLINICIANS.find((c) => c.contact === "owner" && c.email)
      || CLINICIANS.find((c) => billingRoleOf(c) === "owner" && c.email);
    const body = `A new patient referral was submitted via the portal${sub.referrer.org ? ` by ${sub.referrer.org}` : ""}. Open the Authorizations queue to review and accept it.`;
    const recipients = new Set<string>();
    if (owner) recipients.add(owner.id);
    if (requestedClinicianId) recipients.add(requestedClinicianId);
    for (const id of recipients) {
      await notifyClinician(id, { type: "alert", title: "New patient referral", body, url: "/billing/authorizations" });
    }
    if (owner?.email) {
      await sendClientEmail(
        owner.email,
        "New patient referral submitted",
        `${body}\n\nReferrer: ${sub.referrer.name}${sub.referrer.org ? `, ${sub.referrer.org}` : ""}\n\nReview it here: /billing/authorizations`,
      );
    }
  } catch (err) {
    console.error("referral notify failed:", err); // never fail the submission on notify
  }

  return NextResponse.json({ ok: true });
}
