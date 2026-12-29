import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getBillingUser, isOwner, isBiller } from "@/lib/billingRole";
import { canUseAuthorizations } from "@/lib/authorizations";
import { listReferralNeeds } from "@/lib/authQueue";
import { listReferralSubmissions } from "@/lib/referralInbox";
import { getClinician } from "@/lib/clinicians";
import AuthorizationsQueue, { type PendingReferral } from "@/components/billing/AuthorizationsQueue";

export const dynamic = "force-dynamic";

// Authorizations work queue, two sections: (A) clients whose referral-requiring
// insurer authorization is expiring/expired, and (B) new referrals submitted
// through the public /refer portal, awaiting accept/decline. Gated with
// canUseAuthorizations, like every authorization entry point. Owners/billers see
// every client and the public-referral triage; a treating clinician sees only
// their OWN clients' referral needs (section A) and not the triage section.
export default async function AuthorizationsQueuePage() {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/billing/authorizations");
  if (!canUseAuthorizations(user.role)) notFound();

  const seesAll = isOwner(user.role) || isBiller(user.role);
  const [needs, submissions] = await Promise.all([
    listReferralNeeds(seesAll ? undefined : user.clinician.id),
    seesAll ? listReferralSubmissions("pending") : Promise.resolve([]),
  ]);
  const pending: PendingReferral[] = submissions.map((s) => ({
    id: s.id,
    patientName: `${s.patient.first} ${s.patient.last}`.trim(),
    referrerName: s.referrer.name,
    referrerOrg: s.referrer.org,
    insurerName: s.patient.insurerName,
    reason: s.reason,
    requestedClinician: s.requestedClinicianId ? (getClinician(s.requestedClinicianId)?.name ?? null) : null,
    attachmentCount: s.attachments.length,
    submittedAt: s.submittedAt,
  }));

  return (
    <div style={{ maxWidth: 960, margin: "0 auto", padding: "0 4px" }}>
      <Link href="/billing/clients" className="ls-back">← All clients</Link>
      <div style={{ margin: "10px 0 6px" }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>Authorizations</h1>
        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--muted)", maxWidth: 720 }}>
          New referrals from the public portal, plus clients who need an authorization because their insurer referral is expiring or has expired. Only insurers marked &ldquo;requires referral&rdquo; in Setup appear here.
        </p>
      </div>
      <AuthorizationsQueue needs={needs} pending={pending} />
    </div>
  );
}
