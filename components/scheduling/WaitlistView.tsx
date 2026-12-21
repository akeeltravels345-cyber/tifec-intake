"use client";

import { useState } from "react";
import type { WaitlistEntry, WaitStatus } from "@/lib/scheduling";

interface Row extends WaitlistEntry { typeName: string; clinicianName: string; autoOfferedAt?: string | null; }

/** A free slot that fits one waiting person (see lib/waitlistOpenings). */
export interface OpeningRow { entryId: string; label: string; clinicianName: string; lengthMin: number; }

export default function WaitlistView({ initial, openings = [] }: { initial: Row[]; openings?: OpeningRow[] }) {
  const [rows, setRows] = useState<Row[]>(initial);

  async function set(id: string, status: WaitStatus) {
    setRows((rs) => status === "booked" || status === "removed" ? rs.filter((r) => r.id !== id) : rs.map((r) => (r.id === id ? { ...r, status } : r)));
    await fetch("/api/scheduling/waitlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) });
  }
  const ago = (iso: string) => { const d = Math.floor((Date.now() - Date.parse(iso)) / 86400e3); return d <= 0 ? "today" : d === 1 ? "1 day" : `${d} days`; };
  const agoPhrase = (iso: string) => { const a = ago(iso); return a === "today" ? "today" : `${a} ago`; };

  return (
    <div className="wl2">
      <div className="wl2-head">
        <h1 className="wl2-h1">Waitlist</h1>
        <p className="wl2-sub">When an appointment is cancelled, everyone here who matches that slot is emailed automatically and whoever claims first gets it. The buttons below are just your own notes — they don&apos;t email anyone.</p>
      </div>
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
                <button className="ok" onClick={() => set(r.id, "booked")}>Booked</button>
                <button className="rm" onClick={() => set(r.id, "removed")}>Remove</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {rows.length > 0 && (
        <section className="wl2-open" aria-labelledby="wl2-open-h">
          <h2 id="wl2-open-h">Openings that fit</h2>
          <p className="wl2-sub">Free slots in the next 10 days that match someone&apos;s request. Suggestions only: nothing is booked or held, and no one is emailed.</p>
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
    </div>
  );
}
