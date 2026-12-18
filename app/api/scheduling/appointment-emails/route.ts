import { NextResponse } from "next/server";
import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin, type Clinician } from "@/lib/clinicians";
import { getAppointment } from "@/lib/scheduling";
import { getClient, findClientIdByEmail } from "@/lib/clients";

export const dynamic = "force-dynamic";

// The same email history shown on the client's profile, for the appointment that
// `id` names. Resolves the appointment's linked client (by hub id, else by the
// booking email) and returns their "Emails sent" log. Scoped: the appointment's
// own clinician, the owner, Donnet and the admin.
const seesAll = (c: Clinician) => isSystemAdmin(c) || c.contact === "owner" || c.id === "donnet-oconnor" || c.id === "nick-oconnor";

export async function GET(req: Request) {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const me = user.clinician;

  const id = new URL(req.url).searchParams.get("id") || "";
  if (!id) return NextResponse.json({ error: "Missing appointment id." }, { status: 400 });
  const appt = await getAppointment(id);
  if (!appt || appt.kind === "block") return NextResponse.json({ emails: [], clientId: null });
  if (!seesAll(me) && appt.clinicianId !== me.id) return NextResponse.json({ error: "Not permitted." }, { status: 403 });

  const clientId = appt.clientId || (appt.clientEmail ? await findClientIdByEmail(appt.clientEmail) : null);
  if (!clientId) return NextResponse.json({ emails: [], clientId: null });
  const client = await getClient(clientId);
  const emails = [...(client?.profile.sentEmails ?? [])]
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((e) => ({ id: e.id, at: e.at, kind: e.kind, subject: e.subject, to: e.to, ok: e.ok, reason: e.reason }));
  return NextResponse.json({ emails, clientId });
}
