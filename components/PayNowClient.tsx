"use client";

import { useState } from "react";

const H = "Georgia, 'Times New Roman', serif";

export default function PayNowClient({
  token, firstName, amount, currency, available,
}: {
  token: string;
  firstName: string;
  amount: number;
  currency: "KYD" | "USD";
  available: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const money = `${currency} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  async function pay() {
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/pay/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) { setErr(data.error || "We couldn't start the payment. Please try again."); setBusy(false); return; }
      // Hand off to PaySentry's hosted card page (card details never touch us).
      window.location.href = data.url as string;
    } catch {
      setErr("Network error. Please try again.");
      setBusy(false);
    }
  }

  if (amount <= 0) {
    return (
      <>
        <h1 style={{ fontFamily: H, fontWeight: 500, fontSize: 24, margin: "12px 0 8px", color: "#2A2A2A" }}>You're all paid up</h1>
        <p style={{ fontSize: 14.5, lineHeight: 1.6, color: "#5a5a5a", margin: 0 }}>There's nothing outstanding on your account. Thank you{firstName ? `, ${firstName}` : ""}.</p>
      </>
    );
  }

  return (
    <>
      <h1 style={{ fontFamily: H, fontWeight: 500, fontSize: 25, margin: "12px 0 6px", color: "#2A2A2A" }}>Settle your balance</h1>
      <p style={{ fontSize: 14.5, lineHeight: 1.6, color: "#5a5a5a", margin: "0 0 20px" }}>
        {firstName ? `Hi ${firstName}, you` : "You"} have an outstanding balance with The Institute for Essential Care.
      </p>

      <div style={{ background: "#F6F2EA", border: "1px solid #ECE6DA", borderRadius: 13, padding: "18px 20px", margin: "0 0 20px", textAlign: "center" }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: ".05em", textTransform: "uppercase", color: "#8A7A5E" }}>Amount due</div>
        <div style={{ fontFamily: H, fontSize: 34, fontWeight: 600, color: "#2A2A2A", marginTop: 4 }}>{money}</div>
      </div>

      {err && <p style={{ color: "#B4433B", fontSize: 13, margin: "0 0 12px" }}>{err}</p>}

      {available ? (
        <button type="button" onClick={pay} disabled={busy}
          style={{ width: "100%", border: "none", background: "#2F7E86", color: "#fff", borderRadius: 11, padding: "14px 20px", fontWeight: 700, fontSize: 15, cursor: busy ? "default" : "pointer", opacity: busy ? 0.65 : 1 }}>
          {busy ? "Starting secure payment…" : `Pay ${money} securely`}
        </button>
      ) : (
        <p style={{ fontSize: 13.5, lineHeight: 1.6, color: "#5a5a5a", margin: 0, padding: "12px 14px", background: "#FBF7EF", border: "1px solid #ECE6DA", borderRadius: 10 }}>
          Online payment isn't available right now. Please contact the practice to settle your balance.
        </p>
      )}

      <p style={{ fontSize: 12, lineHeight: 1.6, color: "#9a9a9a", margin: "16px 0 0", textAlign: "center" }}>
        Payments are processed securely by PaySentry. Your card details are never stored on our systems.
      </p>
    </>
  );
}
