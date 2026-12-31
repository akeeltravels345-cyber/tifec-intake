import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getBillingUser, isBiller, isOwner } from "@/lib/billingRole";
import { getClient, clinicianSeesClient } from "@/lib/clients";
import { getAuthorization, canUseAuthorizations, AUTH_HSA_EMAIL_ENABLED } from "@/lib/authorizations";
import AuthorizationEditor from "@/components/billing/AuthorizationEditor";

export const dynamic = "force-dynamic";

export default async function AuthorizationEditPage({ params }: { params: Promise<{ id: string; authId: string }> }) {
  const { id, authId } = await params;
  const user = await getBillingUser();
  if (!user) redirect(`/login?next=/billing/clients/${id}/authorizations/${authId}`);
  if (!canUseAuthorizations(user.role)) notFound();

  const client = await getClient(id);
  if (!client) notFound();
  const seesAll = isBiller(user.role) || isOwner(user.role);
  if (!seesAll && !(await clinicianSeesClient(id, user.clinician.id))) redirect("/billing/clients");

  const auth = await getAuthorization(authId);
  if (!auth || auth.clientId !== id) notFound();

  return (
    <div style={{ maxWidth: 880, margin: "0 auto", padding: "0 4px" }}>
      <Link href={`/billing/clients/${id}`} className="ls-back">← Back to client</Link>
      <div style={{ margin: "10px 0 6px" }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>CINICO referral — {client.first} {client.last}</h1>
        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--muted)", maxWidth: 680 }}>
          Prefilled from the client record. Change or add anything below, then print. The HSA referral prints as an exact copy of the government form; the Release of Information prints on TIFEC letterhead. Both go out unsigned for a hand signature.
        </p>
      </div>
      <AuthorizationEditor clientId={id} authId={authId} initialReferral={auth.referral} initialRoi={auth.roi ?? {}} initialAuthForm={auth.authForm ?? { checks: {}, fields: {} }} updatedAt={auth.updatedAt} emailEnabled={AUTH_HSA_EMAIL_ENABLED} />
    </div>
  );
}
