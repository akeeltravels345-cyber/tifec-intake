import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getBillingUser } from "@/lib/billingRole";
import { canUseAuthorizations } from "@/lib/authorizations";
import { listReferralNeeds } from "@/lib/authQueue";
import AuthorizationsQueue from "@/components/billing/AuthorizationsQueue";

export const dynamic = "force-dynamic";

// Owner/admin work queue: clients whose referral-requiring insurer authorization
// is expiring or expired. (Phase 2 adds a "New referrals" section from the public
// portal.) Gated with canUseAuthorizations, like every authorization entry point.
export default async function AuthorizationsQueuePage() {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/billing/authorizations");
  if (!canUseAuthorizations(user.role)) notFound();

  const needs = await listReferralNeeds();

  return (
    <div style={{ maxWidth: 960, margin: "0 auto", padding: "0 4px" }}>
      <Link href="/billing/clients" className="ls-back">← All clients</Link>
      <div style={{ margin: "10px 0 6px" }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>Authorizations</h1>
        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--muted)", maxWidth: 720 }}>
          Clients who need an insurer authorization because their referral is expiring or has expired. Only insurers marked &ldquo;requires referral&rdquo; in Setup appear here. Start or open the HSA paperwork from each row.
        </p>
      </div>
      <AuthorizationsQueue needs={needs} />
    </div>
  );
}
