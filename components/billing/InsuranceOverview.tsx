"use client";

import { useState } from "react";
import Foldable from "./Foldable";

// An at-a-glance insurance picture for a client: plan facts, thin funds/deductible
// meters, and a lean ledger of the visits applied to the deductible. Read-only;
// the funds/deductible EDITORS live below this.

export interface DedVisit {
  id: string;
  date: string;
  codeLabel: string;
  charge: number;        // the visit's full charge (or the entry amount if hand-entered)
  toDeductible: number;  // amount drawn off the deductible
  note?: string;
}

export interface BenefitFacts { amount: number; year: number; used: number; remaining: number; needsReview?: boolean; }
export interface DeductibleFacts { amount: number; applied: number; met: number; remaining: number; }

const money = (n: number) => `$${(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money0 = (n: number) => `$${(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const clampPct = (n: number) => Math.max(0, Math.min(100, n));

export default function InsuranceOverview({
  insurerName, memberId, dobOnFile, sexOnFile, referralEnd, referralDaysLeft,
  benefit, deductible, visits,
}: {
  insurerName: string | null;
  memberId?: string;
  dobOnFile: boolean;
  sexOnFile: boolean;
  referralEnd?: string;
  referralDaysLeft?: number | null;
  benefit: BenefitFacts | null;
  deductible: DeductibleFacts | null;   // null when the client has no deductible
  visits: DedVisit[];                    // visits applied to the deductible, any order
}) {
  const [open, setOpen] = useState(false);
  const applied = [...visits].sort((a, b) => b.date.localeCompare(a.date));

  const missing: string[] = [];
  if (!memberId) missing.push("Member ID");
  if (!dobOnFile) missing.push("DOB");
  if (!sexOnFile) missing.push("sex");

  const refStale = referralDaysLeft != null && referralDaysLeft < 0;
  const refSoon = referralDaysLeft != null && referralDaysLeft >= 0 && referralDaysLeft <= 30;

  const sub: React.ReactNode[] = [];
  sub.push(memberId ? `ID ${memberId}` : "no Member ID");
  if (referralEnd) sub.push(refStale ? `referral expired ${referralEnd}` : `referral to ${referralEnd}`);

  const fundsPct = benefit && benefit.amount > 0 ? clampPct((Math.max(0, benefit.remaining) / benefit.amount) * 100) : 0;
  const dedPct = deductible && deductible.amount > 0 ? clampPct((deductible.met / deductible.amount) * 100) : 0;

  return (
    <div className="ins-ov">
      <button type="button" className="ins-top" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <div className="ins-id">
          <div className="ins-insurer">{insurerName || "No insurer"}<span className="ins-chev" aria-hidden>{open ? " ▾" : " ▸"}</span></div>
          <div className="ins-sub">{sub.map((s, i) => <span key={i} className={i === 1 && (refStale || refSoon) ? "ins-amber" : ""}>{i > 0 ? " · " : ""}{s}</span>)}</div>
          {!open && (benefit || deductible) && (
            <div className="ins-collapsed">
              {benefit && <span>Funds {money0(Math.max(0, benefit.remaining))} left</span>}
              {benefit && deductible && <span> · </span>}
              {deductible && <span>Deductible {deductible.remaining > 0 ? `${money0(deductible.remaining)} to go` : "met"}</span>}
            </div>
          )}
        </div>
        {insurerName && (missing.length > 0
          ? <span className="ins-chip warn"><i /> needs {missing.join(", ")}</span>
          : <span className="ins-chip ok"><i /> claim-ready</span>)}
      </button>

      {open && (benefit || deductible) && (
        <div className="ins-meters">
          {benefit && (
            <div className="ins-meter">
              <div className="ins-mhead"><span className="ins-mlab">Insurance funds</span><span className="ins-myear">{benefit.year}{benefit.needsReview ? " · review" : ""}</span></div>
              <div className="ins-mnum">{money(Math.max(0, benefit.remaining))} <span className="ins-mdim">left of {money0(benefit.amount)}</span></div>
              <div className="ins-bar"><i style={{ width: `${fundsPct}%`, background: "#3a8f78" }} /></div>
            </div>
          )}
          {deductible && (
            <div className="ins-meter">
              <div className="ins-mhead"><span className="ins-mlab">Deductible</span><span className="ins-myear">{deductible.remaining > 0 ? `${money0(deductible.remaining)} to go` : "met"}</span></div>
              <div className="ins-mnum">{money(deductible.met)} <span className="ins-mdim">of {money0(deductible.amount)} met</span></div>
              <div className="ins-bar"><i style={{ width: `${dedPct}%`, background: "#c69a5b" }} /></div>
            </div>
          )}
        </div>
      )}

      {open && (
      <div className="ins-ledg">
        <div className="ins-caption">Visits applied to the deductible</div>
        {applied.length === 0 ? (
          <p className="ins-mdim" style={{ margin: 0 }}>{deductible ? "No visits applied to the deductible yet." : "No deductible set for this client."}</p>
        ) : (
          <Foldable unit="visits">
            <table className="ins-table">
              <thead>
                <tr><th>Date</th><th>Service</th><th className="num">Charge</th><th className="num">To deductible</th></tr>
              </thead>
              <tbody>
                {applied.map((v) => (
                  <tr key={v.id}>
                    <td className="ins-date">{v.date}</td>
                    <td className="ins-svc">{v.codeLabel || "-"}</td>
                    <td className="num ins-mdim">{money(v.charge)}</td>
                    <td className="num"><b>{money(v.toDeductible)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Foldable>
        )}
      </div>
      )}

      <style>{`
        .ins-ov { display: flex; flex-direction: column; gap: 16px; }
        .ins-top { width: 100%; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; background: none; border: 0; padding: 0; margin: 0; text-align: left; cursor: pointer; font: inherit; color: inherit; }
        .ins-chev { color: var(--muted); font-size: .8rem; }
        .ins-collapsed { font-size: .82rem; color: var(--muted); margin-top: 4px; }
        .ins-insurer { font-size: 1.02rem; font-weight: 650; letter-spacing: -.01em; }
        .ins-sub { font-size: .82rem; color: var(--muted); margin-top: 1px; }
        .ins-amber { color: #b07a1e; }
        .ins-chip { display: inline-flex; align-items: center; gap: 6px; font-size: .78rem; font-weight: 600; white-space: nowrap; color: var(--muted); }
        .ins-chip i { width: 7px; height: 7px; border-radius: 50%; }
        .ins-chip.ok i { background: #3a8f78; }
        .ins-chip.warn { color: #b07a1e; }
        .ins-chip.warn i { background: #d9a441; }

        .ins-meters { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 18px; }
        .ins-meter { display: flex; flex-direction: column; gap: 6px; }
        .ins-mhead { display: flex; justify-content: space-between; align-items: baseline; }
        .ins-mlab { font-size: .72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
        .ins-myear { font-size: .74rem; color: var(--muted); }
        .ins-mnum { font-size: 1.15rem; font-weight: 700; letter-spacing: -.01em; font-variant-numeric: tabular-nums; }
        .ins-mdim { color: var(--muted); font-weight: 400; font-size: .82rem; }
        .ins-bar { height: 5px; border-radius: 99px; background: var(--border, #eef0f4); overflow: hidden; }
        .ins-bar i { display: block; height: 100%; border-radius: 99px; transition: width .4s ease; }

        .ins-ledg { display: flex; flex-direction: column; gap: 8px; }
        .ins-caption { font-size: .72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
        .ins-table { width: 100%; border-collapse: collapse; font-size: .86rem; }
        .ins-table th { text-align: left; font-size: .7rem; text-transform: uppercase; letter-spacing: .03em; color: var(--muted); font-weight: 500; padding: 0 10px 6px 0; border-bottom: 1px solid var(--border, #eef0f4); }
        .ins-table td { padding: 9px 10px 9px 0; border-bottom: 1px solid var(--border, #f1f3f6); vertical-align: baseline; }
        .ins-table tbody tr:last-child td { border-bottom: 0; }
        .ins-date { white-space: nowrap; color: var(--muted); font-variant-numeric: tabular-nums; }
        .ins-svc { width: 99%; }
        .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
      `}</style>
    </div>
  );
}
