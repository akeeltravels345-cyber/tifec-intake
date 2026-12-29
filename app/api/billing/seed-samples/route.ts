import { NextResponse } from "next/server";
import { getCurrentClinician } from "@/lib/auth";
import { billingRoleOf, canConfigureBilling } from "@/lib/billingRole";
import { insertSession, listSessions, deleteSession, listInsurers } from "@/lib/billing";
import { resolveClient, getClient, listSampleClients, deleteClient, type ClientReferral, type ClientProfile } from "@/lib/clients";
import { getClinician } from "@/lib/clinicians";
import { buildReferralPrefill, buildRoiPrefill, buildAuthPrefill, deriveAuthSummary, createAuthorization, listAuthorizations, deleteAuthorization } from "@/lib/authorizations";
import { insertSubmission, listSubmissions, deleteSubmission } from "@/lib/db";
import { importAppointment, deleteAppointment, listAppointments } from "@/lib/scheduling";
import { encrypt, secureToken, randomId } from "@/lib/crypto";

// A full end-to-end DEMO across the WHOLE system: clearly-fake clients (every
// surname carries "Sample-"), each with an intake form, insurance funds and (for
// some) a deductible, a referral (valid / expiring / expired), charges at every
// stage, co-pay scenarios, a minor billed via a guardian, a multi-code day that
// splits into one claim per code, a stale plan-year client for the biller's
// roll-over review, plus a few calendar appointments. All flagged so it removes
// cleanly from Setup. Assigned to the hidden "demo-clinician" training account.
// Insurers are matched BY NAME at run time, so it works whatever their ids are.

const CLINICIAN = "demo-clinician";
const DAY = 86400000;
const YEAR = new Date().getFullYear();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const rel = (now: number, days: number) => iso(new Date(now + days * DAY));

interface Appt { date: string; code: string; fee: number; copayDue: number; copayCollected: number; stage: "tobill" | "awaiting" | "paid"; }
interface SchedAppt { days: number; hour: number; title: string; status: "booked" | "seen" | "cancelled"; mode: "in_person" | "virtual"; }
interface Demo {
  first: string; last: string; insurerKey?: string; // substring of the insurer's name, e.g. "CINICO"
  dob: string; sex: "M" | "F"; dx: string[]; memberId: string; groupNo?: string;
  email?: string; phone?: string;
  address?: { line1: string; city: string; region: string; postal: string };
  guardian?: { name: string; relationship: string; email: string; phone: string };
  benefit?: number;            // total insurance funds for the plan year
  staleBenefitYear?: boolean;  // put funds on LAST year so they land on the roll-over review
  deductible?: number;         // annual deductible figure set by the insurer
  deductibleApplied?: { amount: number; note: string }[]; // out-of-pocket draw-downs
  referral?: (now: number) => ClientReferral;
  appts: (now: number) => Appt[];
  sched?: SchedAppt[];
  seedAuth?: boolean;          // pre-start a prefilled HSA authorization packet (CINICO)
}

