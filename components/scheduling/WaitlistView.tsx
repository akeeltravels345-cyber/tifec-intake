"use client";

import { useRef, useState } from "react";
import type { WaitlistEntry, WaitStatus } from "@/lib/scheduling";
import type { WaitlistBookingSummary } from "@/lib/waitlistOffers";

interface Row extends WaitlistEntry { typeName: string; clinicianName: string; autoOfferedAt?: string | null; }

/** A free slot that fits one waiting person (see lib/waitlistOpenings). */
export interface OpeningRow { entryId: string; label: string; clinicianName: string; lengthMin: number; }

export default function WaitlistView({ initial, handled = [], openings = [], stats }: { initial: Row[]; handled?: Row[]; openings?: OpeningRow[]; stats?: WaitlistBookingSummary }) {
  const [rows, setRows] = useState<Row[]>(initial);
  const [done, setDone] = useState<Row[]>(handled);
  const [undo, setUndo] = useState<{ row: Row; prev: WaitStatus } | null>(null);
  const [showHandled, setShowHandled] = useState(false);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function post(id: string, status: WaitStatus) {
    return fetch("/api/scheduling/waitlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) });
  }

  // "Booked" / "Remove" drop someone off the active list — these are reversible:
  // the entry moves to "recently handled" and a short Undo appears.
  async function set(id: string, status: WaitStatus) {
    const row = rows.find((r) => r.id === id);
    if ((status === "booked" || status === "removed") && row) {
      const moved: Row = { ...row, status };
      setRows((rs) => rs.filter((r) => r.id !== id));
      setDone((d) => [moved, ...d.filter((r) => r.id !== id)]);
      setUndo({ row: moved, prev: row.status });
      if (undoTimer.current) clearTimeout(undoTimer.current);
      undoTimer.current = setTimeout(() => setUndo(null), 9000);
    } else {
      setRows((rs) => rs.map((r) => (r.id === id ? { ...r, status } : r)));
    }
    await post(id, status);
  }

  // Put a handled entry back on the active waitlist (undo, or the "put back" button).
  async function restoreTo(id: string, status: WaitStatus) {
    const row = done.find((r) => r.id === id);
    if (!row) return;
    setDone((d) => d.filter((r) => r.id !== id));
    setRows((rs) => [...rs, { ...row, status }].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    setUndo(null);
    await post(id, status);
  }

  const ago = (iso: string) => { const d = Math.floor((Date.now() - Date.parse(iso)) / 86400e3); return d <= 0 ? "today" : d === 1 ? "1 day" : `${d} days`; };
  const agoPhrase = (iso: string) => { const a = ago(iso); return a === "today" ? "today" : `${a} ago`; };

  return (
    <div className="wl2">
      <div className="wl2-head">
        <h1 className="wl2-h1">Waitlist</h1>
        <p className="wl2-sub">When an appointment is cancelled, everyone here who matches that slot is emailed automatically and whoever claims first gets it. The buttons below are just your own notes — they don&apos;t email anyone.</p>
      </div>

      {stats && (stats.booked > 0 || stats.offered > 0 || stats.waiting > 0) && (
        <div className="wl2-stats">
          <div className="wl2-statrow">
            <div className="wl2-stat"><b>{stats.booked}</b><span>booked from waitlist</span></div>
            <div className="wl2-stat"><b>{stats.offered}</b><span>slots offered</span></div>
            <div className="wl2-stat"><b>{stats.notified}</b><span>offer emails sent</span></div>
            <div className="wl2-stat"><b>{stats.waiting}</b><span>waiting now</span></div>
          </div>
          {stats.booked > 0 && (
            <p className="wl2-statnote">
              Of {stats.booked} booked from the waitlist, {stats.bookedAuto} claimed the auto-offer email{stats.bookedManual > 0 ? ` and ${stats.bookedManual} ${stats.bookedManual === 1 ? "was" : "were"} marked booked by staff` : ""}. All time.
            </p>
          )}
        </div>
      )}

      {undo && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, background: "var(--card)", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 14px", margin: "0 0 14px" }}>
          <span style={{ fontSize: 13.5, color: "var(--ink)", fontWeight: 600 }}>
            {undo.row.name} marked {undo.row.status === "booked" ? "booked" : "removed"} and taken off the active waitlist. Nobody was emailed.
          </span>
          <button onClick={() => restoreTo(undo.row.id, undo.prev)} style={{ marginLeft: "auto", font: "600 12px 'Open Sans'", border: "1px solid var(--teal)", color: "var(--teal-deep)", background: "var(--card)", borderRadius: 8, padding: "6px 12px", cursor: "pointer", whiteSpace: "nowrap" }}>Undo</button>
        </div>
      )}

      {rows.length === 0 ? (
        <p className="wl2-empty">No one is waiting right now.</p>
      ) : (
        <div className="wl2-list">
          {rows.map((r) => (
            <div key={r.id} className={`wl2-row ${r.status === "offered" || r.autoOfferedAt ? "offered" : ""}`}>
              <div className="wl2-main">
                <div className="wl2-name">{r.name}
                  {r.autoOfferedAt
                    ? <span className="wl2-pill" title="The system emailed this person a claim link when a slot opened.">emailed {agoPhrase(r.autoOfferedAt)}</span>
                    : r.status === "offered" && <span className="wl2-pill" title="A staff member marked this as contacted. No email was sent by the system.">contacted</span>}
                </div>
                <div className="wl2-meta">
                  {r.email && <span>{r.email}</span>}
                  {r.phone && <span>{r.phone}</span>}
                  {r.typeName && <span className="wl2-tag">{r.typeName}</span>}
                  {r.clinicianName && <span>prefers {r.clinicianName}</span>}
                  <span className="wl2-when">waiting {ago(r.createdAt)}</span>
                </div>
                {r.note && <div className="wl2-note">{r.note}</div>}
              </div>
              <div className="wl2-actions">
                {r.status !== "offered" && <button onClick={() => set(r.id, "offered")}>Mark contacted</button>}
                <button className="ok" onClick={() => set(r.id, "booked")}>Mark booked</button>
                <button className="rm" onClick={() => set(r.id, "removed")}>Remove</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {rows.length > 0 && (
        <section className="wl2-open" aria-labelledby="wl2-open-h">
          <h2 id="wl2-open-h">Openings that fit</h2>
          <p className="wl2-sub">Free slots in the next 10 days that match someone&apos;s request. Each day we automatically email the longest-waiting person their best-fitting opening with a one-tap claim link; whoever claims first gets it. Nothing is booked or held until they claim. You can also contact someone by hand below.</p>
          {(() => {
            const shown = openings
              .map((o) => ({ o, r: rows.find((r) => r.id === o.entryId) }))
              .filter((x): x is { o: OpeningRow; r: Row } => !!x.r);
            if (shown.length === 0) {
              return <p className="wl2-empty">No free slots in the next 10 days match anyone waiting. People without a chosen service can&apos;t be matched.</p>;
            }
            return (
              <div className="wl2-opengrid">
                {shown.map(({ o, r }) => (
                  <div key={o.entryId} className="wl2-opencard">
                    <div className="wl2-openwhen">{o.label}</div>
                    <div className="wl2-openwho">{o.clinicianName}{o.lengthMin ? ` · ${o.lengthMin} min` : ""}</div>
                    <div className="wl2-openfoot">
                      <span className="wl2-openfit">Fits {r.name}{r.typeName ? ` · ${r.typeName}` : ""}</span>
                      {r.status === "offered"
                        ? <span className="wl2-pill">contacted</span>
                        : <button type="button" onClick={() => set(r.id, "offered")}>Mark contacted</button>}
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </section>
      )}

      {done.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <button onClick={() => setShowHandled((v) => !v)} style={{ font: "600 13px 'Open Sans'", border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)", borderRadius: 8, padding: "7px 12px", cursor: "pointer" }}>
            {showHandled ? "Hide" : "Show"} recently handled ({done.length})
          </button>
          {showHandled && (
            <div className="wl2-list" style={{ marginTop: 12 }}>
              {done.slice(0, 40).map((r) => (
                <div key={r.id} className="wl2-row" style={{ opacity: 0.85 }}>
                  <div className="wl2-main">
                    <div className="wl2-name">{r.name}
                      <span className="wl2-pill" title="Taken off the active waitlist by a staff click. No email was sent.">{r.status}</span>
                    </div>
                    <div className="wl2-meta">
                      {r.email && <span>{r.email}</span>}
                      {r.typeName && <span className="wl2-tag">{r.typeName}</span>}
                      {r.clinicianName && <span>prefers {r.clinicianName}</span>}
                      <span className="wl2-when">joined {agoPhrase(r.createdAt)}</span>
                    </div>
                  </div>
                  <div className="wl2-actions">
                    <button onClick={() => restoreTo(r.id, "waiting")}>Put back on waitlist</button>
                  </div>
                </div>
              ))}
              {done.length > 40 && <p className="wl2-sub" style={{ marginTop: 8 }}>Showing the 40 most recent.</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
