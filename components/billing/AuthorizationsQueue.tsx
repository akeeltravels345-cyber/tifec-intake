"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export interface ReferralNeedRow {
  clientId: string;
  name: string;
  insurerName: string;
  endDate?: string;
  state: "expiring" | "expired";
  daysLeft: number | null;
  hasAuth: boolean;
  authId?: string;
  authStatus?: string;
}

function dueLabel(r: ReferralNeedRow): string {
  if (r.state === "expired") {
    const d = Math.abs(r.daysLeft ?? 0);
    return `Expired ${d} day${d === 1 ? "" : "s"} ago`;
  }
  const d = r.daysLeft ?? 0;
  return d === 0 ? "Expires today" : `Expires in ${d} day${d === 1 ? "" : "s"}`;
}

export default function AuthorizationsQueue({ needs }: { needs: ReferralNeedRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  // Start a fresh authorization for a client (prefilled server-side), then open it.
  async function start(clientId: string) {
    setBusy(clientId);
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/authorizations`, { method: "POST" });
      if (!res.ok) { alert("Could not start an authorization."); return; }
      const j = await res.json();
      router.push(`/billing/clients/${clientId}/authorizations/${j.id}`);
    } finally { setBusy(null); }
  }

  if (needs.length === 0) {
    return (
      <div className="su-card" style={{ padding: "20px", marginTop: 14 }}>
        <p style={{ margin: 0, fontSize: 14, color: "var(--muted)" }}>
          Nothing needs an authorization right now. Clients appear here when a referral-requiring insurer&rsquo;s referral is within 30 days of expiry or has expired.
        </p>
      </div>
    );
  }

  return (
    <div style={{ marginTop: 14 }}>
      <h2 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 8px", color: "var(--ink)" }}>
        Referral expiring / expired <span style={{ color: "var(--muted)", fontWeight: 500 }}>({needs.length})</span>
      </h2>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {needs.map((r) => (
          <div key={r.clientId} style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 14px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--card)" }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", flex: "0 0 auto", background: r.state === "expired" ? "#c0392b" : "#d19a2f" }} title={r.state} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <Link href={`/billing/clients/${r.clientId}`} style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{r.name}</Link>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                {r.insurerName} · {dueLabel(r)}{r.endDate ? ` · ends ${r.endDate}` : ""}
              </div>
            </div>
            {r.hasAuth && r.authId ? (
              <Link href={`/billing/clients/${r.clientId}/authorizations/${r.authId}`} style={{ fontSize: 13, fontWeight: 600, color: "var(--teal-deep, #27787c)", whiteSpace: "nowrap" }}>
                Open authorization{r.authStatus && r.authStatus !== "draft" ? ` · ${r.authStatus}` : ""}
              </Link>
            ) : (
              <button onClick={() => start(r.clientId)} disabled={busy === r.clientId} style={{ font: "600 13px 'Open Sans'", padding: "7px 13px", borderRadius: 8, border: "1px solid var(--teal, #319a9f)", background: "var(--teal, #319a9f)", color: "#fff", cursor: "pointer", whiteSpace: "nowrap" }}>
                {busy === r.clientId ? "Starting…" : "Start authorization"}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
