import { NextResponse } from "next/server";
import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin, type Clinician } from "@/lib/clinicians";
import { listClients, listAllClients } from "@/lib/clients";

export const dynamic = "force-dynamic";

// Minimal client directory for the staff appointment form's name typeahead: booking
// a known client fills their email and links the exact record, so confirmations and
// reminders actually reach them. Scoped to what the signed-in user may see — a
// treating clinician gets their own roster; owner/admin/Donnet/Nick get everyone.
// Read-only; returns name + best contact email/phone only (no diagnoses, notes, etc).
const isTreating = (c: Clinician) => !!c.test || (!c.intakeHidden && c.contact !== "biller" && c.contact !== "admin");
const seesAllSchedule = (c: Clinician) => isSystemAdmin(c) || c.contact === "owner" || c.id === "donnet-oconnor" || c.id === "nick-oconnor";

export async function GET() {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const me = user.clinician;
  const schedAll = seesAllSchedule(me);
  if (!schedAll && !isTreating(me)) return NextResponse.json({ error: "Not permitted." }, { status: 403 });
  try {
    const clients = schedAll ? await listAllClients() : await listClients(me.id);
    const out = clients
      .map((c) => ({
        id: c.id,
        name: `${c.first} ${c.last}`.trim(),
        email: (c.profile.email || c.profile.guardian?.email || "").trim(),
        phone: (c.profile.phone || c.profile.guardian?.phone || "").trim(),
      }))
      .filter((c) => c.name);
    return NextResponse.json({ clients: out });
  } catch {
    return NextResponse.json({ clients: [] });
  }
}
