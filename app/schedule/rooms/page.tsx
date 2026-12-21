import { redirect } from "next/navigation";
import { getBillingUser } from "@/lib/billingRole";
import { inScheduleBeta, isBookableClinician, CLINICIANS } from "@/lib/clinicians";
import { listAppointments } from "@/lib/scheduling";
import { caymanToday } from "@/lib/caymanTime";
import RoomBoard from "@/components/scheduling/RoomBoard";

export const dynamic = "force-dynamic";

const CAY = 5;
const isDay = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const addDays = (d: string, n: number) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const utcAtCayMidnight = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd, CAY, 0)).toISOString(); };

// The team roster shown on the board (public + private-booking clinicians, no
// test accounts) — so we can name whoever is in a room.
const roster = CLINICIANS.filter((c) => isBookableClinician(c) && !c.test);

export default async function RoomsPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/schedule/rooms");
  if (!inScheduleBeta(user.clinician)) redirect("/today");

  const today = caymanToday();
  const sp = await searchParams;
  const day = isDay(sp.day) ? sp.day : today;

  // Every in-person visit across the whole team that day — room usage is a
  // practice-wide picture, not one clinician's.
  const appts = await listAppointments({ from: utcAtCayMidnight(day), to: utcAtCayMidnight(addDays(day, 1)) });

  return (
    <RoomBoard
      appts={appts}
      clinicians={roster.map((c) => ({ id: c.id, name: c.name }))}
      day={day}
      todayCayman={today}
    />
  );
}
