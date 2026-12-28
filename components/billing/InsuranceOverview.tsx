"use client";

import Foldable from "./Foldable";

// An at-a-glance insurance picture for a client: the plan facts, a one-line money
// position, and a lean ledger of every insured visit with its claim status.
// Read-only; the funds/deductible EDITORS live below this.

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

const STAGE: Record<InsVisit["stage"], { label: string; dot: string }> = {
  self: { label: "Self-pay", dot: "#9aa2ad" },
  logged: { label: "To bill", dot: "#6b7bb0" },
  billed: { label: "Awaiting", dot: "#c08a2a" },
  paid: { label: "Collected", dot: "#3a8560" },
  writeoff: { label: "Write-off", dot: "#9a7ab0" },
  writedown: { label: "Write-down", dot: "#9a7ab0" },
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

  let toBill = 0, awaiting = 0, collectedIns = 0, copays = 0;
  for (const v of insured) {
    const ip = insPortion(v);
    copays += v.copay || 0;
    if (v.stage === "logged") toBill += ip;
    else if (v.stage === "billed") awaiting += ip;
    else if (v.stage === "paid") collectedIns += ip;
    else if (v.stage === "writedown") collectedIns += v.insuranceCollected || 0;
  }

  const missing: string[] = [];
  if (!memberId) missing.push("Member ID");
  if (!dobOnFile) missing.push("DOB");
  if (!sexOnFile) missing.push("sex");

  const refStale = referralDaysLeft != null && referralDaysLeft < 0;
  const refSoon = referralDaysLeft != null && referralDaysLeft >= 0 && referralDaysLeft <= 30;

  // One calm summary line: only the figures that apply.
  const stats: { k: string; v: string; sub?: string }[] = [];
  stats.push(benefit
    ? { k: "Funds", v: money(Math.max(0, benefit.remaining)), sub: `of ${money(benefit.amount)}` }
    : { k: "Funds", v: "No cap" });
  if (deductible) stats.push({ k: "Deductible", v: deductible.remaining > 0 ? `${money(deductible.remaining)} left` : "Met", sub: deductible.remaining > 0 ? `of ${money(deductible.amount)}` : undefined });
  if (awaiting > 0) stats.push({ k: "Awaiting", v: money(awaiting) });
  stats.push({ k: "Collected", v: money(collectedIns) });
  if (toBill > 0) stats.push({ k: "To bill", v: money(toBill) });

  return (
    <div className="ins-ov">
      <div className="ins-head">
        <span className="ins-insurer">{insurerName || "No insurer"}</span>
        <span className="ins-dim">{memberId ? `ID ${memberId}` : "no Member ID"}</span>
        {referralEnd && <span className={`ins-dim${refStale || refSoon ? " ins-amber" : ""}`}>{refStale ? `referral expired ${referralEnd}` : `referral to ${referralEnd}`}</span>}
        {insurerName && (missing.length > 0
          ? <span className="ins-amber">needs {missing.join(", ")}</span>
          : <span className="ins-dim">claim-ready</span>)}
      </div>

      <div className="ins-sum">
        {stats.map((s, i) => (
          <span className="ins-stat" key={i}>
            <span className="ins-k">{s.k}</span> <b>{s.v}</b>{s.sub ? <span className="ins-dim"> {s.sub}</span> : null}
          </span>
        ))}
      </div>

      {insured.length === 0 ? (
        <p className="ins-dim" style={{ margin: 0 }}>No insured visits yet.</p>
      ) : (
        <Foldable unit="visits">
          <table className="ins-table">
            <tbody>
              {insured.map((v) => {
                const st = STAGE[v.stage];
                return (
                  <tr key={v.id}>
                    <td className="ins-date">{v.date}</td>
                    <td className="ins-svc">{v.codeLabel || "-"}</td>
                    <td className="num">{money(v.total)}</td>
                    <td className="num ins-dim">{money(insPortion(v))}</td>
                    <td className="ins-status"><span className="ins-dot" style={{ background: st.dot }} />{st.label}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Foldable>
      )}

      <style>{`
        .ins-ov { display: flex; flex-direction: column; gap: 12px; }
        .ins-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; font-size: .85rem; }
        .ins-insurer { font-weight: 700; }
        .ins-dim { color: var(--muted); }
        .ins-amber { color: #b07a1e; }
        .ins-sum { display: flex; flex-wrap: wrap; gap: 6px 22px; font-size: .9rem; padding: 10px 0; border-top: 1px solid var(--border, #eef0f4); border-bottom: 1px solid var(--border, #eef0f4); }
        .ins-stat .ins-k { color: var(--muted); font-size: .78rem; text-transform: uppercase; letter-spacing: .03em; margin-right: 4px; }
        .ins-table { width: 100%; border-collapse: collapse; font-size: .85rem; }
        .ins-table td { padding: 6px 10px 6px 0; border-bottom: 1px solid var(--border, #f3f4f7); vertical-align: baseline; }
        .ins-table tr:last-child td { border-bottom: 0; }
        .ins-date { white-space: nowrap; color: var(--muted); font-variant-numeric: tabular-nums; }
        .ins-svc { width: 99%; }
        .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .ins-status { white-space: nowrap; color: var(--muted); }
        .ins-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
      `}</style>
    </div>
  );
}
