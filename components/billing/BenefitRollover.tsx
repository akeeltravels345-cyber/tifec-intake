"use client";

import { useState } from "react";
import Link from "next/link";

export interface RollRow {
  id: string;
  name: string;
  insurer: string;
  storedYear: number;  // the plan year the funds are still set for
  amount: number;      // the funds pool carried on the stored record
  lastUsed: number;    // insurance drawn down in the stored (old) year
  deductible: number;  // the client's deductible amount (reason they need review)
  newYear: number;     // the year to roll the funds into
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Billers approve (or adjust) next year's insurance funds for clients who have a
// deductible. Clients with NO deductible roll over automatically and never appear
// here; a deductible changes what the insurer actually pays, so those need a human
// to confirm the new year's pool before any charge draws it down.
export default function BenefitRollover({ rows, year }: { rows: RollRow[]; year: number }) {
  const [pending, setPending] = useState<RollRow[]>(rows);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; amount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function roll(row: RollRow, amount: number) {
    if (!Number.isFinite(amount) || amount < 0) { setError("Enter a valid amount."); return; }
    setBusy(row.id);
    setError(null);
    try {
      const res = await fetch(`/api/billing/clients/${row.id}/benefit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, year: row.newYear }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data?.error || "Could not save the funds."); setBusy(null); return; }
      setPending((p) => p.filter((r) => r.id !== row.id));
      setDone({ name: row.name, amount });
    } catch {
      setError("Could not reach the server. Try again.");
    }
    setBusy(null);
  }

  return (
    <div className="su-wrap">
      <h1 className="su-h1">Insurance funds to roll over</h1>
      <p className="su-sub">
        A new plan year started, so insurance funds reset. Clients with no deductible were rolled over
        automatically. These clients have a deductible, so their {year} funds need your review before any
        new charge draws them down. Approve to carry the same amount into {year}, or set a new amount.
      </p>

      {done && (
        <div className="su-note ok" role="status">
          Set {done.name}&apos;s {year} funds to {money(done.amount)}.
        </div>
      )}
      {error && <div className="su-note bad" role="alert">{error}</div>}

      {pending.length === 0 ? (
        <div className="su-empty">
          <p>Nothing to review. Every client&apos;s insurance funds are up to date for {year}.</p>
        </div>
      ) : (
        <ul className="roll-list">
          {pending.map((row) => {
            const typed = edits[row.id];
            const amount = typed !== undefined ? Number(typed) : row.amount;
            return (
              <li key={row.id} className="roll-row">
                <div className="roll-main">
                  <Link href={`/billing/clients/${row.id}`} className="roll-name">{row.name}</Link>
                  <span className="roll-meta">
                    {row.insurer} · deductible {money(row.deductible)}
                  </span>
                  <span className="roll-meta">
                    {row.storedYear} funds {money(row.amount)} · used {money(row.lastUsed)} last year
                  </span>
                </div>
                <div className="roll-act">
                  <label className="roll-amt">
                    <span>{year} funds</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      value={typed !== undefined ? typed : String(row.amount)}
                      onChange={(e) => setEdits((m) => ({ ...m, [row.id]: e.target.value }))}
                      disabled={busy === row.id}
                    />
                  </label>
                  <button
                    type="button"
                    className="roll-btn"
                    onClick={() => roll(row, amount)}
                    disabled={busy === row.id}
                  >
                    {busy === row.id ? "Saving..." : typed !== undefined && Number(typed) !== row.amount ? `Save ${money(Number(typed) || 0)}` : `Approve ${money(row.amount)}`}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <style>{`
        .su-wrap { max-width: 760px; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
        .su-h1 { font-size: 1.4rem; font-weight: 700; margin: 0 0 .35rem; }
        .su-sub { color: var(--muted); font-size: .9rem; line-height: 1.5; margin: 0 0 1.25rem; }
        .su-note { border-radius: 10px; padding: .6rem .8rem; font-size: .88rem; margin-bottom: 1rem; }
        .su-note.ok { background: #e5f3ec; color: #1c6a6e; }
        .su-note.bad { background: #fbe9e7; color: #bd3a29; }
        .su-empty { border: 1px dashed var(--border, #d8dee8); border-radius: 12px; padding: 1.5rem; text-align: center; color: var(--muted); }
        .roll-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .6rem; }
        .roll-row { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; justify-content: space-between;
          border: 1px solid var(--border, #e4e8f0); border-radius: 12px; padding: .8rem 1rem; background: var(--card, #fff); }
        .roll-main { display: flex; flex-direction: column; gap: .15rem; min-width: 0; }
        .roll-name { font-weight: 600; text-decoration: none; color: var(--fg, #1a2233); }
        .roll-name:hover { text-decoration: underline; }
        .roll-meta { font-size: .8rem; color: var(--muted); }
        .roll-act { display: flex; align-items: flex-end; gap: .6rem; }
        .roll-amt { display: flex; flex-direction: column; gap: .2rem; font-size: .72rem; color: var(--muted); }
        .roll-amt input { width: 120px; padding: .4rem .5rem; border: 1px solid var(--border, #d8dee8); border-radius: 8px; font-size: .9rem; }
        .roll-btn { padding: .5rem .85rem; border: 0; border-radius: 9px; background: var(--accent, #2f6f6b); color: #fff; font-weight: 600; font-size: .85rem; cursor: pointer; white-space: nowrap; }
        .roll-btn:disabled { opacity: .55; cursor: default; }
      `}</style>
    </div>
  );
}
