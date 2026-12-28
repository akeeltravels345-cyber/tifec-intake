"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ClientDeductible, DeductibleApplied } from "@/lib/clients";

// The whole insurance area for a client in one place: plan facts, funds and
// deductible (each shown once, with inline editing), the capped-plan coverage
// note, and the running deductible ledger. Collapsed by default since it is not
// an everyday function. Replaces the old separate BenefitPanel + DeductiblePanel.

export interface BenefitSummary {
  amount: number; year: number; used: number; remaining: number;
  runOut?: "fullyCovered" | "clientPays" | "pause";
  insurerName?: string;
  copayPct?: number;
  capped?: boolean;
  autoRolled?: boolean;
  needsReview?: boolean;
  storedYear?: number;
}
interface DedSummary { amount: number; applied: number; met: number; remaining: number; }
interface SessionOpt { id: string; date: string; total: number; codeLabel?: string }

const money = (n: number) => `$${(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money0 = (n: number) => `$${(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const clampPct = (n: number) => Math.max(0, Math.min(100, n));
const r2 = (n: number) => Math.round(n * 100) / 100;

export default function InsuranceOverview({
  clientId, canEdit, today,
  insurerName, memberId, dobOnFile, sexOnFile, referralEnd, referralDaysLeft,
  benefit, deductible, deductibleApplied, dedSummary, sessions,
}: {
  clientId: string;
  canEdit: boolean;
  today: string;
  insurerName: string | null;
  memberId?: string;
  dobOnFile: boolean;
  sexOnFile: boolean;
  referralEnd?: string;
  referralDaysLeft?: number | null;
  benefit: BenefitSummary | null;
  deductible: ClientDeductible | null;
  deductibleApplied: DeductibleApplied[];
  dedSummary: DedSummary;
  sessions: SessionOpt[];
}) {
  const router = useRouter();
  const thisYear = String(Number(today.slice(0, 4)));
  const [open, setOpen] = useState(false);

  // ---- Funds editor ----
  const [fEdit, setFEdit] = useState(false);
  const [fAmt, setFAmt] = useState(benefit ? String(benefit.amount) : "");
  const [fYear, setFYear] = useState(benefit ? String(benefit.year) : thisYear);
  const [fBusy, setFBusy] = useState(false);
  const [fErr, setFErr] = useState("");

  async function saveFunds() {
    setFBusy(true); setFErr("");
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/benefit`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: Number(fAmt) || 0, year: Number(fYear) || Number(thisYear) }),
      });
      const data = await res.json();
      if (!res.ok) { setFErr(data.error || "Could not save."); return; }
      setFEdit(false);
      router.refresh();
    } catch { setFErr("Could not reach the server."); }
    finally { setFBusy(false); }
  }

  // ---- Deductible: amount editor, apply-a-session, remove ----
  const [dEdit, setDEdit] = useState(false);
  const [dAmt, setDAmt] = useState(deductible ? String(deductible.amount) : "");
  const [dYear, setDYear] = useState(deductible ? String(deductible.year) : thisYear);
  const [dBusy, setDBusy] = useState(false);
  const [dErr, setDErr] = useState("");

  const [addOpen, setAddOpen] = useState(false);
  const [pickId, setPickId] = useState("");
  const [applyDate, setApplyDate] = useState(today);
  const [applyAmt, setApplyAmt] = useState("");

  async function postDed(body: Record<string, unknown>): Promise<boolean> {
    setDBusy(true); setDErr("");
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/deductible`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { setDErr(data.error || "Could not save."); return false; }
      router.refresh();
      return true;
    } catch { setDErr("Could not reach the server."); return false; }
    finally { setDBusy(false); }
  }

  async function saveDed() {
    const ok = await postDed({ action: "set-amount", amount: Number(dAmt) || 0, year: Number(dYear) || Number(thisYear) });
    if (ok) setDEdit(false);
  }
  function pickSession(sid: string) {
    setPickId(sid);
    const s = sessions.find((x) => x.id === sid);
    if (s) { setApplyDate(s.date); setApplyAmt(String(Math.min(s.total, dedSummary.remaining))); }
  }
  async function applyNow() {
    const amount = Number(applyAmt) || 0;
    if (amount <= 0) { setDErr("Enter an amount to apply."); return; }
    const ok = await postDed({ action: "apply", sessionId: pickId || null, date: applyDate, amount });
    if (ok) { setAddOpen(false); setPickId(""); setApplyAmt(""); setApplyDate(today); }
  }

  // Sessions not yet drawn down (so the same one isn't applied twice).
  const usedIds = new Set(deductibleApplied.map((r) => r.sessionId).filter(Boolean));
  const available = sessions.filter((s) => !usedIds.has(s.id));

  // Running balance down the applied list, oldest first.
  const ordered = [...deductibleApplied].sort((a, b) => (a.date + a.id).localeCompare(b.date + b.id));
  let run = dedSummary.amount;
  const ledger = ordered.map((r) => { run = Math.max(0, r2(run - r.amount)); return { r, after: run, svc: sessions.find((s) => s.id === r.sessionId)?.codeLabel }; });

  // ---- Header facts ----
  const missing: string[] = [];
  if (!memberId) missing.push("Member ID");
  if (!dobOnFile) missing.push("DOB");
  if (!sexOnFile) missing.push("sex");
  const refStale = referralDaysLeft != null && referralDaysLeft < 0;
  const refSoon = referralDaysLeft != null && referralDaysLeft >= 0 && referralDaysLeft <= 30;
  const sub: React.ReactNode[] = [];
  sub.push(memberId ? `ID ${memberId}` : "no Member ID");
  if (referralEnd) sub.push(refStale ? `referral expired ${referralEnd}` : `referral to ${referralEnd}`);

  const fundsOut = !!benefit && benefit.remaining <= 0;
  const fundsPct = benefit && benefit.amount > 0 ? clampPct((Math.max(0, benefit.remaining) / benefit.amount) * 100) : 0;
  const dedPct = deductible && dedSummary.amount > 0 ? clampPct((dedSummary.met / dedSummary.amount) * 100) : 0;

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
              {deductible && <span>Deductible {dedSummary.remaining > 0 ? `${money0(dedSummary.remaining)} to go` : "met"}</span>}
            </div>
          )}
        </div>
        {insurerName && (missing.length > 0
          ? <span className="ins-chip warn"><i /> needs {missing.join(", ")}</span>
          : <span className="ins-chip ok"><i /> claim-ready</span>)}
      </button>

      {open && (
        <div className="ins-body">
          {/* ---------- FUNDS ---------- */}
          <div className="ins-block">
            <div className="ins-bhead">
              <span className="ins-mlab">Insurance funds</span>
              <span className="ins-bright">
                {benefit && <span className="ins-myear">{benefit.year}</span>}
                {canEdit && !fEdit && (
                  <button type="button" className="ded-link" onClick={() => { setFEdit(true); setFAmt(benefit ? String(benefit.amount) : ""); setFYear(benefit ? String(benefit.year) : thisYear); }}>
                    {benefit ? "Change" : "Set funds"}
                  </button>
                )}
              </span>
            </div>

            {benefit ? (
              <>
                <div className="ins-mnum">{money(Math.max(0, benefit.remaining))} <span className="ins-mdim">left of {money0(benefit.amount)}</span></div>
                <div className="ins-bar"><i style={{ width: `${fundsPct}%`, background: fundsOut ? "#9aa0a6" : "#3a8f78" }} /></div>
                <div className="ins-mdim ins-sub2">Used {money(benefit.used)}</div>

                {benefit.needsReview && !fEdit && (
                  <p className="ins-note warn">Rolled over to {benefit.year}. This client has a deductible, so the funds still need a check{canEdit ? " — use Change to confirm or adjust." : "."}</p>
                )}
                {benefit.autoRolled && !fEdit && (
                  <p className="ins-mdim ins-sub2">Funds rolled over automatically to {benefit.year} (no deductible on file).</p>
                )}

                {benefit.capped && fundsOut && (
                  benefit.runOut === "fullyCovered"
                    ? <p className="ins-note cover">✓ 100% covered — the {benefit.insurerName} benefit for {benefit.year} is used up, so insurance now covers visits in full (no co-pay) for the rest of the year.</p>
                    : benefit.runOut === "clientPays"
                    ? <p className="ins-note warn">Benefit used up for {benefit.year} — per {benefit.insurerName}&apos;s rule the client now pays 100% for the rest of the benefit year.</p>
                    : <p className="ins-note bad">Benefit used up for {benefit.year} — {benefit.insurerName} needs review before billing further charges.</p>
                )}
                {benefit.capped && !fundsOut && benefit.copayPct != null && (
                  <p className="ins-mdim ins-sub2">While funds remain, {benefit.insurerName} pays {100 - benefit.copayPct}% and the client&apos;s co-pay is {benefit.copayPct}%.</p>
                )}
                {!benefit.capped && fundsOut && (
                  <p className="ins-note bad">⚠ Funds used up for {benefit.year}. New insured charges will exceed the client&apos;s available funds.</p>
                )}
              </>
            ) : (
              <p className="ins-mdim ins-sub2">No funds set{canEdit ? " — add the total the insurer authorised for this plan year. Insured visits count down against it." : "."}</p>
            )}

            {fEdit && (
              <div className="ded-editrow">
                <label>Total amount (set by insurer)<input type="number" step="0.01" min="0" className="ls-in" value={fAmt} placeholder="0.00" onChange={(e) => setFAmt(e.target.value)} /></label>
                <label>Plan year<input type="number" className="ls-in" style={{ maxWidth: 110 }} value={fYear} onChange={(e) => setFYear(e.target.value)} /></label>
                <button type="button" className="ls-save sm" disabled={fBusy} onClick={saveFunds}>Save</button>
                <button type="button" className="su-del sm" onClick={() => setFEdit(false)}>Cancel</button>
              </div>
            )}
            {fErr && <p className="ded-err">{fErr}</p>}
          </div>

          {/* ---------- DEDUCTIBLE ---------- */}
          <div className="ins-block">
            <div className="ins-bhead">
              <span className="ins-mlab">Deductible</span>
              <span className="ins-bright">
                {deductible && <span className="ins-myear">{deductible.year}</span>}
                {canEdit && !dEdit && (
                  <button type="button" className="ded-link" onClick={() => { setDEdit(true); setDAmt(deductible ? String(deductible.amount) : ""); setDYear(deductible ? String(deductible.year) : thisYear); }}>
                    {deductible ? "Change" : "Set deductible"}
                  </button>
                )}
              </span>
            </div>

            {deductible ? (
              <>
                <div className="ins-mnum">{money(dedSummary.met)} <span className="ins-mdim">of {money0(dedSummary.amount)} met</span></div>
                <div className="ins-bar"><i style={{ width: `${dedPct}%`, background: dedSummary.remaining === 0 ? "#3a8f78" : "#c69a5b" }} /></div>

                <div className="ins-caprow">
                  <span className="ins-mdim">{dedSummary.remaining > 0 ? `${money(dedSummary.remaining)} to go` : "Fully met — visits now run through insurance"}</span>
                  {canEdit && dedSummary.remaining > 0 && !addOpen && (
                    <button type="button" className="ded-link" onClick={() => { setAddOpen(true); setPickId(""); setApplyAmt(""); setApplyDate(today); }}>+ Apply a session</button>
                  )}
                </div>

                {addOpen && (
                  <>
                    <div className="ded-addpay">
                      <label>Session<select className="ls-in" value={pickId} onChange={(e) => pickSession(e.target.value)}>
                        <option value="">— pick a charge —</option>
                        {available.map((s) => <option key={s.id} value={s.id}>{s.date} · {money(s.total)}{s.codeLabel ? ` · ${s.codeLabel}` : ""}</option>)}
                      </select></label>
                      <label>Date<input type="date" className="ls-in" value={applyDate} max={today} onChange={(e) => setApplyDate(e.target.value)} /></label>
                      <label>Amount applied<input type="number" step="0.01" min="0" className="ls-in" value={applyAmt} placeholder="0.00" onChange={(e) => setApplyAmt(e.target.value)} /></label>
                      <button type="button" className="ls-save sm" disabled={dBusy} onClick={applyNow}>Apply</button>
                      <button type="button" className="su-del sm" onClick={() => setAddOpen(false)}>Cancel</button>
                    </div>
                    <p className="ins-mdim ins-sub2">Only {money(dedSummary.remaining)} of the deductible is left, so at most that much can be applied — the rest of the session runs through insurance.</p>
                  </>
                )}

                {ledger.length === 0 ? (
                  <p className="ins-mdim ins-sub2">No sessions applied yet. As the patient pays out of pocket, apply each session to draw the deductible down.</p>
                ) : (
                  <ul className="ins-ledger">
                    {ledger.map(({ r, after, svc }) => (
                      <li key={r.id}>
                        <span className="amt">−{money(r.amount)}</span>
                        <span className="date">{r.date}</span>
                        <span className="meth">{svc ? `${svc} · ` : ""}deductible now {money(after)}{r.note ? ` · ${r.note}` : ""}</span>
                        {canEdit && <button type="button" className="ins-x" title="Undo this draw-down" disabled={dBusy} onClick={() => postDed({ action: "remove", entryId: r.id })}>×</button>}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <p className="ins-mdim ins-sub2">No deductible on this plan{canEdit ? " — set the figure the insurer has on file if the client has one." : "."}</p>
            )}

            {dEdit && (
              <div className="ded-editrow">
                <label>Amount (set by insurer)<input type="number" step="0.01" min="0" className="ls-in" value={dAmt} placeholder="0.00" onChange={(e) => setDAmt(e.target.value)} /></label>
                <label>Plan year<input type="number" className="ls-in" style={{ maxWidth: 110 }} value={dYear} onChange={(e) => setDYear(e.target.value)} /></label>
                <button type="button" className="ls-save sm" disabled={dBusy} onClick={saveDed}>Save</button>
                <button type="button" className="su-del sm" onClick={() => setDEdit(false)}>Cancel</button>
              </div>
            )}
            {dErr && <p className="ded-err">{dErr}</p>}
          </div>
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

        .ins-body { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 18px 28px; align-items: start; }
        .ins-block { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
        .ins-bhead { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
        .ins-bright { display: inline-flex; align-items: baseline; gap: 12px; }
        .ins-mlab { font-size: .72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); font-weight: 600; }
        .ins-myear { font-size: .74rem; color: var(--muted); }
        .ins-mnum { font-size: 1.2rem; font-weight: 700; letter-spacing: -.01em; font-variant-numeric: tabular-nums; }
        .ins-mdim { color: var(--muted); font-weight: 400; font-size: .82rem; }
        .ins-sub2 { margin: 2px 0 0; }
        .ins-bar { height: 5px; border-radius: 99px; background: var(--border, #eef0f4); overflow: hidden; margin: 4px 0 2px; }
        .ins-bar i { display: block; height: 100%; border-radius: 99px; transition: width .4s ease; }
        .ins-caprow { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-top: 4px; }

        .ins-note { font-size: .82rem; font-weight: 600; border-radius: 9px; padding: 8px 11px; margin: 6px 0 0; }
        .ins-note.warn { background: #fff6e9; color: #8a5a00; }
        .ins-note.bad { background: #fbecec; color: #9a3b2a; }
        .ins-note.cover { background: linear-gradient(115deg,#2E3192,#2E8E93); color: #fff; }

        .ins-ledger { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
        .ins-ledger li { display: flex; align-items: baseline; gap: 10px; font-size: .84rem; padding: 5px 0; border-bottom: 1px solid var(--border, #f1f3f6); }
        .ins-ledger li:last-child { border-bottom: 0; }
        .ins-ledger .amt { font-weight: 700; font-variant-numeric: tabular-nums; color: #b06a2a; white-space: nowrap; }
        .ins-ledger .date { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
        .ins-ledger .meth { color: var(--muted); flex: 1; }
        .ins-x { background: none; border: 0; color: #b0b6bf; font-size: 1.05rem; line-height: 1; cursor: pointer; padding: 0 2px; }
        .ins-x:hover { color: #c0392b; }
      `}</style>
    </div>
  );
}
