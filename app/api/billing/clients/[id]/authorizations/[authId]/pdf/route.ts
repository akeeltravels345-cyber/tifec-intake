import { getBillingUser, isBiller, isOwner } from "@/lib/billingRole";
import { getClient, clinicianSeesClient } from "@/lib/clients";
import { getAuthorization, canUseAuthorizations } from "@/lib/authorizations";
import { referralPdf } from "@/lib/authorizations/referralPdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Pixel-exact HSA referral PDF, built from the SAVED (clinician-edited) record.
// The original blank form is the untouched background; only the data is ours.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; authId: string }> }) {
  const { id, authId } = await params;
  const user = await getBillingUser();
  if (!user) return new Response("Not signed in.", { status: 401 });
  if (!canUseAuthorizations(user.role)) return new Response("Not found.", { status: 404 });

  const client = await getClient(id);
  if (!client) return new Response("Client not found.", { status: 404 });
  const seesAll = isBiller(user.role) || isOwner(user.role);
  if (!seesAll && !(await clinicianSeesClient(id, user.clinician.id))) return new Response("Not allowed.", { status: 403 });

  const auth = await getAuthorization(authId);
  if (!auth || auth.clientId !== id) return new Response("Authorization not found.", { status: 404 });

  const pdf = await referralPdf(auth.referral);
  const safe = `HSA Referral - ${client.last}, ${client.first}`.replace(/[^\w ,.-]/g, "").trim();
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${safe}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
