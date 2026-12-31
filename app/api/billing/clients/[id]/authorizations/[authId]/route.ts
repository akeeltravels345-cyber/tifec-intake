import { NextResponse } from "next/server";
import { getBillingUser, isBiller, isOwner } from "@/lib/billingRole";
import { getClient, clinicianSeesClient } from "@/lib/clients";
import { getAuthorization, updateAuthorization, deleteAuthorization, canUseAuthorizations, type AuthStatus } from "@/lib/authorizations";
import type { ReferralData } from "@/lib/authorizations/referralPdf";
import type { ROIData } from "@/lib/authorizations/roiPdf";
import type { AuthFormData } from "@/lib/authorizations/authFormPdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function gate(id: string, authId: string) {
  const user = await getBillingUser();
  if (!user) return { error: NextResponse.json({ error: "Not signed in." }, { status: 401 }) };
  if (!canUseAuthorizations(user.role)) return { error: NextResponse.json({ error: "Not found." }, { status: 404 }) };
  const client = await getClient(id);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  const seesAll = isBiller(user.role) || isOwner(user.role);
  if (!seesAll && !(await clinicianSeesClient(id, user.clinician.id))) return { error: NextResponse.json({ error: "Not allowed." }, { status: 403 }) };
  const auth = await getAuthorization(authId);
  if (!auth || auth.clientId !== id) return { error: NextResponse.json({ error: "Authorization not found." }, { status: 404 }) };
  return { user, auth };
}

// Save edited field values and/or status. The clinician's edits are what print.
export async function POST(req: Request, { params }: { params: Promise<{ id: string; authId: string }> }) {
  const { id, authId } = await params;
  const g = await gate(id, authId);
  if (g.error) return g.error;
  let body: { referral?: ReferralData; roi?: ROIData; authForm?: AuthFormData; status?: AuthStatus };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }
  const updated = await updateAuthorization(authId, { referral: body.referral, roi: body.roi, authForm: body.authForm, status: body.status });
  return NextResponse.json({ ok: true, updatedAt: updated?.updatedAt });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; authId: string }> }) {
  const { id, authId } = await params;
  const g = await gate(id, authId);
  if (g.error) return g.error;
  await deleteAuthorization(authId);
  return NextResponse.json({ ok: true });
}
