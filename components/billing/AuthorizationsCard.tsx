"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export interface AuthRow { id: string; status: string; createdAt: string; updatedAt: string }

export default function AuthorizationsCard({ clientId, initial }: { clientId: string; initial: AuthRow[] }) {
  const router = useRouter();
  const [rows] = useState<AuthRow[]>(initial);
  const [creating, setCreating] = useState(false);

  async function startNew() {
    setCreating(true);
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/authorizations`, { method: "POST" });
      if (!res.ok) { alert("Could not start an authorization."); return; }
      const j = await res.json();
      router.push(`/billing/clients/${clientId}/authorizations/${j.id}`);
    } finally { setCreating(false); }
  }

  const fmt = (iso: string) => { try { return new Date(iso).toLocaleDateString(); } catch { return iso; } };

  return (
    <div>
      {rows.length === 0 ? (
        <p style={{ margin: "0 0 12px", fontSize: 13.5, color: "var(--muted)" }}>
          No authorizations yet. Start one and the system prefills the HSA referral from this client&apos;s record.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, margin: "0 0 14px" }}>
          {rows.map((r) => (
            <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 12px", border: "1px solid var(--line)", borderRadius: 9, background: "var(--card)" }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>CINICO referral</div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{r.status} · started {fmt(r.createdAt)}</div>
              </div>
              <a href={`/billing/clients/${clientId}/authorizations/${r.id}`} style={{ fontSize: 13, fontWeight: 600, color: "var(--teal-deep, #27787c)" }}>Open / edit</a>
              <a href={`/api/billing/clients/${clientId}/authorizations/${r.id}/pdf`} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, fontWeight: 600, color: "var(--teal-deep, #27787c)" }}>Referral PDF</a>
              <a href={`/api/billing/clients/${clientId}/authorizations/${r.id}/roi-pdf`} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, fontWeight: 600, color: "var(--teal-deep, #27787c)" }}>ROI PDF</a>
              <a href={`/api/billing/clients/${clientId}/authorizations/${r.id}/authform-pdf`} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, fontWeight: 600, color: "var(--teal-deep, #27787c)" }}>Authorization PDF</a>
            </div>
          ))}
        </div>
      )}
      <button onClick={startNew} disabled={creating} style={{ font: "600 14px 'Open Sans'", padding: "9px 16px", borderRadius: 8, border: "1px solid var(--teal, #319a9f)", background: "var(--teal, #319a9f)", color: "#fff", cursor: "pointer" }}>
        {creating ? "Starting…" : "New CINICO referral"}
      </button>
    </div>
  );
}