const DEMO: Demo[] = [
  // 1) Insured, valid referral, funds, all co-pays collected, charges at every stage.
  { first: "Ada", last: "Sample-Rivers", insurerKey: "CINICO", dob: "1990-04-12", sex: "F", dx: ["F41.1"], memberId: "SMP-1001",
    email: "ada.demo@example.com", phone: "345-555-1001", benefit: 5000,
    referral: (n) => ({ source: "Dr. Grace Bodden", months: 6, startDate: rel(n, -60), endDate: rel(n, 180), sessions: 12 }),
    appts: (n) => [
      { date: rel(n, -20), code: "90791", fee: 276.51, copayDue: 40, copayCollected: 40, stage: "paid" },
      { date: rel(n, -6), code: "90837", fee: 211.77, copayDue: 40, copayCollected: 40, stage: "awaiting" },
      { date: rel(n, -1), code: "90837", fee: 211.77, copayDue: 40, copayCollected: 40, stage: "tobill" },
    ],
    sched: [{ days: 3, hour: 10, title: "Therapy session", status: "booked", mode: "in_person" }] },

  // 2) Referral EXPIRING soon + a co-pay NOT collected (sits as owed).
  { first: "Ben", last: "Sample-Wren", insurerKey: "BritCay", dob: "1985-09-03", sex: "M", dx: ["F32.1"], memberId: "SMP-1002",
    email: "ben.demo@example.com", phone: "345-555-1002", benefit: 3000,
    referral: (n) => ({ source: "Dr. Grace Bodden", months: 1, startDate: rel(n, -120), endDate: rel(n, 15), sessions: 8 }),
    appts: (n) => [
      { date: rel(n, -10), code: "90834", fee: 160, copayDue: 30, copayCollected: 0, stage: "awaiting" },
      { date: rel(n, -3), code: "90834", fee: 160, copayDue: 30, copayCollected: 15, stage: "tobill" },
    ],
    sched: [{ days: -4, hour: 14, title: "Therapy session", status: "seen", mode: "in_person" }] },

  // 3) MINOR billed via a guardian, referral EXPIRED, with a session after the end date.
  //    Expired CINICO referral -> appears in the Authorizations queue; ships with a
  //    pre-started, prefilled HSA authorization packet to demo the paperwork.
  { first: "Cara", last: "Sample-Ivy", insurerKey: "CINICO", dob: `${YEAR - 12}-01-22`, sex: "F", dx: ["F90.0", "F41.1"], memberId: "SMP-1003", groupNo: "CIN-0042", seedAuth: true,
    phone: "345-555-2003", address: { line1: "12 Seaview Close", city: "George Town", region: "Grand Cayman", postal: "KY1-1104" },
    guardian: { name: "Maria Sample-Ivy", relationship: "Mother", email: "maria.demo@example.com", phone: "345-555-1003" }, benefit: 4000,
    referral: (n) => ({ source: "Dr. Marcus Ebanks", months: 1, startDate: rel(n, -200), endDate: rel(n, -14), sessions: 6 }),
    appts: (n) => [
      { date: rel(n, -30), code: "90837", fee: 211.77, copayDue: 40, copayCollected: 40, stage: "paid" },
      { date: rel(n, -2), code: "90837", fee: 211.77, copayDue: 40, copayCollected: 40, stage: "tobill" }, // after referral end
    ] },

  // 4) DEDUCTIBLE client (partly met) WITH funds — shows funds + deductible side by side.
  { first: "Dev", last: "Sample-Reed", insurerKey: "Aetna", dob: `${YEAR - 17}-06-30`, sex: "M", dx: ["F80.9"], memberId: "SMP-1004",
    guardian: { name: "Paul Sample-Reed", relationship: "Father", email: "paul.demo@example.com", phone: "345-555-1004" },
    benefit: 4000, deductible: 500, deductibleApplied: [{ amount: 250, note: "Paid at intake" }, { amount: 70, note: "Paid at visit" }],
    referral: (n) => ({ source: "Dr. Grace Bodden", months: 3, startDate: rel(n, -30), endDate: rel(n, 120), sessions: 10 }),
    appts: (n) => [
      { date: rel(n, -14), code: "90791", fee: 276.51, copayDue: 25, copayCollected: 25, stage: "paid" },
      { date: rel(n, -2), code: "90837", fee: 211.77, copayDue: 25, copayCollected: 25, stage: "tobill" },
    ],
    sched: [{ days: 7, hour: 11, title: "Therapy session", status: "booked", mode: "virtual" }] },

  // 5) SELF-PAY (no insurer).
  { first: "Elle", last: "Sample-Fern", dob: "1978-11-15", sex: "F", dx: ["F43.1"], memberId: "",
    email: "elle.demo@example.com", phone: "345-555-1005",
    appts: (n) => [
      { date: rel(n, -5), code: "90837", fee: 211.77, copayDue: 0, copayCollected: 0, stage: "paid" },
      { date: rel(n, -1), code: "90834", fee: 160, copayDue: 0, copayCollected: 0, stage: "tobill" },
    ] },

  // 6) DEDUCTIBLE fully met + a MULTI-CODE day (BritCay) that splits into one claim per code.
  { first: "Finn", last: "Sample-Oak", insurerKey: "BritCay", dob: "1996-02-08", sex: "M", dx: ["F33.1"], memberId: "SMP-1006",
    email: "finn.demo@example.com", phone: "345-555-1006",
    benefit: 6000, deductible: 300, deductibleApplied: [{ amount: 300, note: "Paid out of pocket" }],
    referral: (n) => ({ source: "Dr. Grace Bodden", months: 6, startDate: rel(n, -45), endDate: rel(n, 150), sessions: 12 }),
    appts: (n) => [
      { date: rel(n, -7), code: "90837", fee: 211.77, copayDue: 20, copayCollected: 20, stage: "tobill" },
      { date: rel(n, -7), code: "90847", fee: 198.4, copayDue: 20, copayCollected: 20, stage: "tobill" }, // same day, second code -> split
    ] },

  // 7) STALE plan year + deductible -> lands on the biller's funds roll-over review list.
  { first: "Gia", last: "Sample-Vale", insurerKey: "BritCay", dob: "1982-07-19", sex: "F", dx: ["F41.0"], memberId: "SMP-1007",
    email: "gia.demo@example.com", phone: "345-555-1007",
    benefit: 5000, staleBenefitYear: true, deductible: 400, deductibleApplied: [{ amount: 150, note: "Paid at visit" }],
    referral: (n) => ({ source: "Dr. Marcus Ebanks", months: 12, startDate: rel(n, -300), endDate: rel(n, 60), sessions: 20 }),
    appts: (n) => [
      { date: rel(n, -9), code: "90837", fee: 211.77, copayDue: 35, copayCollected: 35, stage: "awaiting" },
    ] },
];

