import { redirect } from "next/navigation";
import { inScheduleBeta } from "@/lib/clinicians";
import { headers } from "next/headers";
import { getBillingUser } from "@/lib/billingRole";
import { listConnections, zoomOAuthConfigured, googleOAuthConfigured } from "@/lib/videoConnections";
import VideoConnections from "@/components/scheduling/VideoConnections";
import CalendarSubscribe from "@/components/scheduling/CalendarSubscribe";
import BusyFeeds from "@/components/scheduling/BusyFeeds";
import { calendarFeedPath } from "@/lib/calendarFeed";
import { getAvailability } from "@/lib/scheduling";
import { getClinicianPrefs } from "@/lib/clinicianPrefs";
import { hasGoogleConnection } from "@/lib/videoConnections";
import AgendaPref from "@/components/scheduling/AgendaPref";
import PushToggle from "@/components/scheduling/PushToggle";
import { seesAllSchedule, isTreatingClinician } from "../layout";
import ScheduleTabs from "@/components/scheduling/ScheduleTabs";

export const dynamic = "force-dynamic";

// A clinician connects their OWN Zoom / Google Meet here. Virtual bookings then
// get a meeting link created on their account automatically.
export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/schedule/connections");
  const me = user.clinician;
  if (!inScheduleBeta(me)) redirect("/today");

  const [conns, sp, h, av, googleConnected, prefs] = await Promise.all([listConnections(me.id), searchParams, headers(), getAvailability(me.id), hasGoogleConnection(me.id), getClinicianPrefs(me.id)]);
  const initial = conns.map((c) => ({ provider: c.provider, accountEmail: c.accountEmail, preferred: c.preferred }));
  const origin = process.env.APP_URL?.replace(/\/$/, "") || `${h.get("x-forwarded-proto") || "https"}://${h.get("host")}`;
  const feedUrl = `${origin}${calendarFeedPath(me.id)}`;

  return (
    <div className="sh-wrap sched-page">
      <ScheduleTabs me={user.clinician} seesAll={seesAllSchedule(user.clinician)} />
      <VideoConnections
        initial={initial}
        configured={{ zoom: zoomOAuthConfigured(), google: googleOAuthConfigured() }}
        notice={{ connected: sp.connected || "", error: sp.error || "" }}
        comingSoon={false}
      />
      <CalendarSubscribe url={feedUrl} />
      <BusyFeeds initialFeeds={av.busyFeeds} googleConnected={googleConnected} />
      <AgendaPref dailyAgenda={prefs.dailyAgenda} newBookings={prefs.newBookings} />
      <PushToggle />
    </div>
  );
}
