import { redirect } from "next/navigation";
import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin, getClinician, CLINICIANS, isPublicBookable } from "@/lib/clinicians";
import { listWaitlist, listAppointmentTypes } from "@/lib/scheduling";
import { lastAutoOfferByEntry, expireStaleOffers, waitlistBookingSummary } from "@/lib/waitlistOffers";
import WaitlistView, { type OpeningRow } from "@/components/scheduling/WaitlistView";
import { findWaitlistOpenings } from "@/lib/waitlistOpenings";
import ScheduleTabs from "@/components/scheduling/ScheduleTabs";

export const dynamic = "force-dynamic";

// Clinicians the PUBLIC can book — excludes practicum/trainee clinicians (e.g. Nick,
// privateBooking only) and test accounts, so an opening is never suggested with someone
// a waitlisted client couldn't actually book.
const bookableIds = CLINICIANS.filter((c) => isPublicBookable(c) && !c.test).map((c) => c.id);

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

  // First release anyone frozen in "offered" by an offer that lapsed unclaimed,
  // so the list and openings below reflect who's really still eligible.
  await expireStaleOffers().catch(() => {});

  // Include handled (booked/removed) entries too, so an accidental click can be
  // undone — the view shows them under a collapsible "recently handled" list.
  const [entries, types, autoOffered, stats] = await Promise.all([listWaitlist(true), listAppointmentTypes(), lastAutoOfferByEntry(), waitlistBookingSummary()]);
  const decorate = (e: (typeof entries)[number]) => ({
    ...e,
    typeName: types.find((t) => t.id === e.typeId)?.name || "",
    clinicianName: e.clinicianId ? (getClinician(e.clinicianId)?.name || "") : "",
    autoOfferedAt: autoOffered[e.id] || null,
  });
  const active = entries.filter((e) => e.status === "waiting" || e.status === "offered").map(decorate);
  const handled = entries.filter((e) => e.status === "booked" || e.status === "removed").map(decorate)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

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
      <WaitlistView initial={active} handled={handled} openings={openings} stats={stats} />
    </div>
  );
}
