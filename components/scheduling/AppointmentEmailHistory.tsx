"use client";

import { useState } from "react";

interface Em { id: string; at: string; kind: string; subject: string; to: string; ok: boolean; reason?: string }

const LABELS: Record<string, string> = {
  invoice: "Invoice", claim: "Claim", booking: "Booking", intake: "Intake",
  reminder: "Reminder", reschedule: "Reschedule", cancel: "Cancellation",
  waitlist: "Waitlist", birthday: "Birthday", portal: "Portal link", other: "Email",
};
const label = (k: string) => LABELS[k] || "Email";
const whenFmt = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? iso : d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }); };

/** The same email history shown on the client profile, for one appointment's
 *  client. Lazy-loads on first open, so it costs nothing until a staff member
 *  wants to see what was sent. Self-contained styling so it drops into the
 *  desktop calendar card and the mobile detail sheet alike. */
export default function AppointmentEmailHistory({ apptId }: { apptId: string }) {
  const [open, setOpen] = useState(false);
  const [emails, setEmails] = useState<Em[] | null>(null);
  const [loaded, setLoaded] = useState(false);

  async function load() {
    try {
      const r = await fetch(`/api/scheduling/appointment-emails?id=${encodeURIComponent(apptId)}`, { credentials: "include" });
      const d = await r.json().catch(() => ({}));
      setEmails(Array.isArray(d.emails) ? d.emails : []);
    } catch { setEmails([]); }
    setLoaded(true);
  }
  function toggle() { const n = !open; setOpen(n); if (n && !loaded) load(); }

  return (
    <div style={{ marginTop: 14, borderTop: "1px solid var(--line, #e6ecea)", paddingTop: 12 }}>
      <button
        type="button"
        onClick={toggle}
        style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", color: "var(--ink, #1c2a31)" }}
      >
        <span style={{ fontWeight: 700, fontSize: 13.5 }}>Email history{emails ? ` (${emails.length})` : ""}</span>
        <span style={{ marginLeft: "auto", fontSize: 12.5, color: "var(--muted, #7f8d90)" }}>{open ? "Hide ▾" : "Show ▸"}</span>
      </button>
      {open && (
        emails === null ? (
          <p style={{ fontSize: 13, color: "var(--muted, #7f8d90)", margin: "8px 0 0" }}>Loading…</p>
        ) : emails.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--muted, #7f8d90)", margin: "8px 0 0" }}>No emails sent to this client yet. Every booking, reminder, invoice and more will show here.</p>
        ) : (
          <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            {emails.map((e) => (
              <li key={e.id} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <span style={{ flex: "0 0 auto", marginTop: 1, fontSize: 10, fontWeight: 700, letterSpacing: ".03em", textTransform: "uppercase", color: e.ok ? "#1f6165" : "#b4532a", background: e.ok ? "#eef8f7" : "#fdeee8", border: `1px solid ${e.ok ? "#bfe0df" : "#f0cdbb"}`, borderRadius: 5, padding: "1px 6px" }}>{e.ok ? "Sent" : "Failed"}</span>
                <span style={{ flex: "1 1 auto", minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 13.5, color: "var(--ink, #1c2a31)", fontWeight: 600 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: ".03em", textTransform: "uppercase", color: "var(--muted, #7f8d90)", background: "var(--chip-bg, #eef2f1)", borderRadius: 5, padding: "1px 6px", marginRight: 7 }}>{label(e.kind)}</span>
                    {e.subject}
                  </span>
                  <span style={{ display: "block", fontSize: 12, color: "var(--muted, #7f8d90)", marginTop: 1 }}>to {e.to} · {whenFmt(e.at)}</span>
                  {!e.ok && e.reason && <span style={{ display: "block", fontSize: 12, color: "#b4532a", marginTop: 1 }}>{e.reason}</span>}
                </span>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
