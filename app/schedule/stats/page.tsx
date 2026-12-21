import { redirect } from "next/navigation";
import { inScheduleBeta, isSystemAdmin } from "@/lib/clinicians";
import { getBillingUser } from "@/lib/billingRole";
import { getClinician, CLINICIANS } from "@/lib/clinicians";
import { schedulingStats, monthlyCapacityMinutes } from "@/lib/scheduling";
import { waitlistStats } from "@/lib/waitlistOffers";
import { caymanYearMonth } from "@/lib/caymanTime";
import { consultFunnel } from "@/lib/consultFunnel";
import ScheduleTabs from "@/components/scheduling/ScheduleTabs";
import MonthNav from "@/components/billing/MonthNav";
import { seesAllSchedule, isTreatingClinician } from "../layout";

export const dynamic = "force-dynamic";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function StatsPage({ searchParams }: { searchParams: Promise<{ y?: string; m?: string }> }) {
  const user = await getBillingUser();
  if (!user) redirect("/login?next=/schedule/stats");
  const me = user.clinician;
  const all = seesAllSchedule(me);
  if (!inScheduleBeta(me)) redirect("/today");

  const sp = await searchParams;
  const nowYM = caymanYearMonth();
  const year = Number(sp.y) || nowYM.year;
  const month = Number(sp.m) || nowYM.month;
  // Owner / Donnet / admin see the whole practice; a clinician sees just their own.
  const scopeId = all ? undefined : me.id;
  // Clinicians whose hours make up the capacity denominator for utilization.
  const treats = (c: typeof CLINICIANS[number]) => !!c.test || (!c.intakeHidden && c.contact !== "biller" && c.contact !== "admin");
  const capacityIds = all ? CLINICIANS.filter(treats).map((c) => c.id) : [me.id];
  // Cayman-midnight month window (UTC-5) for waitlist offers made this month.
  const monthStart = new Date(Date.UTC(year, month - 1, 1, 5, 0)).toISOString();
  const monthEnd = new Date(Date.UTC(year, month, 1, 5, 0)).toISOString();
  const [s, capacityMin, wl] = await Promise.all([
    schedulingStats(year, month, scopeId),
    monthlyCapacityMinutes(capacityIds, year, month),
    waitlistStats(monthStart, monthEnd, scopeId),
  ]);
  // Practice-level extras (free consultation funnel, where clients come from)
  // were a separate "Scheduling insights" page; now they sit at the bottom of
  // this one for the owner and admin only.
  const manages = isSystemAdmin(me) || me.contact === "owner";
  const funnel = manages ? await consultFunnel(year, month) : null;
  const maxSource = Math.max(1, ...s.bySource.map((x) => x.count));
  const maxChannel = Math.max(1, ...s.byChannel.map((x) => x.count));
  const hasMarketing = s.bySource.length > 0 || s.byChannel.length > 0;
  const utilization = capacityMin > 0 ? Math.round((s.bookedMinutes / capacityMin) * 1000) / 10 : 0;
  const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  const hrs = (min: number) => `${Math.round(min / 6) / 10}h`;

  const maxType = Math.max(1, ...s.popularTypes.map((t) => t.count));
  const maxClin = Math.max(1, ...s.byClinician.map((c) => c.count));
  const maxDow = Math.max(1, ...s.byWeekday);
  const busiestIdx = s.byWeekday.reduce((best, n, i) => (n > s.byWeekday[best] ? i : best), 0);
  const scopeLabel = all ? "the whole practice" : "you";

  const Tile = ({ k, v, sub, tone }: { k: string; v: string | number; sub?: string; tone?: string }) => (
    <div className={`sr-tile ${tone || ""}`}><div className="sr-k">{k}</div><div className="sr-v">{v}</div>{sub && <div className="sr-s">{sub}</div>}</div>
  );

  return (
    <div className="sh-wrap sched-page">
      <ScheduleTabs me={user.clinician} active="insights" seesAll={seesAllSchedule(user.clinician)} />
      <div className="sr">
        <div className="sr-head">
          <div>
            <h1 className="sr-h1">Insights</h1>
            <p className="sr-sub">Appointments and clients for {scopeLabel} in {MONTHS[month - 1]} {year}.</p>
          </div>
          <MonthNav year={year} month={month} path="/schedule/stats" />
        </div>

        {s.total === 0 ? (
          <p className="sr-empty">No appointments in {MONTHS[month - 1]} yet. They&apos;ll show here as they&apos;re booked, or pick another month.</p>
        ) : (
          <>
            <div className="sr-tiles">
              <Tile k="Booked this month" v={s.total} sub={`${s.upcoming} upcoming · ${s.seen} seen`} />
              <Tile k="Utilization" v={`${utilization}%`} sub={capacityMin > 0 ? `${hrs(s.bookedMinutes)} of ${hrs(capacityMin)} booked` : "Set your hours to track this"} tone={utilization >= 70 ? "good" : ""} />
              <Tile k="Booked value" v={money(s.bookedValue)} sub={`${money(s.seenValue)} from sessions seen`} />
              <Tile k="New clients" v={s.newClients} sub={`${s.returningClients} returning · ${s.totalClients} total`} tone="good" />
              <Tile k="Booked online" v={s.clientBookings} sub={`${s.staffBookings} added by staff`} />
              <Tile k="No-shows" v={s.noShow} sub={`${s.noShowRate}% of kept`} tone={s.noShow ? "warn" : ""} />
              <Tile k="Cancelled" v={s.cancelled} sub={`${s.cancelRate}% of booked`} tone={s.cancelled ? "warn" : ""} />
            </div>

            {(wl.offered > 0 || wl.waiting > 0) && (
              <div className="sr-card">
                <h2>Waitlist auto-fill</h2>
                <p className="sr-sub" style={{ margin: "0 0 12px" }}>When a slot is cancelled, matching people on the waitlist are emailed automatically and the first to claim it gets booked.</p>
                <div className="sr-tiles">
                  <Tile k="Slots offered" v={wl.offered} sub="freed slots sent to the waitlist" />
                  <Tile k="Filled from waitlist" v={wl.filled} sub={`${wl.fillRate}% of slots offered`} tone={wl.filled ? "good" : ""} />
                  <Tile k="Offer emails sent" v={wl.notified} sub="to matching people" />
                  <Tile k="Waiting now" v={wl.waiting} sub="currently on the list" />
                </div>
              </div>
            )}

            <div className="sr-cols">
              <div className="sr-card">
                <h2>Most popular services</h2>
                {s.popularTypes.slice(0, 8).map((t) => (
                  <div key={t.typeId || "none"} className="sr-bar">
                    <span className="sr-barlabel">{t.name}</span>
                    <span className="sr-bartrack"><i style={{ width: `${(t.count / maxType) * 100}%`, background: t.color }} /></span>
                    <span className="sr-barval">{t.count}</span>
                  </div>
                ))}
              </div>

              {all && s.byClinician.length > 1 && (
                <div className="sr-card">
                  <h2>By clinician</h2>
                  {s.byClinician.map((c) => (
                    <div key={c.clinicianId} className="sr-bar">
                      <span className="sr-barlabel">{getClinician(c.clinicianId)?.name || "Other / former"}</span>
                      <span className="sr-bartrack"><i style={{ width: `${(c.count / maxClin) * 100}%` }} /></span>
                      <span className="sr-barval">{c.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="sr-card">
              <h2>Bookings by weekday</h2>
              <div className="sr-week">
                {s.byWeekday.map((n, i) => (
                  <div key={i} className={`sr-daycol${i === busiestIdx && n > 0 ? " busiest" : ""}`}>
                    <div className="sr-daybar"><i style={{ height: `${(n / maxDow) * 100}%` }} /></div>
                    <div className="sr-daynum">{n}</div>
                    <div className="sr-dayname">{DOW[i]}</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {manages && (
          <>
            <h2 className="sr-section">Practice growth</h2>
        <div className="sr-card">
          <h2>Free consultation funnel</h2>
          <p className="sr-sub">Free Online Consultations &rarr; verified leads (booked, not cancelled or a no-show) &rarr; converted to paying clients (cash collected in billing). Each person is counted once.</p>
          {funnel!.allTime.consults === 0 ? (
            <p className="sr-sub" style={{ margin: 0 }}>No free consultations booked yet. They&rsquo;ll show here as people book them.</p>
          ) : (
            <>
              <h3 className="sr-subh">All time</h3>
              <div className="sr-tiles">
                <Tile k="Consults" v={funnel!.allTime.consults} sub={`${funnel!.allTime.bookings} booking${funnel!.allTime.bookings === 1 ? "" : "s"}`} />
                <Tile k="Verified leads" v={funnel!.allTime.verifiedLeads} sub={`${funnel!.allTime.leadRate}% of consults`} tone="good" />
                <Tile k="Converted" v={funnel!.allTime.converted} sub={`${funnel!.allTime.convRate}% of leads`} tone={funnel!.allTime.converted ? "good" : ""} />
              </div>
              <h3 className="sr-subh" style={{ marginTop: 18 }}>{MONTHS[month - 1]} {year}</h3>
              <div className="sr-tiles">
                <Tile k="Consults" v={funnel!.month.consults} sub={`${funnel!.month.bookings} booking${funnel!.month.bookings === 1 ? "" : "s"}`} />
                <Tile k="Verified leads" v={funnel!.month.verifiedLeads} sub={`${funnel!.month.leadRate}% of consults`} />
                <Tile k="Converted" v={funnel!.month.converted} sub={`${funnel!.month.convRate}% of leads`} />
              </div>
              <p className="sr-sub" style={{ marginBottom: 0 }}>Conversions often land a month or two after the consult, so a single month&rsquo;s rate climbs over time, and the all-time figures are the truest read.</p>
            </>
          )}
        </div>

        <div className="sr-card">
          <h2>Where clients come from</h2>
          {!hasMarketing ? (
            <p className="sr-sub" style={{ margin: 0 }}>
              Nothing yet for {MONTHS[month - 1]}. New clients are asked &ldquo;How did you hear about us?&rdquo; when they book online, and every online booking records the channel it came from (a link&rsquo;s <code>?utm_source=</code> / <code>?src=</code> tag, or the referring site). Returning clients aren&rsquo;t asked, and staff-entered bookings have no channel, so this fills in as new people book themselves.
            </p>
          ) : (
            <div className="sr-cols">
              <div>
                <h3 className="sr-subh">How did you hear about us? <span className="sr-sub">new clients</span></h3>
                {s.bySource.length === 0
                  ? <p className="sr-sub" style={{ margin: 0 }}>No new-client answers this month.</p>
                  : s.bySource.map((x) => (
                      <div key={x.source} className="sr-bar">
                        <span className="sr-barlabel">{x.source}</span>
                        <span className="sr-bartrack"><i style={{ width: `${(x.count / maxSource) * 100}%`, background: "var(--teal, #2f8e93)" }} /></span>
                        <span className="sr-barval">{x.count}</span>
                      </div>
                    ))}
              </div>
              <div>
                <h3 className="sr-subh">Booking channel <span className="sr-sub">auto-tracked</span></h3>
                {s.byChannel.length === 0
                  ? <p className="sr-sub" style={{ margin: 0 }}>No tracked channels this month.</p>
                  : s.byChannel.map((x) => (
                      <div key={x.channel} className="sr-bar">
                        <span className="sr-barlabel">{x.channel}</span>
                        <span className="sr-bartrack"><i style={{ width: `${(x.count / maxChannel) * 100}%`, background: "var(--indigo, #5b63b7)" }} /></span>
                        <span className="sr-barval">{x.count}</span>
                      </div>
                    ))}
              </div>
            </div>
          )}
        </div>
          </>
        )}
      </div>
    </div>
  );
}
