"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Worklist from "@/components/today/Worklist";
import FeatureSpotlight from "@/components/billing/FeatureSpotlight";
import type { BuilderTask } from "@/lib/builderTasks";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money0 = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface ClinRow {
  id: string; name: string; role: string; appts: number;
  collected: number; owed: number; payout: number;
  revenueGenerated: number; billed: number; outstandingThisMonth: number; copay: number; uncollectedCopay: number; waivedCopay: number;
  /** The admin's row (Akeel): payout is his fixed monthly services fee and the row
   *  links to his services invoice rather than a clinical-detail page. */
  servicesInvoice?: boolean;
  /** The biller's row (Nick): payout is his commission and the row links to his
   *  payout statement rather than a clinical-detail page. */
  billerStatement?: boolean;
}
export interface OverviewData {
  year: number; month: number; monthName: string; prevMonthName: string;
  earned: number; earnedCollected: number; earnedOwed: number; earnedDelta: number | null;
  cashTotal: number; cashCopays: number; cashInsurance: number; cashRollover: number;
  bottom: { cashCollected: number; payouts: number; billerCommission: number; billerFromClinicians: number; billerFromCompany: number; billerCommissionPct: number; runningExpenses: number; servicesInvoice: number; net: number; outstanding: number; projectedNet: number; processingFee: number; processingFeePct: number; processingFeeBase: number; processingFeeApplied: boolean; netAfterProcessing: number };
  servicesInvoice?: { payee: string; total: number } | null; // the admin's fixed monthly services invoice (Akeel)
  processingFeeStart?: string | null; // date the 2% platform fee became a real deduction
  isAdmin?: boolean; // the builder/admin sees the platform processing-fee line
  builderTasks?: BuilderTask[]; // the viewer's own worklist mounted on the overview
  worklistChip?: string; // chip label on the worklist ("Private" / "Admin only")
  trend: { label: string; value: number; current: boolean }[];
  expenses: { name: string; detail: string; amount: number; breakdown?: { label: string; amount: number }[] }[];
  expensesTotal: number;
  insurers: { id: string; name: string; count: number; amount: number; oldestDays: number }[];
  insurersTotal: number;
  clinicians: ClinRow[];
  appointments: number;
  uncollectedCopay: number; // practice-wide co-pays due but not collected — still owed
  waivedCopay: number;      // practice-wide co-pays deliberately waived (written off)
  contractualWriteoff: number; // practice-wide insurance contractual write-offs
  writeDown: number;           // practice-wide insurance write-downs
}

