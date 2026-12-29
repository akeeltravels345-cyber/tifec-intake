import { NextResponse } from "next/server";
import { getBillingUser, billingRoleOf, isOwner, isBiller } from "@/lib/billingRole";
import { canUseAuthorizations } from "@/lib/authorizations";
import { getReferralSubmission, setReferralStatus } from "@/lib/referralInbox";
import { addClients } from "@/lib/clients";
import { reassignDocsClient } from "@/lib/clientDocs";
import { listInsurers } from "@/lib/billing";
import { CLINICIANS } from "@/lib/clinicians";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Accept a pending referral: create/link the client (under the requested clinician
// if named, else the owner, who can reassign), re-point the uploaded documents to
// that client, and mark the submission accepted. Owner/admin only.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!canUseAuthorizations(user.role)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  // Distributing a new public referral is an owner/biller triage action.
  if (!(isOwner(user.role) || isBiller(user.role))) return NextResponse.json({ error: "Not allowed." }, { status: 403 });

  const sub = await getReferralSubmission(id);
  if (!sub) return NextResponse.json({ error: "Referral not found." }, { status: 404 });
  if (sub.status !== "pending") return NextResponse.json({ error: "This referral has already been handled." }, { status: 409 });

  // Who the new client is assigned to: the requested clinician if valid, else the
  // practice owner (who then reassigns), else whoever is acting.
  const owner = CLINICIANS.find((c) => c.contact === "owner") || CLINICIANS.find((c) => billingRoleOf(c) === "owner");
  const target = sub.requestedClinicianId && CLINICIANS.some((c) => c.id === sub.requestedClinicianId)
    ? sub.requestedClinicianId
    : (owner?.id ?? user.clinician.id);

  // Best-effort match of the free-text insurer name to a configured insurer.
  const insurers = await listInsurers();
  const insurerId = sub.patient.insurerName
    ? insurers.find((i) => i.name.trim().toLowerCase() === sub.patient.insurerName!.trim().toLowerCase())?.id ?? null
    : null;

  let clientId: string | null = null;
  try {
    const { ids } = await addClients(target, [{
      first: sub.patient.first,
      last: sub.patient.last,
      insurerId,
      profile: {
        dob: sub.patient.dob || undefined,
        phone: sub.patient.phone || undefined,
        email: sub.patient.email || undefined,
        insurance: sub.patient.memberId ? { memberId: sub.patient.memberId } : undefined,
      },
    }]);
    clientId = ids[0] ?? null;
  } catch (err) {
    console.error("referral accept -> addClients failed:", err);
    return NextResponse.json({ error: "Could not create the client. Please try again." }, { status: 500 });
  }

  // Move the uploaded documents from the referral key onto the real client so
  // they show in the client's Documents. Best-effort.
  if (clientId) {
    try { await reassignDocsClient(`referral:${sub.id}`, clientId); }
    catch (err) { console.error("referral accept -> reassign docs failed:", err); }
  }

  await setReferralStatus(id, "accepted", { clientId: clientId ?? undefined, decidedBy: user.clinician.id });
  return NextResponse.json({ ok: true, clientId });
}
