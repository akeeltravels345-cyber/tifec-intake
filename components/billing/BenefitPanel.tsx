"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export interface BenefitSummary {
  amount: number; year: number; used: number; remaining: number;
  /** The payer's benefit-cap rule (from Setup). Set = this is a capped benefit plan. */
  runOut?: "fullyCovered" | "clientPays" | "pause";
  insurerName?: string;
  copayPct?: number;   // the client's co-pay % while funds remain (percentage plans)
  capped?: boolean;    // the payer has a benefit-cap rule configured
  autoRolled?: boolean;  // funds auto-advanced to the current plan year (no deductible)
  needsReview?: boolean; // funds are stale and need the biller to approve the roll-over
  storedYear?: number;   // the plan year still on the stored record (when needsReview)
}
const money = (n: number) => `$${(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// A client's total insurance funds for a plan year. Each insured date of service
// draws it down by the amount billed to the insurer; the remaining balance is
// computed from the sessions (passed in), so this panel only sets the total.
export default function BenefitPanel({ clientId, benefit, today, canEdit }: {
  clientId: string;
  benefit: BenefitSummary | null;
  today: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const thisYear = String(Number(today.slice(0, 4)));
  const [edit, setEdit] = useState(false);
  const [amt, setAmt] = useState(benefit ? String(benefit.amount) : "");
  const [year, setYear] = useState(benefit ? String(benefit.year) : thisYear);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    setBusy(true); setErr("");
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/benefit`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: Number(amt) || 0, year: Number(year) || Number(thisYear) }),
      });
      const data = await res.json();
      if (!res.ok) { setErr(data.error || "Could not save."); return; }
      setEdit(false);
      router.refresh(); // the record recomputes remaining from the sessions
    } catch { setErr("Could not reach the server."); }
    finally { setBusy(false); }
  }

  const out = !!benefit && benefit.remaining <= 0;
  const pct = benefit && benefit.amount > 0 ? Math.max(0, Math.min(100, (Math.max(0, benefit.remaining) / benefit.amount) * 100)) : 0;

  return (
    <div className="ded">
      <div className="ded-head">
        <div>
          <span className="ded-lab">Total insurance funds</span>
          <span className="ded-amt">{benefit ? money(benefit.amount) : "None set"}{benefit ? <span className="ded-year"> · {benefit.year}</span> : null}</span>
        </div>
        {canEdit && !edit && (
          <button type="button" className="ded-link" onClick={() => { setEdit(true); setAmt(benefit ? String(benefit.amount) : ""); setYear(benefit ? String(benefit.year) : thisYear); }}>
            {benefit ? "Change" : "Set funds"}
          </button>
        )}
      </div>

      {benefit?.needsReview && !edit && (
        <p className="ded-hint" style={{ background: "#fff6e9", color: "#8a5a00", borderRadius: 8, padding: "6px 10px", fontWeight: 600 }}>
          ⚠ Rolled over to {benefit.year}. This client has a deductible, so the funds still need a check{canEdit ? ". Use Change to confirm or adjust the amount, or approve it on the roll-over list." : "."}
        </p>
      )}
      {benefit?.autoRolled && !edit && (
        <p className="ded-hint">Funds rolled over automatically to {benefit.year} (no deductible on file).</p>
      )}

      {edit && (
        <div className="ded-editrow">
          <label>Total amount (set by insurer)<input type="number" step="0.01" min="0" className="ls-in" value={amt} placeholder="0.00" onChange={(e) => setAmt(e.target.value)} /></label>
          <label>Plan year<input type="number" className="ls-in" style={{ maxWidth: 110 }} value={year} onChange={(e) => setYear(e.target.value)} /></label>
          <button type="button" className="ls-save sm" disabled={busy} onClick={save}>Save</button>
          <button type="button" className="su-del sm" onClick={() => setEdit(false)}>Cancel</button>
        </div>
      )}

      {benefit && (
        <>
          <div className="ded-stats">
            <div className="ded-stat"><span className="k">Total funds</span><span className="v">{money(benefit.amount)}</span></div>
            <div className="ded-stat"><span className="k">Used ({benefit.year})</span><span className="v">{money(benefit.used)}</span></div>
            <div className={`ded-stat ${out ? "out" : "hl"}`}><span className="k">Remaining</span><span className="v">{money(Math.max(0, benefit.remaining))}</span></div>
          </div>

          <div style={{ height: 8, borderRadius: 999, background: "var(--sink, #f0ece2)", overflow: "hidden", margin: "6px 0 10px" }}>
            <i style={{ display: "block", height: "100%", width: `${pct}%`, borderRadius: 999, background: out ? "#9aa0a6" : "linear-gradient(90deg,#2f8e93,#1c6a6e)", transition: "width .35s" }} />
          </div>

          {benefit.capped ? (
            out ? (
              benefit.runOut === "fullyCovered" ? (
                <div style={{ background: "linear-gradient(115deg,#2E3192,#2E8E93)", color: "#fff", borderRadius: 10, padding: "11px 14px", fontSize: 13, fontWeight: 600, boxShadow: "0 8px 20px rgba(46,49,146,.18)" }}>
                  ✓ <b>100% COVERED</b> — the {benefit.insurerName} benefit for {benefit.year} is used up, so insurance now covers visits in full (no co-pay) for the rest of the year.
                </div>
              ) : benefit.runOut === "clientPays" ? (
                <div style={{ background: "#faf0dc", color: "#8a5a12", border: "1px solid #e9d7a8", borderRadius: 10, padding: "11px 14px", fontSize: 13, fontWeight: 600 }}>
                  Benefit used up for {benefit.year} — per {benefit.insurerName}&apos;s rule the client now pays <b>100%</b> for the rest of the benefit year.
                </div>
              ) : (
                <div style={{ background: "#fbecec", color: "#9a3b2a", border: "1px solid #eccfca", borderRadius: 10, padding: "11px 14px", fontSize: 13, fontWeight: 600 }}>
                  ⚠ Benefit used up for {benefit.year} — {benefit.insurerName} needs review before billing further charges.
                </div>
              )
            ) : (
              <p className="ded-hint">
                {benefit.copayPct != null ? <>While funds remain, <b>{benefit.insurerName}</b> pays <b>{100 - benefit.copayPct}%</b> and the client&apos;s co-pay is <b>{benefit.copayPct}%</b>. </> : null}
                Each insured visit draws this down automatically; it switches coverage the moment the benefit is used up.
              </p>
            )
          ) : (
            out
              ? <p className="ded-hint" style={{ color: "var(--bad, #bd3a29)", fontWeight: 600 }}>⚠ Funds used up for {benefit.year}. New insured charges will exceed the client&apos;s available funds.</p>
              : <p className="ded-hint">Each insured date of service draws this down by the amount billed to the insurer. Co-pays and self-pay visits don&apos;t count.</p>
          )}
        </>
      )}

      {err && <p className="ded-err">{err}</p>}
      {!benefit && <p className="ded-hint">Set the total funds the insurer has authorised for this client&apos;s plan year. Insured visits count down against it.</p>}
    </div>
  );
}
