import { redirect } from "next/navigation";
import { caymanYearMonth } from "@/lib/caymanTime";
import { getBillingUser, canSeeBusiness } from "@/lib/billingRole";
import { listSessions } from "@/lib/billing";
import { clientCollectedInMonth } from "@/lib/billingCalc";
import { CLINICIANS } from "@/lib/clinicians";
import CollectionsClient, { type CollectionsData } from "@/components/billing/CollectionsClient";

export const dynamic = "force-dynamic";

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// Admin view of the client-paid cash (insured co-pays + self-pay) collected
// across the whole business, month by month. The numbers reconcile with the
// owner overview's "co-pays" figure, since both use the same session buckets.
export default async function CollectionsReport({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/billing/collections");
  if (!canSeeBusiness(user.role)) redirect("/billing/me");

  const sp = await searchParams;
  const now = caymanYearMonth();
  const year = Number(sp.y) || now.year;

  const allSessions = await listSessions();
  // Match the overview: count the live practice only, not test clinicians.
  const liveIds = new Set(CLINICIANS.filter((c) => !c.test).map((c) => c.id));
  const sessions = allSessions.filter((s) => liveIds.has(s.clinicianId));

  const months = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    const c = clientCollectedInMonth(sessions, year, m);
    return {
      month: m,
      label: SHORT[i],
      copay: c.copay,
      selfPay: c.selfPay,
      total: c.total,
      isFuture: year > now.year || (year === now.year && m > now.month),
      isCurrent: year === now.year && m === now.month,
    };
  });

  const totals = months.reduce(
    (t, m) => ({ copay: r2(t.copay + m.copay), selfPay: r2(t.selfPay + m.selfPay), total: r2(t.total + m.total) }),
    { copay: 0, selfPay: 0, total: 0 }
  );

  // A rolling 12-month total so the headline isn't skewed by where we are in the
  // calendar year (and so a brand-new year doesn't read as "almost nothing yet").
  let rolling = 0;
  for (let k = 0; k < 12; k++) {
    let m = now.month - k;
    let y = now.year;
    while (m <= 0) { m += 12; y -= 1; }
    rolling = r2(rolling + clientCollectedInMonth(sessions, y, m).total);
  }

  const data: CollectionsData = {
    year,
    isCurrentYear: year === now.year,
    months,
    totals,
    rolling12: rolling,
  };

  return <CollectionsClient data={data} />;
}
