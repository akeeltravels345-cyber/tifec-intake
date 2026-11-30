// Birthday greetings for clients. A daily cron finds clients whose birthday is
// today (Cayman date) and sends a warm, professional greeting. Sending is gated
// behind BIRTHDAY_GREETINGS_ENABLED so the practice arms it deliberately.
import { listAllClients } from "./clients";
import { caymanToday } from "./caymanTime";
import { sendBrandedEmail } from "./email";

export const birthdayGreetingsEnabled = () => process.env.BIRTHDAY_GREETINGS_ENABLED === "true";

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

export interface BirthdayClient { id: string; name: string; first: string; email: string; }

/** Clients whose birthday falls on today's Cayman date and who have an email. */
export async function clientsWithBirthdayToday(): Promise<BirthdayClient[]> {
  const md = caymanToday().slice(5); // "MM-DD"
  const out: BirthdayClient[] = [];
  let all; try { all = await listAllClients(); } catch { return []; }
  for (const c of all) {
    if (birthdayMonthDay(c.profile.dob) !== md) continue;
    const email = (c.profile.email || c.profile.guardian?.email || "").trim();
    if (!email) continue;
    out.push({ id: c.id, name: `${c.first} ${c.last}`.trim(), first: c.first.trim(), email });
  }
  return out;
}

/** The branded birthday email — festive but professional, no clinical content
 *  and no promotion. Exported so it can be previewed. Best-effort send. */
export function birthdayEmailArgs(firstName: string) {
  return {
    heading: `Happy Birthday, ${firstName || "friend"}! \u{1F389}`,
    greetingName: firstName || undefined,
    intro: "From all of us at The Institute for Essential Care, we're wishing you a very happy birthday.",
    note: "\u{1F382} May your day be filled with joy, rest, and the people who matter most to you, and may the year ahead bring you good health and bright moments.",
    outro: "It's a privilege to support your wellbeing. Here's to you today, and to a wonderful year ahead.",
  };
}

export async function sendBirthdayGreeting(to: string, firstName: string): Promise<boolean> {
  if (!to) return false;
  const res = await sendBrandedEmail(to, `Happy Birthday, ${firstName || "from TIFEC"}! \u{1F389}`, {
    ...birthdayEmailArgs(firstName),
    footerNote: "Sent with warm wishes from The Institute for Essential Care.",
  });
  return res.sent;
}
