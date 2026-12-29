import { NextResponse } from "next/server";
import { getBillingUser, isOwner, isBiller } from "@/lib/billingRole";
import { canUseAuthorizations } from "@/lib/authorizations";
import { getReferralSubmission, setReferralStatus } from "@/lib/referralInbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Decline a pending referral (no client created). Owner/admin only.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!canUseAuthorizations(user.role)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (!(isOwner(user.role) || isBiller(user.role))) return NextResponse.json({ error: "Not allowed." }, { status: 403 });

  const sub = await getReferralSubmission(id);
  if (!sub) return NextResponse.json({ error: "Referral not found." }, { status: 404 });
  if (sub.status !== "pending") return NextResponse.json({ error: "This referral has already been handled." }, { status: 409 });

  await setReferralStatus(id, "declined", { decidedBy: user.clinician.id });
  return NextResponse.json({ ok: true });
}
