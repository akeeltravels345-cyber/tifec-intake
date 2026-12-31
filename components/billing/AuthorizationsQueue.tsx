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

export interface PendingReferral {
  id: string;
  patientName: string;
  referrerName: string;
  referrerOrg?: string;
  insurerName?: string;
  reason?: string;
  requestedClinician?: string | null;
  attachmentCount: number;
  submittedAt: string; // ISO
}

function dueLabel(r: ReferralNeedRow): string {
  if (r.state === "expired") {
    const d = Math.abs(r.daysLeft ?? 0);
    return `Expired ${d} day${d === 1 ? "" : "s"} ago`;
  }
  const d = r.daysLeft ?? 0;
  return d === 0 ? "Expires today" : `Expires in ${d} day${d === 1 ? "" : "s"}`;
}

function shortDate(iso: string): string {
  try { return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); }
  catch { return iso.slice(0, 10); }
}

export default function AuthorizationsQueue({ needs, pending = [] }: { needs: ReferralNeedRow[]; pending?: PendingReferral[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  // Referrals handled in this view, so they drop out without a full reload.
  const [handled, setHandled] = useState<Record<string, "accepted" | "declined">>({});

  // Start a fresh authorization for a client (prefilled server-side), then open it.
  async function start(clientId: string) {
    setBusy(`auth:${clientId}`);
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/authorizations`, { method: "POST" });
      if (!res.ok) { alert("Could not start an authorization."); return; }
      const j = await res.json();
      router.push(`/billing/clients/${clientId}/authorizations/${j.id}`);
    } finally { setBusy(null); }
  }

  async function accept(id: string) {
    setBusy(`accept:${id}`);
    try {
      const res = await fetch(`/api/billing/referrals/${id}/accept`, { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { alert(j.error || "Could not accept this referral."); return; }
      setHandled((h) => ({ ...h, [id]: "accepted" }));
      if (j.clientId) router.push(`/billing/clients/${j.clientId}`);
    } finally { setBusy(null); }
  }

  async function decline(id: string) {
    if (!confirm("Decline this referral? No client will be created.")) return;
    setBusy(`decline:${id}`);
    try {
      const res = await fetch(`/api/billing/referrals/${id}/decline`, { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { alert(j.error || "Could not decline this referral."); return; }
      setHandled((h) => ({ ...h, [id]: "declined" }));
    } finally { setBusy(null); }
  }

  const visiblePending = pending.filter((p) => !handled[p.id]);

  const empty = needs.length === 0 && visiblePending.length === 0;
  if (empty) {
    return (
      <div className="su-card" style={{ padding: "20px", marginTop: 14 }}>
        <p style={{ margin: 0, fontSize: 14, color: "var(--muted)" }}>
          Nothing needs attention right now. New referrals from the <Link href="/refer" style={{ color: "var(--teal-deep, #27787c)" }}>public portal</Link> land here, as do clients whose referral-requiring insurer referral is within 30 days of expiry or has expired.
        </p>
      </div>
    );
  }

  return (
    <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 22 }}>
      {/* SECTION B — new referrals from the public portal */}
      {visiblePending.length > 0 && (
        <div>
          <h2 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 8px", color: "var(--ink)" }}>
            New referrals <span style={{ color: "var(--muted)", fontWeight: 500 }}>({visiblePending.length})</span>
          </h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {visiblePending.map((p) => (
              <div key={p.id} style={{ padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--card)" }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                  <span style={{ width: 9, height: 9, borderRadius: "50%", flex: "0 0 auto", marginTop: 5, background: "#319a9f" }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{p.patientName}</div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                      From {p.referrerName}{p.referrerOrg ? ` · ${p.referrerOrg}` : ""} · {shortDate(p.submittedAt)}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                      {p.insurerName ? `${p.insurerName} · ` : ""}
                      {p.requestedClinician ? `Requested: ${p.requestedClinician} · ` : ""}
                      {p.attachmentCount} file{p.attachmentCount === 1 ? "" : "s"}
                    </div>
                    {p.reason && <div style={{ fontSize: 12.5, color: "var(--ink)", marginTop: 6, whiteSpace: "pre-wrap" }}>{p.reason}</div>}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "0 0 auto" }}>
                    <button onClick={() => accept(p.id)} disabled={!!busy} style={{ font: "600 13px 'Open Sans'", padding: "7px 13px", borderRadius: 8, border: "1px solid var(--teal, #319a9f)", background: "var(--teal, #319a9f)", color: "#fff", cursor: "pointer", whiteSpace: "nowrap" }}>
                      {busy === `accept:${p.id}` ? "Accepting…" : "Accept"}
                    </button>
                    <button onClick={() => decline(p.id)} disabled={!!busy} style={{ font: "600 13px 'Open Sans'", padding: "7px 13px", borderRadius: 8, border: "1px solid var(--line)", background: "transparent", color: "var(--muted)", cursor: "pointer", whiteSpace: "nowrap" }}>
                      {busy === `decline:${p.id}` ? "…" : "Decline"}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SECTION A — expiring / expired referrals */}
      {needs.length > 0 && (
        <div>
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
                  <button onClick={() => start(r.clientId)} disabled={busy === `auth:${r.clientId}`} style={{ font: "600 13px 'Open Sans'", padding: "7px 13px", borderRadius: 8, border: "1px solid var(--teal, #319a9f)", background: "var(--teal, #319a9f)", color: "#fff", cursor: "pointer", whiteSpace: "nowrap" }}>
                    {busy === `auth:${r.clientId}` ? "Starting…" : "Start authorization"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
