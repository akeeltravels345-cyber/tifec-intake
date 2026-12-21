import { redirect } from "next/navigation";
import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin, getClinician } from "@/lib/clinicians";
import { listWaitlist, listAppointmentTypes } from "@/lib/scheduling";
import { lastAutoOfferByEntry } from "@/lib/waitlistOffers";
import WaitlistView from "@/components/scheduling/WaitlistView";

export const dynamic = "force-dynamic";

export default async function WaitlistPage() {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/scheduling/waitlist");
  // The practice owner manages scheduling config too, not only the admin account.
  if (!isSystemAdmin(user.clinician) && user.clinician.contact !== "owner") redirect("/today");

  // Include handled (booked/removed) entries too, so an accidental click can be
  // undone — the view shows them under a collapsible "recently handled" list.
  const [entries, types, autoOffered] = await Promise.all([listWaitlist(true), listAppointmentTypes(), lastAutoOfferByEntry()]);
  const decorate = (e: (typeof entries)[number]) => ({
    ...e,
    typeName: types.find((t) => t.id === e.typeId)?.name || "",
    clinicianName: e.clinicianId ? (getClinician(e.clinicianId)?.name || "") : "",
    autoOfferedAt: autoOffered[e.id] || null,
  });
  const active = entries.filter((e) => e.status === "waiting" || e.status === "offered").map(decorate);
  const handled = entries.filter((e) => e.status === "booked" || e.status === "removed").map(decorate)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="sh-wrap">
      <div className="sh-bar"><a className="sh-back" href="/schedule">← Back to my agenda</a></div>
      <WaitlistView initial={active} handled={handled} />
    </div>
  );
}
