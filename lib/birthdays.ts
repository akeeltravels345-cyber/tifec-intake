// Birthday greetings for clients. A daily cron finds clients whose birthday is
// today (Cayman date) and sends a warm, professional greeting that comes from
// the clinician they see and the whole team. Sending is gated behind
// BIRTHDAY_GREETINGS_ENABLED so the practice arms it deliberately.
import { listAllClients } from "./clients";
import { listAppointments } from "./scheduling";
import { getClinician } from "./clinicians";
import { caymanToday } from "./caymanTime";
import { sendBrandedEmail } from "./email";

const PRACTICE_NAME = "The Institute for Essential Care";

// ARMED (approved by Akeel 2026-11-30). On by default; set the env var to
// "false" to switch birthday greetings back off without a deploy.
export const birthdayGreetingsEnabled = () => process.env.BIRTHDAY_GREETINGS_ENABLED !== "false";

/** Month-day ("MM-DD") of a stored date of birth, or null if we can't read it
 *  confidently (so we never send a birthday on the wrong day). DOB is normally
 *  an ISO date from the intake date-picker; a few may be d/m/y free text. */
export function birthdayMonthDay(dob?: string): string | null {
  const s = (dob || "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); // ISO YYYY-MM-DD
  if (m) { const mm = +m[2], dd = +m[3]; return (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) ? `${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}` : null; }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/\d{2,4}/); // d/m/y (Cayman day-first) or m/d/y
  if (m) {
    let d = +m[1], mo = +m[2];
    if (mo > 12 && d <= 12) { const t = d; d = mo; mo = t; } // clearly was m/d/y
    return (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) ? `${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
  }
  return null;
}

export interface BirthdayClient { id: string; name: string; first: string; email: string; clinicianId: string | null; }

const norm = (s?: string) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();

/** Clients whose birthday falls on today's Cayman date and who have an email,
 *  each tagged with the clinician they see (their most recent appointment's
 *  clinician), so the greeting can come from that clinician. */
export async function clientsWithBirthdayToday(): Promise<BirthdayClient[]> {
  const md = caymanToday().slice(5); // "MM-DD"
  let all; try { all = await listAllClients(); } catch { return []; }
  const birthdayFolk = all.filter((c) => birthdayMonthDay(c.profile.dob) === md
    && (c.profile.email || c.profile.guardian?.email || "").trim());
  if (birthdayFolk.length === 0) return [];

  // Resolve each person's clinician from their most recent non-cancelled
  // appointment (who they actually see), falling back to a linked clinician.
  let appts: Awaited<ReturnType<typeof listAppointments>> = [];
  try { appts = await listAppointments({}); } catch { /* fall back to hub links */ }
  const recent = appts
    .filter((a) => a.kind === "appointment" && a.status !== "cancelled")
    .sort((a, b) => (b.startAt || "").localeCompare(a.startAt || ""));

  return birthdayFolk.map((c) => {
    const name = `${c.first} ${c.last}`.trim();
    const email = (c.profile.email || c.profile.guardian?.email || "").trim();
    const byAppt = recent.find((a) => (a.clientId && a.clientId === c.id) || (email && norm(a.clientEmail) === norm(email)) || norm(a.clientName) === norm(name))?.clinicianId;
    const linked = c.clinicianIds.find((id) => getClinician(id));
    const clinicianId = (byAppt && getClinician(byAppt)) ? byAppt : (linked || null);
    return { id: c.id, name, first: c.first.trim(), email, clinicianId };
  });
}

/** The branded birthday email args. When we know the client's clinician, the
 *  greeting comes from them and the whole team; otherwise from the team.
 *  Festive but professional, no clinical content and no promotion. */
export function birthdayEmailArgs(firstName: string, clinicianName?: string) {
  const from = clinicianName ? `${clinicianName} and all of us at ${PRACTICE_NAME}` : `all of us at ${PRACTICE_NAME}`;
  return {
    heading: `Happy Birthday, ${firstName || "friend"}! \u{1F389}`,
    greetingName: firstName || undefined,
    intro: `From ${from}, we're wishing you a very happy birthday.`,
    note: "\u{1F382} May your day be filled with joy, rest, and the people who matter most to you, and may the year ahead bring you good health and bright moments.",
    outro: "It's a privilege to support your wellbeing. Here's to you today, and to a wonderful year ahead.",
    // The practice name is always the final sign-off line; this sits above it.
    signOffName: clinicianName ? `${clinicianName} & Team` : undefined,
  };
}

export async function sendBirthdayGreeting(to: string, firstName: string, clinicianId?: string | null, clientId?: string | null): Promise<boolean> {
  if (!to) return false;
  const clin = clinicianId ? getClinician(clinicianId) : undefined;
  const res = await sendBrandedEmail(to, `Happy Birthday, ${firstName || "from TIFEC"}! \u{1F389}`, {
    ...birthdayEmailArgs(firstName, clin?.name),
    footerNote: "Sent with warm wishes from The Institute for Essential Care.",
    replyTo: clin?.email ? { name: clin.name, email: clin.email } : undefined,
    log: { kind: "birthday", clientId },
  });
  return res.sent;
}