/** Create a matching intake submission so the record links to the intake system. */
async function seedIntake(d: Demo, now: number) {
  const answers = { full_name: `${d.first} ${d.last}`, dob: d.dob, presenting_concern: "Demo intake — sample client.", consent_signature_name: `${d.first} ${d.last}` };
  await insertSubmission({
    id: randomId(), clinician_id: CLINICIAN, token: secureToken(), form_key: "individual",
    couple_id: null, answers_encrypted: encrypt(JSON.stringify(answers)),
    created_at: new Date(now - 25 * DAY).toISOString(), status: "new", notes_encrypted: null,
  });
}

export async function POST() {
  const me = await getCurrentClinician();
  if (!me) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!canConfigureBilling(billingRoleOf(me))) return NextResponse.json({ error: "Not allowed." }, { status: 403 });

  const insurers = await listInsurers();
  const findIns = (key?: string) =>
    key ? (insurers.find((i) => i.name.toLowerCase().includes(key.toLowerCase()))?.id ?? null) : null;

  const now = Date.now();
  let created = 0;
  let appts = 0;
  for (const d of DEMO) {
    const insurerId = findIns(d.insurerKey);
    const referral = d.referral?.(now);
    const benefitYear = d.staleBenefitYear ? YEAR - 1 : YEAR;
    const profile: ClientProfile = {
      dob: d.dob, sex: d.sex, diagnosis: d.dx, sample: true,
      insurance: insurerId && d.memberId ? { memberId: d.memberId, relationship: d.guardian ? "child" : "self", groupNo: d.groupNo } : undefined,
      referral,
      email: d.email,
      phone: d.phone,
      address: d.address,
      guardian: d.guardian,
      benefit: d.benefit ? { amount: d.benefit, year: benefitYear } : undefined,
      deductible: d.deductible ? { amount: d.deductible, year: YEAR } : undefined,
      deductibleApplied: d.deductibleApplied?.map((e, i) => ({ id: randomId(), sessionId: null, date: rel(now, -12 + i * 4), amount: e.amount, note: e.note })),
    };
    const clientId = await resolveClient(CLINICIAN, { first: d.first, last: d.last, insurerId, profile });
    await seedIntake(d, now);
    for (const a of d.appts(now)) {
      const billedDate = a.stage === "tobill" ? null : rel(now, -1);
      const paid = a.stage === "paid";
      await insertSession({
        clinicianId: CLINICIAN, createdBy: me.id, clientFirst: d.first, clientLast: d.last, clientId,
        insurerId, dateOfService: a.date, cptCodes: [a.code], durationHours: 1,
        totalCost: a.fee, copayCollected: a.copayCollected, copayDue: a.copayDue, notes: "Sample data",
        billedDate, insurancePaid: paid, paidDate: paid ? rel(now, -1) : null,
      });
    }
    for (const s of d.sched ?? []) {
      const start = new Date(now + s.days * DAY); start.setHours(s.hour, 0, 0, 0);
      const end = new Date(start.getTime() + 60 * 60000);
      await importAppointment(`sample-appt-${randomId()}`, {
        kind: "appointment", clinicianId: CLINICIAN, clientId, clientName: `${d.first} ${d.last}`,
        clientEmail: d.email ?? d.guardian?.email ?? "", title: s.title, startAt: start.toISOString(), endAt: end.toISOString(),
        mode: s.mode, status: s.status, insurancePath: insurerId ? "insurance" : "self_pay", insurerId,
        intakeStatus: "not_required", source: "staff", createdBy: me.id,
      });
      appts++;
    }
    // Pre-start a prefilled HSA authorization packet (referral + ROI + 3-page form),
    // mirroring POST /clients/[id]/authorizations, so the queue has a ready one to open.
    if (d.seedAuth) {
      const client = await getClient(clientId);
      if (client) {
        const clinicianName = getClinician(CLINICIAN)?.name ?? "Demo Clinician";
        const insurerName = insurerId ? insurers.find((i) => i.id === insurerId)?.name ?? "" : "";
        const sessions = await listSessions({ clientId });
        await createAuthorization(
          clientId,
          buildReferralPrefill(client, clinicianName),
          buildRoiPrefill(client, clinicianName),
          buildAuthPrefill(client, { clinicianName, insurerName, summary: deriveAuthSummary(sessions) }),
          me.id,
        );
      }
    }
    created++;
  }
  return NextResponse.json({ ok: true, created, appts });
}

