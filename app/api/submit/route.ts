import { NextResponse } from "next/server";
import { getClinician } from "@/lib/clinicians";
import { buildSections, fieldVisible, templateLabel, OTHER_INSURER } from "@/lib/forms";
import { encrypt, secureToken, randomId } from "@/lib/crypto";
import { insertSubmission } from "@/lib/db";
import { addClients, linkPartners, type ClientInput } from "@/lib/clients";
import type { ClientProfile } from "@/lib/clients";
import { listInsurers } from "@/lib/billing";
import { matchInsurer } from "@/lib/arReport";
import { sendNotification } from "@/lib/email";
import { getAppointmentByCoupleId, listAppointmentTypes } from "@/lib/scheduling";
import { sendIntakeInvite } from "@/lib/bookingCore";
import { findIntakeForClient } from "@/lib/intakeLink";
import { intakeLinkPath } from "@/lib/intakeRouting";
import { caymanWhen } from "@/lib/caymanTime";

export const runtime = "nodejs"; // needs node crypto + nodemailer

const splitName = (full: string): { first: string; last: string } => {
  const p = full.trim().replace(/\s+/g, " ").split(" ");
  return p.length <= 1 ? { first: p[0] ?? "", last: "" } : { first: p[0], last: p.slice(1).join(" ") };
};

/** The insurance a client declared on intake, mapped onto a client record: the
 *  practice insurer their typed company resolves to (so billing prefills it) and
 *  the member ID / insured details that feed claims (CMS-1500) and authorizations.
 *  Returns null when they aren't using insurance, so nothing is touched. */
type ParsedInsurance = { insurerId: string | null; insurance?: NonNullable<ClientProfile["insurance"]> };
function parseInsurance(a: Record<string, string>, insurers: { id: string; name: string }[]): ParsedInsurance | null {
  if ((a.use_insurance || "").trim() !== "Yes") return null;
  const insurance: NonNullable<ClientProfile["insurance"]> = {};
  const memberId = (a.insurance_policy_id || "").trim();
  if (memberId) insurance.memberId = memberId;
  // When the client isn't the policy holder, the policy holder is the insured.
  if ((a.is_policy_holder || "").trim() === "No") {
    const holder = (a.policy_holder_name || "").trim();
    if (holder) { const { first, last } = splitName(holder); if (first) insurance.insuredFirst = first; if (last) insurance.insuredLast = last; }
    const hdob = (a.policy_holder_dob || "").trim();
    if (hdob) insurance.insuredDob = hdob;
  }
  // Insurer may come from the dropdown (an exact practice-insurer name) or, when
  // the client picked "Other", from the free-text fallback. Match it to a real
  // practice insurer (same matcher the billing import uses). No match -> insurerId
  // stays null; the member ID is still saved and the typed name stays on the
  // submission for staff to reconcile.
  const company =
    (a.insurance_company || "").trim() === OTHER_INSURER
      ? (a.insurance_company_other || "").trim()
      : (a.insurance_company || "").trim();
  const insurerId = matchInsurer(company || null, insurers)?.id ?? null;
  return { insurerId, insurance: Object.keys(insurance).length ? insurance : undefined };
}

/** Turn an intake submission into the client(s) it's for, so a new intake for
 *  someone not yet on file auto-creates their client record (and an existing
 *  person just links). Handles the individual form and both people on a couples
 *  form. Only maps what intake reliably carries; the biller enriches the rest. */
