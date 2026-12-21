"use client";

import { useState } from "react";

export interface AutofixItem {
  id: string;
  crashPath: string;
  title: string;
  summary: string;
  prUrl: string;
  prNumber: number | null;
  createdAt: string;
}

function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (!t) return "";
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export default function AutofixPanel({ fixes }: { fixes: AutofixItem[] }) {
  const [rows, setRows] = useState<AutofixItem[]>(fixes);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function decide(id: string, action: "approve" | "dismiss") {
    setBusy(id);
    setNote(null);
    try {
      const res = await fetch("/api/admin/autofix/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setNote(data.error ? `Couldn't ${action}: ${data.error}` : `Couldn't ${action} that fix.`);
        if (data.prUrl) window.open(data.prUrl, "_blank", "noopener");
        setBusy(null);
        return;
      }
      // open-pr means there's no in-app merge token: send them to GitHub to merge.
      if (data.status === "open-pr" && data.prUrl) window.open(data.prUrl, "_blank", "noopener");
      if (action === "approve") {
        setNote(data.status === "merged" ? "Approved and deploying." : "Approved — finish the merge in the tab that opened.");
      }
      setRows((r) => r.filter((x) => x.id !== id));
    } catch {
      setNote("Network error. Try again.");
    }
    setBusy(null);
  }

  if (rows.length === 0) {
    return (
      <div className="card">
        <h2 className="section-title">Auto-fixes to approve</h2>
        <p className="section-desc" style={{ marginBottom: 0 }}>
          Nothing waiting. When the system catches a page crash, a proposed fix shows up here for you to approve.
        </p>
      </div>
    );
  }

  return (
    <div className="card" style={{ borderColor: "var(--brand, #B88A3E)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h2 className="section-title" style={{ margin: 0 }}>Auto-fixes to approve</h2>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: "#fff", background: "var(--brand, #B88A3E)", borderRadius: 999, padding: "2px 10px" }}>
          {rows.length}
        </span>
      </div>
      <p className="section-desc" style={{ marginTop: 6 }}>
        The system found these page crashes and wrote a fix for each. Review and approve to deploy, or dismiss.
      </p>

      {note && (
        <div style={{ fontSize: 13.5, color: "var(--brand, #B88A3E)", background: "var(--brand-tint, #FBF6EC)", border: "1px solid var(--edge, #ECE6DA)", borderRadius: 10, padding: "9px 12px", marginBottom: 12 }}>
          {note}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {rows.map((f) => (
          <div key={f.id} style={{ border: "1px solid var(--edge, #ECE6DA)", borderRadius: 12, padding: "14px 16px", background: "var(--surface, #fff)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "baseline" }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{f.title}</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>{timeAgo(f.createdAt)}</div>
            </div>
            {f.crashPath && (
              <div style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5, color: "var(--muted)", marginTop: 3 }}>
                {f.crashPath}
              </div>
            )}
            <p style={{ fontSize: 13.5, lineHeight: 1.5, margin: "9px 0 0", whiteSpace: "pre-wrap" }}>{f.summary}</p>

            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 13 }}>
              <button
                type="button"
                disabled={busy === f.id}
                onClick={() => decide(f.id, "approve")}
                style={{
                  border: "none", background: "var(--brand, #B88A3E)", color: "#fff", borderRadius: 10,
                  padding: "9px 18px", fontWeight: 700, fontSize: 14, cursor: busy ? "default" : "pointer", opacity: busy === f.id ? 0.6 : 1,
                }}
              >
                {busy === f.id ? "Working…" : "Approve & deploy"}
              </button>
              {f.prUrl && (
                <a href={f.prUrl} target="_blank" rel="noopener noreferrer" className="back-link" style={{ fontSize: 13.5 }}>
                  Review the change →
                </a>
              )}
              <button
                type="button"
                disabled={busy === f.id}
                onClick={() => decide(f.id, "dismiss")}
                style={{ border: "none", background: "transparent", color: "var(--muted)", fontSize: 13, cursor: "pointer", marginLeft: "auto", textDecoration: "underline" }}
              >
                Dismiss
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
