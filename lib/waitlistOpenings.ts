import { availableSlots, utcFromCayMinutes, type AppointmentType, type WaitlistEntry } from "@/lib/scheduling";
import { caymanToday } from "@/lib/caymanTime";

// "Openings that fit": for each person on the waitlist, the earliest real free
// slot in the next few days for the service they asked for — with their
// preferred clinician, or any bookable clinician if they have no preference.
// Uses availableSlots(), the same rules as the public booking page (hours,
// buffers, minimum notice, max per day, connected calendars), so a suggestion is
// always a time the client could actually book. Suggestions only: nothing is
// booked or held.

export interface WaitlistOpening {
  entryId: string;
  clinicianId: string;
  startAt: string; // UTC ISO
}

const addDays = (d: string, n: number) => {
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
};

export async function findWaitlistOpenings(
  entries: WaitlistEntry[],
  types: AppointmentType[],
  bookableClinicianIds: string[],
  { days = 10, budgetMs = 6000 }: { days?: number; budgetMs?: number } = {},
): Promise<WaitlistOpening[]> {
  const started = Date.now();
  const today = caymanToday();
  const cache = new Map<string, Promise<number[]>>();
  const slotsFor = (clinicianId: string, date: string, t: AppointmentType) => {
    const key = `${clinicianId}|${date}|${t.durationMin}|${t.bufferBeforeMin}|${t.bufferAfterMin}`;
    if (!cache.has(key)) {
      cache.set(key, availableSlots(clinicianId, date, t.durationMin, Date.now(), t.bufferBeforeMin, t.bufferAfterMin).catch(() => []));
    }
    return cache.get(key)!;
  };

  const out: WaitlistOpening[] = [];
  const taken = new Set<string>(); // clinician|date|minute already suggested to someone
  // Longest wait first, so whoever has waited longest gets the earliest slot.
  const queue = entries
    .filter((e) => e.status === "waiting" || e.status === "offered")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const e of queue) {
    const t = types.find((x) => x.id === e.typeId && x.active && x.capacity <= 1);
    if (!t) continue; // no service chosen (or a group session) — can't size a slot
    // Only consider publicly-bookable clinicians. If their preferred clinician
    // isn't public (e.g. a practicum/trainee), skip rather than suggest someone
    // the client can't actually book.
    const clinicianIds = (e.clinicianId ? [e.clinicianId] : bookableClinicianIds).filter((id) => bookableClinicianIds.includes(id));
    if (!clinicianIds.length) continue;
    let found: WaitlistOpening | null = null;
    for (let i = 0; i < days && !found; i++) {
      if (Date.now() - started > budgetMs) return out; // keep the page fast
      const date = addDays(today, i);
      const per = await Promise.all(clinicianIds.map(async (cid) => ({ cid, mins: await slotsFor(cid, date, t) })));
      let best: { cid: string; min: number } | null = null;
      for (const p of per) {
        const min = p.mins.find((m) => !taken.has(`${p.cid}|${date}|${m}`));
        if (min !== undefined && (!best || min < best.min)) best = { cid: p.cid, min };
      }
      if (best) {
        taken.add(`${best.cid}|${date}|${best.min}`);
        found = { entryId: e.id, clinicianId: best.cid, startAt: utcFromCayMinutes(date, best.min) };
      }
    }
    if (found) out.push(found);
  }
  return out;
}