async function clientsFromAnswers(a: Record<string, string>): Promise<ClientInput[]> {
  // The practice's insurers, to resolve the typed company name. Best-effort:
  // if this read fails, insurance just isn't matched (member ID is still kept).
  let insurers: { id: string; name: string }[] = [];
  try { insurers = await listInsurers(); } catch { insurers = []; }
  // Insurance belongs to the primary client only (not couples partners, who each
  // have their own policy the biller sets).
  const primaryInsurance = parseInsurance(a, insurers);

  const mk = (name?: string, email?: string, ins?: ParsedInsurance | null): ClientInput | null => {
    if (!name || !name.trim()) return null;
    const { first, last } = splitName(name);
    const profile: ClientProfile = {};
    if (a.dob && String(a.dob).trim()) profile.dob = String(a.dob).trim();
    const em = (email && email.trim()) || (a.email && String(a.email).trim()) || "";
    if (em) profile.email = em;
    const phone = (a.cell_phone && String(a.cell_phone).trim()) || (a.home_phone && String(a.home_phone).trim()) || "";
    if (phone) profile.phone = phone;
    // Intake keeps address as one free-text field; drop it in line 1 so the biller
    // sees it, rather than guessing at street/city/postal splits.
    if (a.address && String(a.address).trim()) profile.address = { line1: String(a.address).trim() };
    if (ins?.insurance) profile.insurance = ins.insurance;
    return { first, last, insurerId: ins?.insurerId ?? null, profile };
  };
  const out: ClientInput[] = [];
  for (const c of [mk(a.full_name, a.email, primaryInsurance), mk(a.his_name, a.his_email, null), mk(a.hers_name, a.hers_email, null)]) if (c) out.push(c);
  return out;
}

// A couples intake carries BOTH partners (his_/hers_), and it's the first point
// we learn the partner's email. Each partner needs their OWN adult DSM-5
// wellbeing screening, so send it here: the booker already got theirs with the
// booking confirmation, and anyone who already has a DSM-5 on file is skipped.
// Best-effort — never blocks or fails the (already saved) submission.
async function invitePartnersToDsm5(
  clinician: { id: string; name: string; email?: string },
  coupleId: string | null,
  answers: Record<string, string>,
  origin: string,
): Promise<void> {
  const partners = [
    { name: (answers.his_name || "").trim(), email: (answers.his_email || "").trim() },
    { name: (answers.hers_name || "").trim(), email: (answers.hers_email || "").trim() },
  ].filter((p) => p.name && p.email);
  if (partners.length === 0) return;

  // Who booked, and who was captured as the partner at booking? Both already got
  // their DSM-5 at booking, so skip them to avoid a duplicate invite.
  let bookerEmail = "", partnerBookedEmail = "", serviceName = "your appointment", whenText = "";
  if (coupleId) {
    const appt = await getAppointmentByCoupleId(coupleId);
    if (appt) {
      bookerEmail = (appt.clientEmail || "").trim().toLowerCase();
      partnerBookedEmail = ((appt.answers || []).find((a) => a.questionId === "_partner_email")?.value || "").trim().toLowerCase();
      const type = (await listAppointmentTypes()).find((t) => t.id === appt.typeId);
      serviceName = type?.name || serviceName;
      whenText = appt.startAt ? caymanWhen(appt.startAt) : "";
    }
  }

  for (const p of partners) {
    const pe = p.email.toLowerCase();
    if (bookerEmail && pe === bookerEmail) continue; // booker already invited
    if (partnerBookedEmail && pe === partnerBookedEmail) continue; // partner invited at booking
    const { first, last } = splitName(p.name);
    try {
      const hits = await findIntakeForClient(first, last, undefined, p.email);
      if (hits.some((h) => h.formKey === "dsm5-level1-adult")) continue; // already screened
    } catch { /* store unreachable: still send — a screening is better than none */ }
    await sendIntakeInvite({
      to: p.email, clientName: p.name, clinicianName: clinician.name, clinicianEmail: clinician.email,
      serviceName, whenText,
      forms: [{ form: "dsm5-level1-adult", url: `${origin}${intakeLinkPath(clinician.id, "dsm5-level1-adult")}` }],
    });
  }
}

