"use client";

import { useEffect, useMemo, useState } from "react";
import FormIcon from "@/components/FormIcon";

type FormOpt = { key: string; label: string };
type DirEntry = { id: string; name: string; email: string; phone: string };

// Which section of the Forms page a form key belongs to, mirroring the grouping
// used for the cards below so the picker reads the same way.
function categoryOf(k: string): string {
  if (k.startsWith("dsm5-level1")) return "Screening (Level 1)";
  if (k.startsWith("l2p-")) return "Level 2 · parent of child";
  if (k.startsWith("l2c-")) return "Level 2 · child";
  if (k.startsWith("l2-")) return "Level 2 · adult";
  if (k.startsWith("sev-")) return "Severity measures";
  return "Intake & consent";
}
const CAT_ORDER = [
  "Intake & consent",
  "Screening (Level 1)",
  "Level 2 · adult",
  "Level 2 · parent of child",
  "Level 2 · child",
  "Severity measures",
];

// Lets a clinician pick several of their forms and email them to a client in one
// message, straight from the Forms page. The per-form "Copy link" buttons still
// work for one-off shares; this is for sending a set at once. Sends only when the
// clinician presses the button - nothing happens on load.
export default function FormsEmailPanel({ forms }: { forms: FormOpt[] }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [clientId, setClientId] = useState<string | null>(null);
  const [dir, setDir] = useState<DirEntry[]>([]);
  const [nameFocus, setNameFocus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Load the clinician's client directory once, so the name field can offer
  // existing clients as you type (and fill their email + link the record).
  useEffect(() => {
    fetch("/api/scheduling/clients").then((r) => (r.ok ? r.json() : { clients: [] }))
      .then((d) => setDir(Array.isArray(d.clients) ? d.clients : [])).catch(() => {});
  }, []);

  const selected = forms.filter((f) => picked[f.key]).map((f) => f.key);
  const count = selected.length;

  const nq = name.trim().toLowerCase();
  const nameMatches = nameFocus && nq.length >= 2 && !clientId
    ? dir.filter((c) => c.name.toLowerCase().includes(nq) || c.email.toLowerCase().includes(nq)).slice(0, 6)
    : [];

  // Forms grouped into the page's own categories, filtered by the search box.
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const shown = needle ? forms.filter((f) => f.label.toLowerCase().includes(needle)) : forms;
    const by = new Map<string, FormOpt[]>();
    for (const f of shown) {
      const c = categoryOf(f.key);
      if (!by.has(c)) by.set(c, []);
      by.get(c)!.push(f);
    }
    return CAT_ORDER.filter((c) => by.has(c)).map((c) => ({ title: c, items: by.get(c)! }));
  }, [forms, q]);

  const shownCount = groups.reduce((n, g) => n + g.items.length, 0);

  function toggle(key: string) {
    setPicked((p) => ({ ...p, [key]: !p[key] }));
    setMsg(null);
  }
  function setMany(keys: string[], on: boolean) {
    setPicked((p) => { const next = { ...p }; for (const k of keys) next[k] = on; return next; });
    setMsg(null);
  }
  function clearAll() { setPicked({}); setMsg(null); }

  async function send() {
    if (!count || !email.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/forms/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forms: selected, clientName: name.trim(), email: email.trim(), clientId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send.");
      setMsg({ ok: true, text: `Sent ${data.count} form${data.count === 1 ? "" : "s"} to ${email.trim()}.` });
      setPicked({});
      setName("");
      setEmail("");
      setClientId(null);
      setQ("");
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not send." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginBottom: 16 }}>
      {/* Same card language as the form cards below: just one that expands. */}
      <div className="form-card">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          style={{
            display: "flex", alignItems: "center", gap: 13, width: "100%", textAlign: "left",
            background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", color: "inherit",
          }}
        >
          <div className="form-card-icon" style={{ background: "#d9edec" }}><FormIcon symbol="mail" /></div>
          <div className="form-card-body" style={{ flex: 1 }}>
            <div className="form-card-name">Email a set of forms to a client</div>
            <div className="form-card-desc">Tick the forms, add who they are for, and send them in one email.</div>
          </div>
          {count > 0 && (
            <span style={{ flex: "0 0 auto", background: "var(--brand,#2E3192)", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 999, padding: "2px 9px" }}>{count}</span>
          )}
          <span aria-hidden style={{ flex: "0 0 auto", fontSize: 16, color: "var(--muted,#6b7e80)" }}>{open ? "▴" : "▾"}</span>
        </button>

      {open && (
        <div style={{ marginTop: 16, maxWidth: 560 }}>
          {/* 1. Who the forms are for. */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start", marginBottom: 16 }}>
            <div style={{ flex: "1 1 220px", position: "relative" }}>
              <label style={{ display: "block", fontSize: 12, color: "#55636a", marginBottom: 4, whiteSpace: "nowrap" }}>Client name</label>
              <input
                value={name}
                onChange={(e) => { setName(e.target.value); setClientId(null); setMsg(null); }}
                onFocus={() => setNameFocus(true)}
                onBlur={() => setTimeout(() => setNameFocus(false), 150)}
                placeholder="Start typing a client's name…" autoComplete="off" style={inputStyle}
              />
              {nameMatches.length > 0 && (
                <div style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 60, background: "#fff", border: "1px solid #d7e3e4", borderRadius: 8, boxShadow: "0 6px 20px rgba(0,0,0,.14)", marginTop: 4, maxHeight: 240, overflowY: "auto" }}>
                  {nameMatches.map((c) => (
                    <button key={c.id} type="button"
                      onMouseDown={(e) => { e.preventDefault(); setName(c.name); setEmail(c.email); setClientId(c.id); setNameFocus(false); setMsg(null); }}
                      style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 12px", border: "none", borderBottom: "1px solid #eef2f2", background: "transparent", cursor: "pointer", font: "inherit" }}>
                      <span style={{ fontWeight: 600 }}>{c.name}</span>
                      {c.email
                        ? <span style={{ color: "#6b7e80", fontSize: 12.5 }}>{"  "}{c.email}</span>
                        : <span style={{ color: "#b00020", fontSize: 12 }}>{"  "}no email on file</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div style={{ flex: "1 1 220px" }}>
              <label style={{ display: "block", fontSize: 12, color: "#55636a", marginBottom: 4, whiteSpace: "nowrap" }}>
                Client email{clientId ? <span style={{ color: "#2a8488", fontWeight: 700 }}> · linked</span> : null}
              </label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" style={inputStyle} />
            </div>
          </div>

          {/* 2. Pick the forms: search + grouped, scrollable checklist. */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search forms…"
              style={{ ...inputStyle, flex: "0 1 300px" }}
            />
            <span style={{ fontSize: 12.5, color: "#7a858a" }}>
              {count > 0 ? <>{count} selected · <button type="button" onClick={clearAll} style={linkBtn}>Clear</button></> : `${shownCount} form${shownCount === 1 ? "" : "s"}`}
            </span>
          </div>

          <div style={{ maxHeight: 300, overflowY: "auto", border: "1px solid #e8eeed", borderRadius: 10, padding: "4px 12px 10px" }}>
            {shownCount === 0 ? (
              <p style={{ fontSize: 14, color: "#7a858a", padding: "14px 2px", margin: 0 }}>No form matches &ldquo;{q}&rdquo;.</p>
            ) : (
              groups.map((g) => {
                const keys = g.items.map((f) => f.key);
                const allOn = keys.every((k) => picked[k]);
                return (
                  <div key={g.title} style={{ paddingTop: 10 }}>
                    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, borderBottom: "1px solid #eef2f2", paddingBottom: 4, marginBottom: 6 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", color: "#8a9699" }}>
                        {g.title} <span style={{ color: "#b3bcbe" }}>· {g.items.length}</span>
                      </span>
                      <button type="button" onClick={() => setMany(keys, !allOn)} style={linkBtn}>
                        {allOn ? "Clear" : "Select all"}
                      </button>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "2px 20px" }}>
                      {g.items.map((f) => (
                        <label key={f.key} style={{ display: "flex", alignItems: "flex-start", gap: 9, fontSize: 14, lineHeight: 1.35, cursor: "pointer", padding: "5px 0" }}>
                          <input type="checkbox" checked={!!picked[f.key]} onChange={() => toggle(f.key)} style={{ marginTop: 3, flex: "none" }} />
                          <span>{f.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* 3. Send. */}
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
            <button className="primary" disabled={!count || !email.trim() || busy} onClick={send} style={{ padding: "10px 22px", opacity: !count || !email.trim() || busy ? 0.55 : 1 }}>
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
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%", padding: "9px 12px", border: "1px solid #cdd7da", borderRadius: 9, fontSize: 14, boxSizing: "border-box",
};
const linkBtn: React.CSSProperties = {
  background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", fontSize: 12.5, color: "#2a8488", fontWeight: 600,
};
