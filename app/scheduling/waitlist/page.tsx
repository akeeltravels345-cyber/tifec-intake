import { redirect } from "next/navigation";
import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin, getClinician, CLINICIANS, isBookableClinician } from "@/lib/clinicians";
import { listWaitlist, listAppointmentTypes } from "@/lib/scheduling";
import { lastAutoOfferByEntry } from "@/lib/waitlistOffers";
import WaitlistView, { type OpeningRow } from "@/components/scheduling/WaitlistView";
import { findWaitlistOpenings } from "@/lib/waitlistOpenings";
import ScheduleTabs from "@/components/scheduling/ScheduleTabs";

export const dynamic = "force-dynamic";

// Clinicians a client can be booked with (public + private-booking practicum), not test accounts.
const bookableIds = CLINICIANS.filter((c) => isBookableClinician(c) && !c.test).map((c) => c.id);

// "Tue, Dec 22 · 10:00 AM" in Cayman time.
const slotLabel = (iso: string) => {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/Cayman", weekday: "short", month: "short", day: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: "America/Cayman", hour: "numeric", minute: "2-digit" }).format(d);
  return `${day} · ${time}`;
};

export default async function WaitlistPage() {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/scheduling/waitlist");
  // The practice owner manages scheduling config too, not only the admin account.
  if (!isSystemAdmin(user.clinician) && user.clinician.contact !== "owner") redirect("/today");

  const [entries, types, autoOffered] = await Promise.all([listWaitlist(), listAppointmentTypes(), lastAutoOfferByEntry()]);
  const rows = entries.map((e) => ({
    ...e,
    typeName: types.find((t) => t.id === e.typeId)?.name || "",
    clinicianName: e.clinicianId ? (getClinician(e.clinicianId)?.name || "") : "",
    autoOfferedAt: autoOffered[e.id] || null,
  }));

  // Free slots in the next 10 days that match someone's request. Best-effort:
  // if the lookup fails the waitlist still shows, just without suggestions.
  const found = await findWaitlistOpenings(entries, types, bookableIds).catch(() => []);
  const openings: OpeningRow[] = found.map((o) => {
    const t = types.find((x) => x.id === entries.find((e) => e.id === o.entryId)?.typeId);
    return {
      entryId: o.entryId,
      label: slotLabel(o.startAt),
      clinicianName: getClinician(o.clinicianId)?.name || o.clinicianId,
      lengthMin: t?.durationMin ?? 0,
    };
  });

  return (
    <div className="sh-wrap sched-page">
      <ScheduleTabs me={user.clinician} active="waitlist" />
      <WaitlistView initial={rows} openings={openings} />
    </div>
  );
}
