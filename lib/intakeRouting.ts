// =============================================================================
// New-client intake routing. Decides which intake form(s) a booking needs and
// whether this client has them on file yet, so the booking flow can auto-send
// the right link and the clinician can see who is still outstanding.
//
//   - Couples / Marriage / Pre-Marital services  -> Couples Intake
//   - PEERS social-skills programs                -> PEERS Intake + age-appropriate DSM-5
//   - Free Online Consultation                   -> no intake (a pre-therapy chat)
//   - Everything else                            -> General Intake + DSM-5 screener
//
// "Has it on file" is judged by matching the client's name against submitted
// intake forms (lib/intakeLink.findIntakeForClient); if the required form has
// never been submitted, the client needs it (new client, or a returning one who
// never completed it) and gets a reminder before their next appointment.
// =============================================================================

import type { FormTemplateKey } from "./forms";
import { findIntakeForClient } from "./intakeLink";

export function isCoupleService(name: string): boolean {
  // Couples / Marriage / Pre-Marital only. Family + Parent & Child use general.
  return /\b(couples?|marriage|pre[\s-]?marital)\b/i.test(name);
}

export function isPeersService(name: string): boolean {
  // Any PEERS social-skills program (Primary Group, Middle/High School, Young Adult).
  return /\bpeers\b/i.test(name);
}

export function skipsIntake(name: string): boolean {
  return /free\s+online\s+consultation/i.test(name);
}

/** The age-appropriate DSM-5 Level 1 screener for a PEERS booking, read from the
 *  age band in the service name. The Young Adult (15+) group gets the adult
 *  self-report; the younger groups get the child (6-17, parent/guardian-rated)
 *  measure, which matches the parent-completed PEERS intake. The clinician can
 *  still send the 11-17 self-report variant manually for an older child. */
function peersDsm5(name: string): FormTemplateKey {
  return /young\s*adult|15\s*\+/i.test(name) ? "dsm5-level1-adult" : "dsm5-level1-child";
}

/** The intake form(s) a booking of this service requires. `isMinor` marks a
 *  booking made for a child (the parent/guardian completes the forms) on a
 *  non-PEERS, non-couple service. */
export function requiredIntakeForms(typeName: string, opts: { isMinor?: boolean } = {}): FormTemplateKey[] {
  if (skipsIntake(typeName)) return [];
  // Marriage / Pre-Marital / Couples: the joint Couples Intake plus the adult
  // DSM-5 wellbeing screening.
  if (isCoupleService(typeName)) return ["couples", "dsm5-level1-adult"];
  // PEERS has its own parent-completed intake + age-appropriate DSM-5.
  if (isPeersService(typeName)) return ["peers-intake", peersDsm5(typeName)];
  // A child booked for any other (non-PEERS) service: the Child Intake and the
  // parent/guardian-rated DSM-5 Level 1 child screener.
  if (opts.isMinor) return ["child-intake", "dsm5-level1-child"];
  return ["individual", "dsm5-level1-adult"];
}

/** The path a client visits to fill a given form (tied to their clinician). */
export function intakeLinkPath(clinicianId: string, form: FormTemplateKey, coupleId?: string): string {
  if (form === "couples") return `/intake?clinician=${encodeURIComponent(clinicianId)}&couple=${encodeURIComponent(coupleId || "")}`;
  return `/intake?clinician=${encodeURIComponent(clinicianId)}&form=${encodeURIComponent(form)}`;
}

/** Short client-facing name for a required form, for email + status copy. */
export function formShortLabel(form: FormTemplateKey): string {
  if (form === "couples") return "Couples Intake";
  if (form === "individual") return "General Intake";
  if (form === "child-intake") return "Child Intake";
  if (form === "dsm5-level1-adult") return "Wellbeing Screening (DSM-5)";
  if (form === "dsm5-level1-child") return "Child Wellbeing Screening (DSM-5)";
  if (form === "dsm5-level1-child-self") return "Wellbeing Check-In (DSM-5)";
  if (form === "peers-intake") return "PEERS Intake";
  return String(form);
}

const splitName = (full: string) => {
  const p = full.trim().split(/\s+/);
  return { first: p[0] || "", last: p.slice(1).join(" ") || "" };
};

export type IntakeStatus = "not_required" | "pending" | "received";
export interface IntakeAssessment {
  requiredForms: FormTemplateKey[];
  submittedForms: FormTemplateKey[];
  missingForms: FormTemplateKey[];
  status: IntakeStatus;
  needsIntake: boolean;
}

/** Assess a client's intake for a service by name (and email, when given):
 *  which forms are required, which are already on file, and whether anything is
 *  still outstanding. Matching on email as well as name means a returning client
 *  whose name changed slightly is still recognised. */
export async function assessClientIntake(clientName: string, typeName: string, email?: string, opts: { isMinor?: boolean } = {}): Promise<IntakeAssessment> {
  const requiredForms = requiredIntakeForms(typeName, opts);
  if (requiredForms.length === 0) {
    return { requiredForms, submittedForms: [], missingForms: [], status: "not_required", needsIntake: false };
  }
  const { first, last } = splitName(clientName);
  let submittedForms: FormTemplateKey[] = [];
  try {
    const hits = await findIntakeForClient(first, last, undefined, email);
    submittedForms = [...new Set(hits.map((h) => h.formKey))];
  } catch { /* nothing on file if the store is unreachable */ }
  const missingForms = requiredForms.filter((f) => !submittedForms.includes(f));
  return {
    requiredForms,
    submittedForms,
    missingForms,
    status: missingForms.length === 0 ? "received" : "pending",
    needsIntake: missingForms.length > 0,
  };
}
