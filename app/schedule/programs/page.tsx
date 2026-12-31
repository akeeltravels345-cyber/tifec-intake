import Link from "next/link";
import { redirect } from "next/navigation";
import { getBillingUser } from "@/lib/billingRole";
import { inScheduleBeta, isSystemAdmin, type Clinician } from "@/lib/clinicians";
import { runsPeers, isPeersProgram } from "@/lib/peers";
import { listAppointmentTypes } from "@/lib/scheduling";
import { listAllEnrollments } from "@/lib/peersPrograms";
import ScheduleTabs from "@/components/scheduling/ScheduleTabs";

export const dynamic = "force-dynamic";

const canManagePeers = (c: Clinician) =>
  isSystemAdmin(c) || c.contact === "owner" || c.id === "donnet-oconnor" || c.id === "nick-oconnor" || runsPeers(c);

export default async function PeersProgramsPage() {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/schedule/programs");
  const me = user.clinician;
  if (!inScheduleBeta(me)) redirect("/today");
  if (!canManagePeers(me)) redirect("/schedule");

  const [types, enrollments] = await Promise.all([listAppointmentTypes(), listAllEnrollments()]);
  const programs = types.filter(isPeersProgram);

  return (
    <>
      <ScheduleTabs me={me} active="programs" wide />
      <div style={{ maxWidth: 820, margin: "0 auto", padding: "4px 16px 40px" }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: "var(--ink,#15302f)", margin: "8px 0 2px" }}>PEERS Programs</h1>
        <p style={{ color: "var(--muted,#6b7e80)", fontSize: 14, margin: "0 0 18px", lineHeight: 1.5 }}>
          Enrol a student in a group once and they are added to every weekly session of that group, now and going forward.
          You can still add or remove anyone from a single session on the calendar.
        </p>

        {programs.length === 0 ? (
          <div style={{ border: "1px solid var(--line,#d7e3e4)", borderRadius: 12, padding: "22px 18px", background: "var(--card,#fff)", color: "var(--muted,#6b7e80)" }}>
            No PEERS groups found yet. A PEERS group is a group-capacity service (more than one seat) whose name includes &ldquo;PEERS&rdquo;.
            Create one under <Link href="/scheduling/types" style={{ color: "var(--teal-deep,#176b3a)", fontWeight: 600 }}>Services</Link>, then come back here.
          </div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {programs.map((t) => {
              const count = (enrollments[t.id] || []).length;
              return (
                <Link key={t.id} href={`/schedule/programs/${t.id}`}
                  style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, textDecoration: "none",
                    border: "1px solid var(--line,#d7e3e4)", borderRadius: 12, padding: "16px 18px", background: "var(--card,#fff)" }}>
                  <span>
                    <span style={{ display: "block", fontWeight: 700, fontSize: 16, color: "var(--ink,#15302f)" }}>{t.name}</span>
                    <span style={{ display: "block", fontSize: 13, color: "var(--muted,#6b7e80)", marginTop: 2 }}>
                      {count === 0 ? "No students enrolled yet" : `${count} student${count === 1 ? "" : "s"} enrolled`} · {t.capacity} seats
                    </span>
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 14, color: "var(--teal-deep,#176b3a)", background: "var(--teal-tint,#e2f0ef)", borderRadius: 999, padding: "4px 12px" }}>{count}</span>
                    <span aria-hidden style={{ color: "var(--muted,#6b7e80)", fontSize: 20 }}>›</span>
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