function TrendChart({ pts }: { pts: { label: string; value: number; current: boolean }[] }) {
  const W = 460, H = 120, pad = 8;
  const max = Math.max(1, ...pts.map((p) => p.value));
  const min = Math.min(...pts.map((p) => p.value)) * 0.85;
  const x = (i: number) => pad + (i * (W - 2 * pad)) / Math.max(1, pts.length - 1);
  const y = (v: number) => H - pad - ((v - min) / Math.max(1, max - min)) * (H - 2 * pad);
  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${H - pad} L${x(0).toFixed(1)},${H - pad} Z`;
  const cur = pts.map((p, i) => ({ p, i })).find((o) => o.p.current);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="none" style={{ height: 120, overflow: "visible" }} aria-hidden="true">
      <defs><linearGradient id="tgrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2F8E93" stopOpacity="0.16" /><stop offset="1" stopColor="#2F8E93" stopOpacity="0" /></linearGradient></defs>
      <path d={area} fill="url(#tgrad)" />
      <path d={line} fill="none" stroke="#2F8E93" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {cur && <circle cx={x(cur.i)} cy={y(cur.p.value)} r="5.5" fill="#fff" stroke="#2E3192" strokeWidth="3" />}
    </svg>
  );
}

export default function OverviewClient({ data }: { data: OverviewData }) {
  const router = useRouter();
  const [sort, setSort] = useState<"collected" | "owed" | "payout">("collected");
  const [exportOpen, setExportOpen] = useState(false);

  const go = (y: number, m: number) => router.push(`/billing/overview?y=${y}&m=${m}`);
  const prev = () => (data.month === 1 ? go(data.year - 1, 12) : go(data.year, data.month - 1));
  const next = () => (data.month === 12 ? go(data.year + 1, 1) : go(data.year, data.month + 1));

  const clinicians = useMemo(() => {
    const c = [...data.clinicians];
    c.sort((a, b) => (sort === "owed" ? b.owed - a.owed : sort === "payout" ? b.payout - a.payout : b.collected - a.collected));
    return c;
  }, [data.clinicians, sort]);

  const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);
  const insMax = Math.max(1, ...data.insurers.map((i) => i.amount));
  const feeSince = data.processingFeeStart ? new Date(data.processingFeeStart + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";

  return (
    <>
      {!data.isAdmin && (
        <FeatureSpotlight
          id="owner-scheduling-hipaa"
          title="Two new things for you"
          body="You can now open the practice Scheduling calendar from the menu, and track HIPAA compliance under Team → HIPAA."
          href="/scheduling/calendar"
          cta="Open scheduling"
          times={4}
        />
      )}
      <div className="bo-topbar">
        <div>
          <h1 className="bo-h1">Business overview</h1>
          <p className="bo-sub">The whole practice, {data.monthName} {data.year} · amounts in KYD</p>
        </div>
        <div className="bo-toolbar">
          <div className="bo-qa">
            <Link href="/billing/sessions/new" className="bo-qab pri"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M12 5v14M5 12h14" /></svg>Log a session</Link>
            <button className="bo-qab" onClick={() => setExportOpen(true)}>Export month</button>
            <Link href="#by-clinician" className="bo-qab">Payout statements</Link>
          </div>
          <div className="bo-month">
            <button className="bo-mbtn" onClick={prev} aria-label="Previous month">‹</button>
            <button className="bo-mbtn on">{data.monthName} {data.year}</button>
            <button className="bo-mbtn" onClick={next} aria-label="Next month">›</button>
          </div>
        </div>
      </div>

      {/* Hero: one gradient banner — earned, its collected/owed split, and the
          cash that actually arrived this month. */}
      <div className="bo-stripe">
        <div className="bo-stripe-bg" />
        <span className="bo-stripe-title">{data.monthName} {data.year}</span>
        {data.earnedDelta !== null && <span className="bo-stripe-delta">▲ {Math.abs(data.earnedDelta).toFixed(0)}% vs prior</span>}
        <div className="bo-sseg"><span className="sk">Work earned</span><span className="sv">{money(data.earned)}</span></div>
        <div className="bo-sseg"><span className="sk">Collected</span><span className="sv">{money(data.earnedCollected)}</span></div>
        <div className="bo-sseg"><span className="sk">Still owed</span><span className="sv">{money(data.earnedOwed)}</span></div>
        <div className="bo-sseg"><span className="sk">Cash collected</span><span className="sv">{money(data.cashTotal)}</span></div>
      </div>

      {/* Worklist (admin) beside the by-clinician list. */}
      <div className={`bo-topgrid ${data.builderTasks ? "" : "solo"}`}>
        {data.builderTasks && (
          <div className="bo-wlcol"><Worklist initial={data.builderTasks} chip={data.worklistChip} /></div>
        )}
        <div className="bo-clincol" id="by-clinician">
          <div className="bo-secrow" style={{ marginTop: 0 }}>
            <h3 className="bo-sech">By clinician</h3>
            <div className="bo-sorttabs">
              {(["collected", "owed", "payout"] as const).map((k) => (
                <button key={k} className={`bo-st ${sort === k ? "on" : ""}`} onClick={() => setSort(k)}>{k === "collected" ? "Collected" : k === "owed" ? "Outstanding" : "Payout"}</button>
              ))}
            </div>
          </div>
          <div className="bo-clin">
            {clinicians.map((c) => {
              const total = c.collected + c.owed;
              // Akeel (services invoice) and the biller (commission statement) don't
              // have clinical collections — their rows show their own payout and link
              // to their own document instead of a clinical-detail page.
              const special = c.servicesInvoice
                ? { href: `/billing/services-invoice?y=${data.year}&m=${data.month}`, sub: "Monthly services", cap: "Fixed monthly services fee", link: "View invoice →", title: `Open ${c.name}'s services invoice`, lab: "services" }
                : c.billerStatement
                ? { href: `/billing/biller/statement?y=${data.year}&m=${data.month}`, sub: "Billing commission", cap: "Commission on insurance collected", link: "View statement →", title: `Open ${c.name}'s payout statement`, lab: "commission" }
                : null;
              const href = special ? special.href : `/billing/clinician/${c.id}?y=${data.year}&m=${data.month}`;
              return (
                <div className="bo-clrow" key={c.id}>
                  <div className="bo-clhead nav" onClick={() => router.push(href)} role="button" title={special ? special.title : `Open ${c.name}'s detail`}>
                    <div className="nm">{c.name}<small>{special ? special.sub : `${c.appts} appointment${c.appts === 1 ? "" : "s"}`}</small></div>
                    <div className="bo-clmid">
                      {special ? (
                        <div className="bo-clcap bo-clsvc"><span>{special.cap}</span><span className="bo-clsvclink">{special.link}</span></div>
                      ) : (
                        <>
                          <div className="bo-cltrack"><span className="c" style={{ width: `${pct(c.collected, total)}%` }} /><span className="o" style={{ width: `${pct(c.owed, total)}%` }} /></div>
                          <div className="bo-clcap"><span>{money0(c.collected)} collected</span><span>{c.owed > 0 ? `${money0(c.owed)} outstanding` : "all collected"}</span></div>
                        </>
                      )}
                    </div>
                    <div className="bo-clpay"><div className="p">{money(c.payout)}</div><div className="s">{special ? special.lab : "payout"}</div></div>
                    <div className="bo-chev">›</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {(data.uncollectedCopay > 0 || data.waivedCopay > 0 || data.contractualWriteoff > 0 || data.writeDown > 0) && (
        <div className="bo-uncollected">
          <div>
            <span className="lab">Co-pays not collected · {data.monthName}</span>
            <span className="amt">{money(data.uncollectedCopay)}</span>
          </div>
          <p className="note">Due at the visit but not taken — <b>still owed</b>, so the biller can invoice these. See who below.</p>
          {data.waivedCopay > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--edge)" }}>
              <span className="lab" style={{ margin: 0 }}>Co-pays waived · {data.monthName}</span>
              <span className="amt" style={{ color: "var(--muted)" }}>{money(data.waivedCopay)}</span>
            </div>
          )}
          {data.contractualWriteoff > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--edge)" }}>
              <span className="lab" style={{ margin: 0 }}>Contractual write-offs · {data.monthName}</span>
              <span className="amt" style={{ color: "var(--muted)" }}>{money(data.contractualWriteoff)}</span>
            </div>
          )}
          {data.writeDown > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--edge)" }}>
              <span className="lab" style={{ margin: 0 }}>Write-downs · {data.monthName}</span>
              <span className="amt" style={{ color: "var(--muted)" }}>{money(data.writeDown)}</span>
            </div>
          )}
        </div>
      )}

      {/* Bottom line + trend */}
      <div className="bo-two">
        <div className="bo-card">
          <span className="bo-lab">The bottom line · {data.monthName}</span>
          <div className="bo-wf">
            <div className="bo-wfl"><span className="k">Cash collected</span><span className="v">{money(data.bottom.cashCollected)}</span></div>
            <div className="bo-wfl minus"><span className="k"><span className="bo-dot" style={{ background: "var(--indigo)" }} />Clinician payouts</span><span className="v">−{money(data.bottom.payouts)}</span></div>
            <div className="bo-wfl minus"><span className="k"><span className="bo-dot" style={{ background: "#8b93b8" }} />Biller commission</span><span className="v">−{money(data.bottom.billerCommission)}</span></div>
            {data.bottom.billerFromClinicians > 0 && (
              <div className="bo-wfl bo-wfl-sub"><span className="k">↳ withheld from clinician payouts</span><span className="v">{money(data.bottom.billerFromClinicians)}</span></div>
            )}
            {data.bottom.billerFromCompany > 0 && (
              <div className="bo-wfl bo-wfl-sub"><span className="k">↳ the practice&apos;s own agreement</span><span className="v">{money(data.bottom.billerFromCompany)}</span></div>
            )}
            <div className="bo-wfl minus"><span className="k"><span className="bo-dot" style={{ background: "#D9A441" }} />Running expenses</span><span className="v">−{money(data.bottom.runningExpenses)}</span></div>
            {data.servicesInvoice && (
              <div className="bo-wfl minus"><span className="k"><span className="bo-dot" style={{ background: "#2F8E93" }} />{data.servicesInvoice.payee} — services <Link href={`/billing/services-invoice?y=${data.year}&m=${data.month}`} className="bo-seclink" style={{ marginLeft: 6 }}>View invoice →</Link></span><span className="v">−{money(data.bottom.servicesInvoice)}</span></div>
            )}
            {data.bottom.processingFeeApplied && data.bottom.processingFee > 0 && (
              <div className="bo-wfl minus"><span className="k"><span className="bo-dot" style={{ background: "#7c5cff" }} />Platform processing fee ({data.bottom.processingFeePct}%{feeSince ? ` · from ${feeSince}` : ""})</span><span className="v">−{money(data.bottom.processingFee)}</span></div>
            )}
            <div className="bo-wftot"><span className="k">Net this month</span><span className="v" style={{ color: data.bottom.net < 0 ? "var(--neg)" : "var(--ink)" }}>{money0(data.bottom.net)}</span></div>
            {!data.bottom.processingFeeApplied && data.bottom.processingFeePct > 0 && (
              <div className="bo-adminfee">
                <div className="bo-wfl"><span className="k"><span className="bo-dot" style={{ background: "#7c5cff" }} />Platform processing fee <span className="bo-illus">illustrative</span> ({data.bottom.processingFeePct}% of collected)</span><span className="v" style={{ color: "var(--muted)" }}>{money(data.bottom.processingFee)}</span></div>
                <div className="bo-wfl"><span className="k">Net if it applied</span><span className="v" style={{ color: "var(--muted)" }}>{money0(data.bottom.netAfterProcessing)}</span></div>
                <div className="bo-adminnote">For reference only — what a <b>{data.bottom.processingFeePct}%</b> platform fee on the {money(data.bottom.cashCollected)} collected would look like ({money(data.bottom.processingFee)}). It is <b>not</b> deducted from your net above.</div>
              </div>
            )}
          </div>
          <div className="bo-proj">Projected <b>{money0(data.bottom.projectedNet)}</b> once the {money(data.bottom.outstanding)} still owed by insurers lands (you keep ~{Math.max(0, 100 - 60 - data.bottom.billerCommissionPct)}% of it after payouts).</div>
        </div>

        <div className="bo-card bo-trend">
          <div className="thead">
            <span className="bo-lab">Cash collected · last 6 months</span>
            <div style={{ textAlign: "right" }}><div className="tv">{money(data.cashTotal)}</div><div className="tl">{data.monthName}</div></div>
          </div>
          <TrendChart pts={data.trend} />
          <div className="xr">{data.trend.map((p) => <span key={p.label}>{p.label}</span>)}</div>
          <Link href="/billing/collections" className="bo-seclink" style={{ display: "inline-block", marginTop: 10 }}>Co-pay + self-pay by month →</Link>
        </div>
      </div>

      {/* Running expenses */}
      <div className="bo-card" style={{ marginBottom: 18 }}>
        <div className="bo-secrow" style={{ margin: 0 }}>
          <h3 className="bo-sech">Running expenses</h3>
          <span className="bo-hint">{money(data.expensesTotal)} / month</span>
        </div>
        {data.expenses.map((e) => (
          <div className="bo-exprow" key={e.name}>
            <div><div className="en">{e.name}</div><div className="ew">{e.detail}{e.breakdown ? ` · ${e.breakdown.map((b) => `${b.label} ${money0(b.amount)}`).join(" · ")}` : ""}</div></div>
            <div className="ea">{money(e.amount)}</div>
          </div>
        ))}
      </div>

      {/* Waiting on insurance */}
      <div className="bo-card" style={{ marginBottom: 22 }}>
        <div className="bo-secrow" style={{ margin: "0 0 6px" }}>
          <h3 className="bo-sech">Waiting on insurance</h3>
          <Link href="/billing/aged-claims" className="bo-seclink">Print report →</Link>
        </div>
        <div className="bo-hint" style={{ margin: "0 0 8px" }}>Where your {money(data.insurersTotal)} in outstanding claims is sitting, oldest first. Open an insurer for its printable report.</div>
        {data.insurers.map((i) => (
          <Link className="bo-crow bo-crowlink" key={i.id} href={`/billing/aged-claims/${i.id}`}>
            <div className="ins">{i.name}<small>{i.count} claim{i.count === 1 ? "" : "s"}</small></div>
            <div className="bo-ctrack"><i style={{ width: `${pct(i.amount, insMax)}%` }} /></div>
            <div className="bo-cright">
              <span className={`bo-age ${i.oldestDays >= 15 ? "warn" : ""}`}>oldest {i.oldestDays}d</span>
              <span className="bo-camt">{money(i.amount)}</span>
              <span className="bo-crowarr">→</span>
            </div>
          </Link>
        ))}
      </div>


      {exportOpen && (
        <div className="bo-modal" onClick={(e) => { if (e.target === e.currentTarget) setExportOpen(false); }}>
          <div className="bo-sheet">
            <div className="bo-sheetbar">
              <div><div className="bo-sheettitle">{data.monthName} {data.year} · month summary</div><div className="bo-sheetsub">The Institute for Essential Care · KYD</div></div>
              <div className="bo-sheetacts">
                <button className="bo-qab" onClick={() => window.print()}>Print / Save PDF</button>
                <button className="bo-close" onClick={() => setExportOpen(false)}>✕</button>
              </div>
            </div>
            <div className="bo-sheetbody">
              <div className="bo-sgrid">
                <div className="bo-scell"><span>Earned</span><b>{money(data.earned)}</b></div>
                <div className="bo-scell"><span>Collected</span><b>{money(data.cashTotal)}</b></div>
                <div className="bo-scell"><span>Outstanding</span><b>{money(data.bottom.outstanding)}</b></div>
                <div className="bo-scell"><span>Appointments</span><b>{data.appointments}</b></div>
              </div>
              <table className="bo-stbl">
                <tbody>
                  <tr><td>Cash collected</td><td className="num">{money(data.bottom.cashCollected)}</td></tr>
                  <tr className="minus"><td>Clinician payouts</td><td className="num">−{money(data.bottom.payouts)}</td></tr>
                  <tr className="minus"><td>Biller commission</td><td className="num">−{money(data.bottom.billerCommission)}</td></tr>
                  <tr className="minus"><td>Running expenses</td><td className="num">−{money(data.bottom.runningExpenses)}</td></tr>
                  {data.servicesInvoice && <tr className="minus"><td>{data.servicesInvoice.payee} — services</td><td className="num">−{money(data.bottom.servicesInvoice)}</td></tr>}
                  {data.bottom.processingFeeApplied && data.bottom.processingFee > 0 && <tr className="minus"><td>Platform processing fee ({data.bottom.processingFeePct}%)</td><td className="num">−{money(data.bottom.processingFee)}</td></tr>}
                  <tr className="tot"><td>Net this month</td><td className="num">{money0(data.bottom.net)}</td></tr>
                </tbody>
              </table>
              <div className="bo-shalf">
                <div>
                  <h4 className="bo-sh4">Payout by clinician</h4>
                  {clinicians.filter((c) => c.payout > 0).map((c) => <div className="bo-srow" key={c.id}><span>{c.name}</span><span>{money(c.payout)}</span></div>)}
                </div>
                <div>
                  <h4 className="bo-sh4">Outstanding by insurer</h4>
                  {data.insurers.map((i) => <div className="bo-srow" key={i.name}><span>{i.name}<em>{i.count} claims</em></span><span>{money(i.amount)}</span></div>)}
                </div>
              </div>
              <p className="bo-sfoot">Generated from live billing data. Payout follows cash actually collected this month; outstanding claims pay out the month their insurance settles.</p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
