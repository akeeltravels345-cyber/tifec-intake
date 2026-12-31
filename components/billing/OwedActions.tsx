"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface OwedRowActions {
  clientId: string;
  name: string;
  total: number;
  copay: number;
  selfPay: number;
  sessionIds: string[];
  hasSelfPay: boolean;
}

export default function OwedActions({ row, today, paymentsEnabled }: { row: OwedRowActions; today: string; paymentsEnabled?: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<null | "collect" | "discount">(null);
  const [amount, setAmount] = useState(row.total.toFixed(2));
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [linkState, setLinkState] = useState<"" | "sending" | "sent" | "error">("");

  async function sendPayLink() {
    setLinkState("sending");
    try {
      const res = await fetch("/api/billing/pay-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: row.clientId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) { setLinkState("error"); setErr(data.error || "Couldn't send the link."); return; }
      setLinkState(data.sent ? "sent" : "error");
      if (!data.sent) setErr(data.reason || "Email isn't set up.");
      setTimeout(() => setLinkState(""), 4000);
    } catch {
      setLinkState("error"); setErr("Network error.");
    }
  }

  function open(m: "collect" | "discount") {
    setErr("");
    setAmount(row.total.toFixed(2));
    setDate(today);
    setMode(m);
  }

  async function submit() {
    const amt = Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
    if (!Number.isFinite(amt) || amt <= 0) { setErr("Enter an amount."); return; }
    if (amt > row.total + 0.005) { setErr(`That's more than the ${money(row.total)} owed.`); return; }
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/billing/collect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: row.clientId, sessionIds: row.sessionIds, action: mode, amount: amt, date }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) { setErr(data.error || "Couldn't save that."); setBusy(false); return; }
      setMode(null);
      router.refresh();
    } catch {
      setErr("Network error. Try again.");
    }
    setBusy(false);
  }

  const editHref = row.sessionIds.length === 1
    ? `/billing/clients/${row.clientId}?edit=${row.sessionIds[0]}`
    : `/billing/clients/${row.clientId}`;
  const invoiceHref = row.hasSelfPay
    ? `/billing/clients/${row.clientId}/invoice`
    : `/billing/clients/${row.clientId}/invoice?type=copay`;

  return (
    <div style={{ position: "relative", display: "inline-block" }}>
      <div className="bal-acts">
        <button type="button" className="bal-collect" onClick={() => open("collect")} title="Record a payment you received">Collected</button>
        <button type="button" className="bal-discount" onClick={() => open("discount")} title="Forgive part or all of what's owed (a discount / write-down)">Discount</button>
        {paymentsEnabled && (
          <button type="button" className="bal-edit" onClick={sendPayLink} disabled={linkState === "sending"}
            title="Email this client a secure link to pay online">
            {linkState === "sending" ? "Sending…" : linkState === "sent" ? "Link sent ✓" : linkState === "error" ? "Failed — retry" : "Pay link"}
          </button>
        )}
        <Link href={editHref} className="bal-edit" title={row.sessionIds.length === 1 ? "Edit this charge" : "Open the record to edit a charge"}>Edit</Link>
        <Link href={invoiceHref} className="bal-invoice">Invoice →</Link>
      </div>

      {mode && (
        <div role="dialog" aria-label={mode === "collect" ? "Record a payment" : "Apply a discount"}
          style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", zIndex: 40, width: 260, background: "var(--surface, #fff)", border: "1px solid var(--edge, #ECE6DA)", borderRadius: 12, boxShadow: "0 10px 30px rgba(0,0,0,0.12)", padding: 14, textAlign: "left" }}>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 2 }}>
            {mode === "collect" ? "Record a payment" : "Apply a discount"}
          </div>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 10 }}>
            {row.name} owes {money(row.total)}{row.copay > 0 && row.selfPay > 0 ? ` (${money(row.copay)} co-pay · ${money(row.selfPay)} self-pay)` : ""}.
            {mode === "collect" ? " Any remainder stays owed." : " Forgiven amount is written down, not collected."}
          </div>

          <label style={{ display: "block", fontSize: 12.5, fontWeight: 600, marginBottom: 10 }}>
            {mode === "collect" ? "Amount received" : "Amount to forgive"}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
              <span style={{ color: "var(--muted)" }}>$</span>
              <input type="number" min="0" step="0.01" max={row.total} value={amount}
                onChange={(e) => setAmount(e.target.value)} autoFocus
                style={{ flex: 1, padding: "7px 9px", border: "1px solid var(--edge, #ECE6DA)", borderRadius: 8, fontSize: 14 }} />
              <button type="button" onClick={() => setAmount(row.total.toFixed(2))} style={{ fontSize: 11.5, border: "none", background: "transparent", color: "var(--brand, #B88A3E)", cursor: "pointer", textDecoration: "underline" }}>Full</button>
            </div>
          </label>

          {mode === "collect" && (
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 600, marginBottom: 10 }}>
              Received on
              <input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)}
                style={{ display: "block", width: "100%", marginTop: 4, padding: "7px 9px", border: "1px solid var(--edge, #ECE6DA)", borderRadius: 8, fontSize: 14 }} />
            </label>
          )}

          {err && <p style={{ color: "#B4433B", fontSize: 12.5, margin: "0 0 8px" }}>{err}</p>}

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button type="button" disabled={busy} onClick={submit}
              style={{ border: "none", background: mode === "collect" ? "var(--brand, #B88A3E)" : "#6B7280", color: "#fff", borderRadius: 9, padding: "8px 14px", fontWeight: 700, fontSize: 13.5, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
              {busy ? "Saving…" : mode === "collect" ? "Record payment" : "Apply discount"}
            </button>
            <button type="button" disabled={busy} onClick={() => setMode(null)}
              style={{ border: "none", background: "transparent", color: "var(--muted)", fontSize: 13, cursor: "pointer" }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
