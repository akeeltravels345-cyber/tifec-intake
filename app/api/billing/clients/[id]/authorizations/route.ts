import { NextResponse } from "next/server";
import { getBillingUser, isBiller, isOwner } from "@/lib/billingRole";
import { getClient, clinicianSeesClient } from "@/lib/clients";
import { getClinician } from "@/lib/clinicians";
import { listInsurers, listSessions } from "@/lib/billing";
import { listAuthorizations, createAuthorization, buildReferralPrefill, buildRoiPrefill, buildAuthPrefill, deriveAuthSummary, canUseAuthorizations } from "@/lib/authorizations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function gate(id: string) {
  const user = await getBillingUser();
  if (!user) return { error: NextResponse.json({ error: "Not signed in." }, { status: 401 }) };
  if (!canUseAuthorizations(user.role)) return { error: NextResponse.json({ error: "Not found." }, { status: 404 }) };
  const client = await getClient(id);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  const seesAll = isBiller(user.role) || isOwner(user.role);
  if (!seesAll && !(await clinicianSeesClient(id, user.clinician.id))) return { error: NextResponse.json({ error: "Not allowed." }, { status: 403 }) };
  return { user, client };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gate(id);
  if (g.error) return g.error;
  return NextResponse.json({ authorizations: await listAuthorizations(id) });
}

// Start a new authorization: prefilled from the client record, saved as a draft.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gate(id);
  if (g.error) return g.error;
  const clinicianName = getClinician(g.user.clinician.id)?.name ?? g.user.clinician.name ?? g.user.clinician.id;
  const referral = buildReferralPrefill(g.client, clinicianName);
  const roi = buildRoiPrefill(g.client, clinicianName);
  // Auto-derive the HSA Summary Report from this client's logged sessions.
  const seesAll = isBiller(g.user.role) || isOwner(g.user.role);
  const [insurers, sessions] = await Promise.all([
    listInsurers(),
    seesAll ? listSessions({ clientId: id }) : listSessions({ clientId: id, clinicianId: g.user.clinician.id }),
  ]);
  const insurerName = g.client.insurerId ? insurers.find((i) => i.id === g.client.insurerId)?.name ?? "" : "";
  const authForm = buildAuthPrefill(g.client, { clinicianName, insurerName, summary: deriveAuthSummary(sessions) });
  const auth = await createAuthorization(id, referral, roi, authForm, g.user.clinician.id);
  return NextResponse.json({ id: auth.id });
}
