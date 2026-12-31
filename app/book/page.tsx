import { CLINICIANS, publicBookableClinicians, isBookableClinician, offersFreeConsult } from "@/lib/clinicians";
import { listAppointmentTypes, getSchedulingSettings, listAppointments } from "@/lib/scheduling";
import { listInsurers, getPracticeConfig } from "@/lib/billing";
import { isPeersService } from "@/lib/peers";
import BookingFlow from "@/components/booking/BookingFlow";

export const dynamic = "force-dynamic";

const PREVIEW = "peek";

export default async function BookPage({ searchParams }: { searchParams: Promise<{ preview?: string; type?: string; clinician?: string }> }) {
  const sp = await searchParams;
  // Public booking. The page keeps passing the internal token to its own /api/book
  // routes (below), so a clean link like /book?clinician=shion just works.

  // Public picker + "any available". A private clinician (Nick) is added only
  // when reached by a direct ?clinician=<id> link, so he stays off the picker.
  const publicList = publicBookableClinicians();
  const requested = sp.clinician ? CLINICIANS.find((c) => c.id === sp.clinician && isBookableClinician(c)) : undefined;
  const bookable = requested && !publicList.some((c) => c.id === requested.id) ? [...publicList, requested] : publicList;

  const [types, insurers, cfg, settings] = await Promise.all([listAppointmentTypes(), listInsurers(), getPracticeConfig(), getSchedulingSettings()]);

  // Which clinicians a service may be booked with, when it's restricted:
  //   • a group program (e.g. PEERS groups) → the clinicians who actually HOST
  //     its upcoming sessions (derived from the schedule, not hardcoded);
  //   • any PEERS service (groups AND the 1:1 trainings) → the PEERS providers,
  //     i.e. public clinicians who handle the PEERS intake. Today that's only
  //     Sofia; add the form to another clinician and they're offered too.
  // Everything else is bookable with anyone (undefined below).
  const upcoming = await listAppointments({ from: new Date().toISOString() });
  const hostsByType = new Map<string, Set<string>>();
  for (const a of upcoming) {
    if (a.kind !== "appointment" || (a.capacity || 1) <= 1 || a.status === "cancelled") continue;
    if (!a.typeId || !a.clinicianId) continue;
    if (!hostsByType.has(a.typeId)) hostsByType.set(a.typeId, new Set());
    hostsByType.get(a.typeId)!.add(a.clinicianId);
  }
  const peersProviderIds = bookable.filter((c) => c.forms?.includes("peers-intake")).map((c) => c.id);
  const allowedClinicianIdsFor = (t: { id: string; name: string; capacity: number }): string[] | undefined => {
    if ((t.capacity || 1) > 1 && hostsByType.has(t.id)) return [...hostsByType.get(t.id)!];
    if (isPeersService(t.name) && peersProviderIds.length > 0) return peersProviderIds;
    return undefined;
  };

  return (
    <BookingFlow
      practiceName={cfg.provider?.practiceName || "TIFEC · Essential Care"}
      welcome={settings.booking.welcome}
      accent={settings.booking.accent}
      policy={settings.booking.policy}
      types={types.filter((t) => t.active).map((t) => ({
        id: t.id, name: t.name, category: t.category, description: t.description, durationMin: t.durationMin, price: t.price,
        mode: t.mode, color: t.color, capacity: t.capacity, hasIntake: !!t.intakeFormKey, newClientIntakeOnly: t.newClientIntakeOnly, questions: t.questions,
        allowedClinicianIds: allowedClinicianIdsFor(t),
      }))}
      clinicians={bookable.map((c) => ({ id: c.id, name: c.name, credentials: c.credentials, photo: c.photo, freeConsult: offersFreeConsult(c) }))}
      insurers={insurers.map((i) => ({ id: i.id, name: i.name }))}
      preview={PREVIEW}
      initialTypeId={sp.type}
      initialClinician={sp.clinician}
    />
  );
}