export async function POST(req: Request) {
  let payload: { clinicianId?: string; formKey?: string; coupleId?: string; answers?: Record<string, string> };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { clinicianId, answers } = payload;
  if (!clinicianId || !answers || typeof answers !== "object") {
    return NextResponse.json({ error: "Missing clinician or answers." }, { status: 400 });
  }

  const clinician = getClinician(clinicianId);
  if (!clinician) {
    return NextResponse.json({ error: "Unknown clinician." }, { status: 400 });
  }

  // Resolve which form was filled; it must be one this clinician offers.
  // A key we don't recognise is rejected rather than silently coerced: falling
  // back to the clinician's first form would file the client's answers against
  // the wrong template, so the record would render with mismatched questions.
  const isOffered = (k: unknown): k is (typeof clinician.forms)[number] =>
    typeof k === "string" && (clinician.forms as readonly string[]).includes(k);

  if (payload.formKey !== undefined && !isOffered(payload.formKey)) {
    return NextResponse.json({ error: "Unknown form for this clinician." }, { status: 400 });
  }
  const formKey = isOffered(payload.formKey) ? payload.formKey : clinician.forms[0];

  // Server-side validation of required fields (never trust the client).
  const sections = buildSections(formKey, clinician.extraSections);
  for (const section of sections) {
    for (const f of section.fields) {
      if (f.type === "statement" || !f.required) continue;
      if (!fieldVisible(f, answers)) continue; // conditional field not applicable
      const v = answers[f.name];
      if (f.type === "checkbox") {
        if (v !== "true") {
          return NextResponse.json({ error: `Required consent missing: ${f.label}` }, { status: 400 });
        }
      } else if (!v || !String(v).trim()) {
        return NextResponse.json({ error: `Required field missing: ${f.label}` }, { status: 400 });
      }
    }
  }

  const now = new Date().toISOString();
  const token = secureToken();

  // couple_id only applies to the couples form; sanitise to a short safe string.
  const coupleId =
    formKey === "couples" && typeof payload.coupleId === "string"
      ? payload.coupleId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || null
      : null;

  try {
    await insertSubmission({
      id: randomId(),
      clinician_id: clinician.id,
      token,
      form_key: formKey,
      couple_id: coupleId,
      answers_encrypted: encrypt(JSON.stringify(answers)),
      created_at: now,
      status: "new",
      notes_encrypted: null,
    });
  } catch (err) {
    console.error("DB insert failed:", err);
    return NextResponse.json({ error: "Could not save your form. Please try again." }, { status: 500 });
  }

  // Make the client record the hub: find-or-create the client(s) this intake is
  // for and link them to the clinician. Best-effort — a hiccup here must never
  // fail or slow the client's submission (which is already safely saved).
  try {
    const inputs = await clientsFromAnswers(answers);
    if (inputs.length) {
      const { ids } = await addClients(clinician.id, inputs);
      // Couples intake carries both partners — link the two records to each other
      // so either profile shows (and links to) their partner. Match by each
      // partner's own email so linking is correct regardless of input order.
      if (formKey === "couples") {
        const idByEmail = (em: string) => { if (!em) return null; const i = inputs.findIndex((x) => (x.profile?.email || "").toLowerCase() === em); return i >= 0 ? ids[i] : null; };
        const hisId = idByEmail((answers.his_email || "").trim().toLowerCase());
        const herId = idByEmail((answers.hers_email || "").trim().toLowerCase());
        if (hisId && herId) await linkPartners(hisId, herId);
      }
    }
  } catch (err) {
    console.error("intake -> client sync failed:", err);
  }

  // Notify the clinician with a secure link only - no PHI in the email.
  try {
    await sendNotification({
      to: clinician.email,
      clinicianName: clinician.name,
      token,
      submittedAt: now,
      formLabel: templateLabel(formKey),
    });
  } catch (err) {
    // The submission is saved; a failed email shouldn't lose the client's data.
    console.error("Notification email failed:", err);
  }

  // Couples intake just revealed the partner's email — make sure BOTH partners
  // get their individual DSM-5 screening. Best-effort; never blocks the submit.
  if (formKey === "couples") {
    try {
      const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
      await invitePartnersToDsm5(clinician, coupleId, answers, origin);
    } catch (err) {
      console.error("partner DSM-5 invite failed:", err);
    }
  }

  return NextResponse.json({ ok: true });
}
