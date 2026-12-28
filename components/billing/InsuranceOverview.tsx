"use client";

import Foldable from "./Foldable";

// An at-a-glance insurance picture for a client: plan facts, thin funds/deductible
// meters, a compact money strip, and a lean ledger of every insured visit with its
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
const money0 = (n: number) => `$${(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const insPortion = (v: InsVisit) => Math.max(0, r2(v.total - v.copayDue));
const clampPct = (n: number) => Math.max(0, Math.min(100, n));

const STAGE: Record<InsVisit["stage"], { label: string; dot: string }> = {
  self: { label: "Self-pay", dot: "#9aa2ad" },
  logged: { label: "To bill", dot: "#6b7bb0" },
  billed: { label: "Awaiting", dot: "#c08a2a" },
  paid: { label: "Collected", dot: "#3a8f78" },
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

  const sub: React.ReactNode[] = [];
  sub.push(memberId ? `ID ${memberId}` : "no Member ID");
  if (referralEnd) sub.push(refStale ? `referral expired ${referralEnd}` : `referral to ${referralEnd}`);

  const fundsPct = benefit && benefit.amount > 0 ? clampPct((Math.max(0, benefit.remaining) / benefit.amount) * 100) : 0;
  const dedPct = deductible && deductible.amount > 0 ? clampPct((deductible.met / deductible.amount) * 100) : 0;

  const strip: { k: string; v: string }[] = [];
  if (awaiting > 0) strip.push({ k: "Awaiting", v: money(awaiting) });
  strip.push({ k: "Collected", v: money(collectedIns) });
  if (copays > 0) strip.push({ k: "Co-pays", v: money(copays) });
  if (toBill > 0) strip.push({ k: "To bill", v: money(toBill) });

  return (
    <div className="ins-ov">
      <div className="ins-top">
        <div className="ins-id">
          <div className="ins-insurer">{insurerName || "No insurer"}</div>
          <div className="ins-sub">{sub.map((s, i) => <span key={i} className={i === 1 && (refStale || refSoon) ? "ins-amber" : ""}>{i > 0 ? " · " : ""}{s}</span>)}</div>
        </div>
        {insurerName && (missing.length > 0
          ? <span className="ins-chip warn"><i /> needs {missing.join(", ")}</span>
          : <span className="ins-chip ok"><i /> claim-ready</span>)}
      </div>

      {(benefit || deductible) && (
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

      <div className="ins-strip">
        {strip.map((s, i) => <span className="ins-stat" key={i}><span className="ins-k">{s.k}</span> <b>{s.v}</b></span>)}
      </div>

      {insured.length === 0 ? (
        <p className="ins-mdim" style={{ margin: 0 }}>No insured visits yet.</p>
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
                    <td className="num ins-mdim">{money(insPortion(v))}</td>
                    <td className="ins-status"><span className="ins-dot" style={{ background: st.dot }} />{st.label}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Foldable>
      )}

      <style>{`
        .ins-ov { display: flex; flex-direction: column; gap: 16px; }
        .ins-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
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

        .ins-strip { display: flex; flex-wrap: wrap; gap: 6px 24px; font-size: .9rem; padding-top: 2px; }
        .ins-stat .ins-k { color: var(--muted); font-size: .76rem; text-transform: uppercase; letter-spacing: .03em; margin-right: 5px; }
        .ins-stat b { font-variant-numeric: tabular-nums; }

        .ins-table { width: 100%; border-collapse: collapse; font-size: .86rem; }
        .ins-table td { padding: 9px 10px 9px 0; border-bottom: 1px solid var(--border, #f1f3f6); vertical-align: baseline; }
        .ins-table tr:last-child td { border-bottom: 0; }
        .ins-date { white-space: nowrap; color: var(--muted); font-variant-numeric: tabular-nums; }
        .ins-svc { width: 99%; }
        .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .ins-status { white-space: nowrap; color: var(--muted); }
        .ins-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 7px; vertical-align: middle; }
      `}</style>
    </div>
  );
}