export async function DELETE() {
  const me = await getCurrentClinician();
  if (!me) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!canConfigureBilling(billingRoleOf(me))) return NextResponse.json({ error: "Not allowed." }, { status: 403 });

  // Billing: sample clients + their charges.
  const samples = await listSampleClients();
  const ids = new Set(samples.map((c) => c.id));
  const sessions = await listSessions();
  let removedSessions = 0;
  for (const s of sessions) if (s.clientId && ids.has(s.clientId)) { await deleteSession(s.id); removedSessions++; }
  const { deleteDocFilesForClient } = await import("@/lib/clientDocs");
  let removedAuths = 0;
  for (const c of samples) {
    for (const a of await listAuthorizations(c.id)) { await deleteAuthorization(a.id); removedAuths++; }
    await deleteDocFilesForClient(c.id);
    await deleteClient(c.id);
  }

  // Scheduling: the demo appointments (stable ids start with "sample-appt-").
  let removedAppts = 0;
  for (const a of await listAppointments({ clinicianId: CLINICIAN })) {
    if (a.id.startsWith("sample-appt-") || (a.clientId && ids.has(a.clientId))) { await deleteAppointment(a.id); removedAppts++; }
  }

  // Intake: the demo submissions (their names carry "Sample-").
  let removedIntake = 0;
  for (const r of await listSubmissions()) {
    let name = "";
    try { name = String((JSON.parse((await import("@/lib/crypto")).decrypt(r.answers_encrypted)) as Record<string, unknown>).full_name ?? ""); } catch { /* skip */ }
    if (name.includes("Sample-")) { if (await deleteSubmission(r.token, null)) removedIntake++; }
  }

  return NextResponse.json({ ok: true, removedClients: samples.length, removedSessions, removedAppts, removedIntake, removedAuths });
}
