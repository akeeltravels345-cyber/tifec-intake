import Link from "next/link";
import { isSystemAdmin, type Clinician } from "@/lib/clinicians";
import { runsPeers } from "@/lib/peers";
import { listWaitlist } from "@/lib/scheduling";
import { listIntakeGaps } from "@/lib/intakeReminders";

// One shared navigation for the whole Schedule area. Replaces the per-page
// "← Back to my agenda" links and the calendar's "More" menu entries, so every
// scheduling screen is one click from every other. Manager-only tabs (Services,
// Waitlist, Settings) follow the same rule as those pages' own guards.
export type ScheduleTab = "calendar" | "availability" | "programs" | "services" | "waitlist" | "intake" | "insights" | "settings";

export default async function ScheduleTabs({
  me,
  active,
  seesAll,
  wide = false,
}: {
  me: Clinician;
  active?: ScheduleTab | null;
  /** Whether this person sees the whole practice's schedule (defaults to managers). */
  seesAll?: boolean;
  /** Full-width variant for the calendar, which spans the whole main area. */
  wide?: boolean;
}) {
  const manages = isSystemAdmin(me) || me.contact === "owner";
  const all = seesAll ?? manages;

  // Live counts for the badges. A failed lookup just hides the badge.
  const [waitlist, gaps] = await Promise.all([
    manages ? listWaitlist().catch(() => []) : Promise.resolve([]),
    listIntakeGaps(all ? undefined : me.id).catch(() => []),
  ]);
  const waiting = waitlist.filter((w) => w.status === "waiting" || w.status === "offered").length;

  const tabs: { key: ScheduleTab; label: string; href: string; badge?: number; show: boolean }[] = [
    { key: "calendar", label: "Calendar", href: "/schedule", show: true },
    { key: "availability", label: "Availability", href: "/schedule/hours", show: true },
    { key: "programs", label: "PEERS", href: "/schedule/programs", show: all || runsPeers(me) },
    { key: "services", label: "Services", href: "/scheduling/types", show: manages },
    { key: "waitlist", label: "Waitlist", href: "/scheduling/waitlist", badge: waiting, show: manages },
    { key: "intake", label: "Intake forms", href: "/schedule/intake", badge: gaps.length, show: true },
    { key: "insights", label: "Insights", href: "/schedule/stats", show: true },
    { key: "settings", label: "Settings", href: "/scheduling/settings", show: manages },
  ];

  return (
    <div className={`sched-tabs${wide ? " wide" : ""}`}>
      <div className="sched-eyebrow">Schedule</div>
      <nav className="sched-nav" aria-label="Schedule sections">
        {tabs.filter((t) => t.show).map((t) => (
          <Link key={t.key} href={t.href} className={t.key === active ? "on" : ""} aria-current={t.key === active ? "page" : undefined}>
            {t.label}
            {t.badge ? <span className="sched-bdg">{t.badge}</span> : null}
          </Link>
        ))}
      </nav>
    </div>
  );
}
