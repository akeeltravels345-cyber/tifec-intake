import { redirect } from "next/navigation";
import { getBillingUser, isBiller, isOwner } from "@/lib/billingRole";
import { isSystemAdmin } from "@/lib/clinicians";
import { listAllClients, hasActiveDeductible } from "@/lib/clients";
import { listInsurers, listSessions } from "@/lib/billing";
import { rollBenefit, benefitUsed } from "@/lib/billingCalc";
import { caymanYearMonth } from "@/lib/caymanTime";
import BenefitRollover, { type RollRow } from "@/components/billing/BenefitRollover";

export const dynamic = "force-dynamic";

// Biller review list: clients whose funds rolled into the new plan year AND who
// have a deductible, so the biller should confirm the carried-over amount. Clients
// without a deductible roll over silently and never reach this list.
export default async function BenefitsRolloverPage() {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/billing/benefits");
  if (!isBiller(user.role) && !isOwner(user.role) && !isSystemAdmin(user.clinician)) redirect("/billing/me");

  const year = caymanYearMonth().year;
  const [clients, insurers, sessions] = await Promise.all([listAllClients(), listInsurers(), listSessions()]);
  const insName = (id: string | null) => insurers.find((i) => i.id === id)?.name ?? (id ? "Unknown insurer" : "Self-pay");

  const rows: RollRow[] = clients
    .map((c): RollRow | null => {
      const roll = rollBenefit(c.profile.benefit, hasActiveDeductible(c.profile), year);
      if (!roll || !roll.needsReview) return null;
      const lastUsed = benefitUsed(sessions.filter((s) => s.clientId === c.id), roll.storedYear);
      return {
        id: c.id,
        name: `${c.first} ${c.last}`.trim(),
        insurer: insName(c.insurerId),
        storedYear: roll.storedYear,
        amount: roll.amount,
        lastUsed,
        deductible: c.profile.deductible?.amount ?? 0,
        newYear: year,
      };
    })
    .filter((r): r is RollRow => r !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  return <BenefitRollover rows={rows} year={year} />;
}
