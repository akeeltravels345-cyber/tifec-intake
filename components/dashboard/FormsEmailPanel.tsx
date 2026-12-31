"use client";

import { useState } from "react";

type FormOpt = { key: string; label: string };

// Lets a clinician pick several of their forms and email them to a client in one
// message, straight from the Forms page. The per-form "Copy link" buttons still
// work for one-off shares; this is for sending a set at once. Sends only when the
// clinician presses the button - nothing happens on load.
export default function FormsEmailPanel({ forms }: { forms: FormOpt[] }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const selected = forms.filter((f) => picked[f.key]).map((f) => f.key);
  const count = selected.length;

  function toggle(key: string) {
    setPicked((p) => ({ ...p, [key]: !p[key] }));
    setMsg(null);
  }

  async function send() {
    if (!count || !email.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/forms/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forms: selected, clientName: name.trim(), email: email.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send.");
      setMsg({ ok: true, text: `Sent ${data.count} form${data.count === 1 ? "" : "s"} to ${email.trim()}.` });
      setPicked({});
      setName("");
      setEmail("");
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not send." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={{ maxWidth: 900, marginTop: 0, marginBottom: 28 }}>
      <div className="form-card" style={{ padding: 18 }}>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", textAlign: "left" }}
        >
          <span>
            <span className="form-card-name" style={{ display: "block" }}>Email forms to a client</span>
            <span className="form-card-desc">Tick the forms you want, enter who they are for, and send them all in one email.</span>
          </span>
          <span aria-hidden style={{ fontSize: 18, color: "#2a8488" }}>{open ? "▴" : "▾"}</span>
        </button>

        {open && (
          <div style={{ marginTop: 16 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: "6px 16px", marginBottom: 16 }}>
              {forms.map((f) => (
                <label key={f.key} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 14, cursor: "pointer", padding: "3px 0" }}>
                  <input type="checkbox" checked={!!picked[f.key]} onChange={() => toggle(f.key)} />
                  <span>{f.label}</span>
                </label>
              ))}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
              <div style={{ flex: "1 1 180px" }}>
                <label style={{ display: "block", fontSize: 12, color: "#55636a", marginBottom: 4 }}>Client name <span style={{ color: "#9aa4a9" }}>(optional)</span></label>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="First name" style={inputStyle} />
              </div>
              <div style={{ flex: "1 1 220px" }}>
                <label style={{ display: "block", fontSize: 12, color: "#55636a", marginBottom: 4 }}>Client email</label>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" style={inputStyle} />
              </div>
              <button className="primary" disabled={!count || !email.trim() || busy} onClick={send} style={{ padding: "10px 20px", opacity: !count || !email.trim() || busy ? 0.55 : 1 }}>
                {busy ? "Sending…" : count ? `Email ${count} form${count === 1 ? "" : "s"}` : "Email forms"}
              </button>
            </div>

            {msg && (
              <p style={{ marginTop: 12, marginBottom: 0, fontSize: 14, color: msg.ok ? "#2a8488" : "#b4231f" }}>
                {msg.ok ? "✓ " : "⚠ "}{msg.text}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%", padding: "9px 12px", border: "1px solid #cdd7da", borderRadius: 9, fontSize: 14, boxSizing: "border-box",
};
