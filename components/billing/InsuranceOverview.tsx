"use client";

import Foldable from "./Foldable";

// An at-a-glance insurance picture for a client: the plan facts (insurer, member
// ID, referral, claim-readiness), the money position (funds, deductible, what's
// awaiting payment and collected), and a ledger of every insured visit with its
// claim status. Read-only; the funds/deductible EDITORS live below this.

export interface InsVisit {
  id: string;
  date: string;
  codeLabel: string;
  total: number;        // full charge
  copay: number;        // co-pay collected
  copayDue: number;     // co-pay the client owes
  stage: "self" | "logged" | "billed" | "paid" | "writeoff" | "writedown";
  billedDate: string | null;
  paidDate: string | null;
  insuranceCollected?: number | null;
  billNote?: string;
}

export interface BenefitFacts { amount: number; year: number; used: number; remaining: number; needsReview?: boolean; }
export interface DeductibleFacts { amount: number; applied: number; met: number; remaining: number; }

const money = (n: number) => `$${(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const insPortion = (v: InsVisit) => Math.max(0, r2(v.total - v.copayDue));

const STAGE: Record<InsVisit["stage"], { label: string; cls: string }> = {
  self: { label: "Self-pay", cls: "s-self" },
  logged: { label: "To bill", cls: "s-tobill" },
  billed: { label: "Awaiting payment", cls: "s-awaiting" },
  paid: { label: "Collected", cls: "s-paid" },
  writeoff: { label: "Write-off", cls: "s-adj" },
  writedown: { label: "Write-down", cls: "s-adj" },
};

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
  visits: InsVisit[];                    // insured visits only, any order
}) {
  const insured = [...visits].sort((a, b) => b.date.localeCompare(a.date));

  // Money position across all of this client's insured visits.
  let toBill = 0, awaiting = 0, collectedIns = 0, copays = 0, writtenOff = 0;
  for (const v of insured) {
    const ip = insPortion(v);
    copays += v.copay || 0;
    if (v.stage === "logged") toBill += ip;
    else if (v.stage === "billed") awaiting += ip;
    else if (v.stage === "paid") collectedIns += ip;
    else if (v.stage === "writedown") { collectedIns += v.insuranceCollected || 0; writtenOff += Math.max(0, ip - (v.insuranceCollected || 0)); }
    else if (v.stage === "writeoff") writtenOff += ip;
  }

  // Claim-readiness: the essentials a clean CMS-1500 needs.
  const missing: string[] = [];
  if (!memberId) missing.push("Member ID");
  if (!dobOnFile) missing.push("date of birth");
  if (!sexOnFile) missing.push("sex");

  const referralLabel = !referralEnd
    ? null
    : (referralDaysLeft != null && referralDaysLeft < 0)
      ? { text: `Referral expired ${referralEnd}`, bad: true }
      : { text: `Referral valid to ${referralEnd}${referralDaysLeft != null && referralDaysLeft <= 30 ? ` (${referralDaysLeft}d left)` : ""}`, bad: referralDaysLeft != null && referralDaysLeft <= 30 };

  return (
    <div className="ins-ov">
      {/* Plan facts */}
      <div className="ins-facts">
        <span className="ins-fact"><b>{insurerName || "Self-pay / no insurer"}</b></span>
        <span className="ins-fact">Member ID: {memberId ? <b>{memberId}</b> : <em className="ins-miss">not on file</em>}</span>
        {referralLabel && <span className={`ins-fact${referralLabel.bad ? " ins-bad" : ""}`}>{referralLabel.text}</span>}
        {missing.length > 0 && <span className="ins-fact ins-warn">Claim needs: {missing.join(", ")}</span>}
        {missing.length === 0 && insurerName && <span className="ins-fact ins-ok">Claim-ready</span>}
      </div>

      {/* Money position */}
      <div className="ins-tiles">
        <div className="ins-tile">
          <span className="ins-k">Insurance funds</span>
          {benefit
            ? <><span className="ins-v">{money(Math.max(0, benefit.remaining))} left</span><span className="ins-s">of {money(benefit.amount)} · {benefit.year}{benefit.needsReview ? " · needs review" : ""}</span></>
            : <><span className="ins-v">No cap</span><span className="ins-s">no funds limit set</span></>}
        </div>
        {deductible && (
          <div className="ins-tile">
            <span className="ins-k">Deductible</span>
            <span className="ins-v">{deductible.remaining > 0 ? `${money(deductible.remaining)} to go` : "Met"}</span>
            <span className="ins-s">{money(deductible.met)} of {money(deductible.amount)} met</span>
          </div>
        )}
        <div className="ins-tile">
          <span className="ins-k">Awaiting payment</span>
          <span className="ins-v">{money(awaiting)}</span>
          <span className="ins-s">billed, not yet paid</span>
        </div>
        <div className="ins-tile">
          <span className="ins-k">Collected from insurer</span>
          <span className="ins-v">{money(collectedIns)}</span>
          <span className="ins-s">co-pays collected {money(copays)}</span>
        </div>
        {toBill > 0 && (
          <div className="ins-tile">
            <span className="ins-k">Still to bill</span>
            <span className="ins-v">{money(toBill)}</span>
            <span className="ins-s">logged, not yet claimed</span>
          </div>
        )}
        {writtenOff > 0 && (
          <div className="ins-tile">
            <span className="ins-k">Written off / down</span>
            <span className="ins-v">{money(writtenOff)}</span>
            <span className="ins-s">not collectable</span>
          </div>
        )}
      </div>

      {/* Insured-visit ledger */}
      {insured.length === 0 ? (
        <p className="ins-none">No insured visits logged yet.</p>
      ) : (
        <Foldable unit="visits">
          <table className="ins-table">
            <thead>
              <tr><th>Date</th><th>Service</th><th className="num">Charge</th><th className="num">Co-pay</th><th className="num">Insurer</th><th>Status</th></tr>
            </thead>
            <tbody>
              {insured.map((v) => {
                const st = STAGE[v.stage];
                const when = v.stage === "paid" ? v.paidDate : v.stage === "billed" ? v.billedDate : null;
                return (
                  <tr key={v.id}>
                    <td>{v.date}</td>
                    <td>{v.codeLabel || "-"}</td>
                    <td className="num">{money(v.total)}</td>
                    <td className="num">{v.copayDue > 0 ? `${money(v.copay)} / ${money(v.copayDue)}` : money(v.copay)}</td>
                    <td className="num">{money(insPortion(v))}</td>
                    <td><span className={`ins-badge ${st.cls}`}>{st.label}</span>{when ? <span className="ins-when"> {when}</span> : null}{v.billNote ? <span className="ins-note" title={v.billNote}> · {v.billNote}</span> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Foldable>
      )}

      <style>{`
        .ins-ov { display: flex; flex-direction: column; gap: 14px; }
        .ins-facts { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; font-size: .85rem; }
        .ins-fact { color: var(--fg, #1a2233); }
        .ins-miss { color: #bd3a29; font-style: normal; }
        .ins-bad { color: #bd3a29; font-weight: 600; }
        .ins-warn { background: #fff6e9; color: #8a5a00; border-radius: 999px; padding: 2px 10px; font-weight: 600; }
        .ins-ok { background: #e5f3ec; color: #1c6a6e; border-radius: 999px; padding: 2px 10px; font-weight: 600; }
        .ins-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; }
        .ins-tile { border: 1px solid var(--border, #e4e8f0); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; background: var(--card, #fff); }
        .ins-k { font-size: .72rem; color: var(--muted); text-transform: uppercase; letter-spacing: .02em; }
        .ins-v { font-size: 1.05rem; font-weight: 700; }
        .ins-s { font-size: .74rem; color: var(--muted); }
        .ins-none { color: var(--muted); font-size: .88rem; margin: 0; }
        .ins-table { width: 100%; border-collapse: collapse; font-size: .84rem; }
        .ins-table th { text-align: left; font-size: .72rem; color: var(--muted); text-transform: uppercase; letter-spacing: .02em; padding: 4px 8px; border-bottom: 1px solid var(--border, #e4e8f0); }
        .ins-table td { padding: 7px 8px; border-bottom: 1px solid var(--border, #f0f2f6); vertical-align: top; }
        .ins-table .num { text-align: right; white-space: nowrap; }
        .ins-badge { display: inline-block; border-radius: 999px; padding: 1px 9px; font-size: .74rem; font-weight: 600; }
        .ins-badge.s-tobill { background: #eef2ff; color: #3a4a86; }
        .ins-badge.s-awaiting { background: #fff6e9; color: #8a5a00; }
        .ins-badge.s-paid { background: #e5f3ec; color: #1c6a6e; }
        .ins-badge.s-adj { background: #f3eef7; color: #6a4a86; }
        .ins-badge.s-self { background: #eef0f3; color: #556; }
        .ins-when { font-size: .74rem; color: var(--muted); }
        .ins-note { font-size: .74rem; color: var(--muted); }
      `}</style>
    </div>
  );
}
