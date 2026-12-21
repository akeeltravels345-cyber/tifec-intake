import { redirect } from "next/navigation";
import { inScheduleBeta } from "@/lib/clinicians";
import { getBillingUser } from "@/lib/billingRole";
import { getClinician } from "@/lib/clinicians";
import { listIntakeGaps } from "@/lib/intakeReminders";
import { listAppointments } from "@/lib/scheduling";
import { caymanWhen } from "@/lib/caymanTime";
import { seesAllSchedule, isTreatingClinician } from "../layout";
import IntakeGaps from "@/components/scheduling/IntakeGaps";
import ScheduleTabs from "@/components/scheduling/ScheduleTabs";

export const dynamic = "force-dynamic";

const SOON_MS = 48 * 3600 * 1000; // flag anyone whose visit is within 48 hours

export default async function IntakePage() {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/schedule/intake");
  const me = user.clinician;
  const all = seesAllSchedule(me);
  if (!inScheduleBeta(me)) redirect("/today");

  const scopeId = all ? undefined : me.id;
  const gaps = await listIntakeGaps(scopeId);
  const now = Date.now();
  const rows = gaps.map((g) => ({
    id: g.id, clientName: g.clientName, serviceName: g.serviceName,
    clinicianName: all ? (getClinician(g.clinicianId)?.name || g.clinicianId) : "",
    whenText: caymanWhen(g.startAt),
    soon: Date.parse(g.startAt) - now <= SOON_MS,
    missingLabels: g.missingLabels, reminderSentAt: g.reminderSentAt ? caymanWhen(g.reminderSentAt) : null,
    hasEmail: g.hasEmail,
  }));

  // Summary for the boxes at the top. "Already completed" covers the same
  // 3-week window listIntakeGaps looks at, so the three numbers line up.
  const upcoming = await listAppointments({ from: new Date(now).toISOString(), to: new Date(now + 21 * 86400000).toISOString(), clinicianId: scopeId });
  const completed = upcoming.filter((a) => a.kind !== "block" && a.status !== "cancelled" && a.intakeStatus === "received").length;
  const soonCount = rows.filter((r) => r.soon).length;

  return (
    <div className="sh-wrap sched-page">
      <ScheduleTabs me={user.clinician} active="intake" seesAll={seesAllSchedule(user.clinician)} />
      <div className="sr">
        <div className="sr-head">
          <div>
            <h1 className="sr-h1">Intake to chase</h1>
            <p className="sr-sub">{all ? "Clients across the practice" : "Your clients"} with an appointment coming up who haven&apos;t finished their intake yet.</p>
          </div>
        </div>
        <div className="sr-tiles">
          <div className={`sr-tile ${rows.length ? "warn" : ""}`}><div className="sr-k">Still to come in</div><div className="sr-v">{rows.length}</div><div className="sr-s">in the next 3 weeks</div></div>
          <div className="sr-tile"><div className="sr-k">Appointment within 48 hours</div><div className="sr-v">{soonCount}</div><div className="sr-s">chase these first</div></div>
          <div className={`sr-tile ${completed ? "good" : ""}`}><div className="sr-k">Already completed</div><div className="sr-v">{completed}</div><div className="sr-s">forms in for upcoming visits</div></div>
        </div>
        <IntakeGaps rows={rows} showClinician={all} />
      </div>
    </div>
  );
}
