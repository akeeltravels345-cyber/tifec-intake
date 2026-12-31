import { redirect } from "next/navigation";
import { getBillingUser } from "@/lib/billingRole";
import { inScheduleBeta, isSystemAdmin, type Clinician } from "@/lib/clinicians";
import { runsPeers, isPeersProgram } from "@/lib/peers";
import { listAppointmentTypes, listAppointments } from "@/lib/scheduling";
import { listEnrollment } from "@/lib/peersPrograms";
import ScheduleTabs from "@/components/scheduling/ScheduleTabs";
import PeersProgramManager from "@/components/scheduling/PeersProgramManager";

export const dynamic = "force-dynamic";

const canManagePeers = (c: Clinician) =>
  isSystemAdmin(c) || c.contact === "owner" || c.id === "donnet-oconnor" || c.id === "nick-oconnor" || runsPeers(c);

export default async function PeersProgramPage({ params }: { params: Promise<{ typeId: string }> }) {
  const { typeId } = await params;
  const user = await getBillingUser();
  if (!user) redirect(`/login?next=/schedule/programs/${typeId}`);
  const me = user.clinician;
  if (!inScheduleBeta(me)) redirect("/today");
  if (!canManagePeers(me)) redirect("/schedule");

  const types = await listAppointmentTypes();
  const t = types.find((x) => x.id === typeId);
  if (!t || !isPeersProgram(t)) redirect("/schedule/programs");

  const [students, appts] = await Promise.all([
    listEnrollment(typeId),
    listAppointments({ from: new Date().toISOString() }),
  ]);
  const upcoming = appts
    .filter((a) => a.typeId === typeId && a.kind === "appointment" && a.status !== "cancelled" && a.capacity > 1)
    .map((a) => ({ id: a.id, startAt: a.startAt, attendees: (a.attendees || []).length, capacity: a.capacity }));

  return (
    <>
      <ScheduleTabs me={me} active="programs" wide />
      <PeersProgramManager
        program={{ id: t.id, name: t.name, capacity: t.capacity }}
        initialStudents={students}
        initialUpcoming={upcoming}
      />
    </>
  );
}
