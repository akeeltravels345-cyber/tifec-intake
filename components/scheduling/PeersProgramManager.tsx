"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type Student = { name: string; email: string; phone: string; clientId: string | null; enrolledAt: string };
type Session = { id: string; startAt: string; attendees: number; capacity: number };
type DirEntry = { id: string; name: string; email: string; phone: string };

const INK = "var(--ink,#15302f)";
const MUTED = "var(--muted,#6b7e80)";
const LINE = "var(--line,#d7e3e4)";
const TEAL = "var(--teal-deep,#176b3a)";
const CARD = "var(--card,#fff)";

const keyOf = (s: { name: string; email: string }) =>
  `${s.name.trim().toLowerCase().replace(/\s+/g, " ")}|${(s.email || "").trim().toLowerCase()}`;

const fmtWhen = (iso: string) => {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Cayman", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
    }).format(new Date(iso));
  } catch { return iso; }
};

export default function PeersProgramManager({
  program, initialStudents, initialUpcoming,
}: {
  program: { id: string; name: string; capacity: number };
  initialStudents: Student[];
  initialUpcoming: Session[];
}) {
  const [students, setStudents] = useState<Student[]>(initialStudents);
  const [upcoming, setUpcoming] = useState<Session[]>(initialUpcoming);
  const [dir, setDir] = useState<DirEntry[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [focus, setFocus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    fetch("/api/scheduling/clients").then((r) => (r.ok ? r.json() : { clients: [] }))
      .then((d) => setDir(Array.isArray(d.clients) ? d.clients : [])).catch(() => {});
  }, []);

  async function enroll(student: { name: string; email?: string; phone?: string; clientId?: string | null }) {
    if (busy || !student.name.trim()) return;
    setBusy(true); setMsg("");
    try {
      const res = await fetch("/api/scheduling/programs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enroll", typeId: program.id, ...student }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg(d.error || "Couldn't add that student."); return; }
      setStudents(d.students || []);
      setUpcoming(d.upcoming || []);
      setName(""); setEmail(""); setFocus(false);
      const s = d.applied?.sessions || 0;
      setMsg(s > 0 ? `Enrolled. Added to ${s} upcoming session${s === 1 ? "" : "s"}.`
        : "Enrolled. They'll be added to every session you create for this group.");
    } catch { setMsg("Something went wrong. Please try again."); }
    finally { setBusy(false); }
  }

  async function remove(s: Student) {
    if (busy) return;
    setBusy(true); setMsg("");
    try {
      const res = await fetch("/api/scheduling/programs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unenroll", typeId: program.id, key: keyOf(s) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg(d.error || "Couldn't remove that student."); return; }
      setStudents(d.students || []);
      setUpcoming(d.upcoming || []);
      const n = d.removedFrom || 0;
      setMsg(n > 0 ? `Removed from the roster and ${n} upcoming session${n === 1 ? "" : "s"}.` : "Removed from the roster.");
    } catch { setMsg("Something went wrong. Please try again."); }
    finally { setBusy(false); }
  }

  const have = new Set(students.map(keyOf));
  const q = name.trim().toLowerCase();
  const matches = focus && q.length >= 2
    ? dir.filter((c) => (c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)) && !have.has(keyOf(c))).slice(0, 6)
    : [];

  const full = students.length >= program.capacity;

  return (
    <div style={{ maxWidth: 820, margin: "0 auto", padding: "4px 16px 40px" }}>
      <Link href="/schedule/programs" style={{ color: MUTED, fontSize: 13, textDecoration: "none" }}>← All PEERS programs</Link>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: INK, margin: "8px 0 2px" }}>{program.name}</h1>
      <p style={{ color: MUTED, fontSize: 14, margin: "0 0 18px", lineHeight: 1.5 }}>
        {students.length} of {program.capacity} seats enrolled. Everyone here is automatically on every upcoming session of this group.
      </p>

      {/* Enrolled students */}
      <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, background: CARD, padding: "6px 8px 10px", marginBottom: 16 }}>
        {students.length === 0 ? (
          <p style={{ color: MUTED, fontSize: 14, padding: "14px 10px", margin: 0 }}>No students enrolled yet. Add one below.</p>
        ) : (
          students.map((s) => (
            <div key={keyOf(s)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "9px 10px", borderBottom: `1px solid var(--line,#eef2f2)` }}>
              <span>
                <span style={{ fontWeight: 600, color: INK }}>{s.name}</span>
                {s.email ? <span style={{ color: MUTED, fontSize: 13 }}>{"  "}· {s.email}</span>
                  : <span style={{ color: "#b00020", fontSize: 12.5 }}>{"  "}· no email on file</span>}
              </span>
              <button type="button" onClick={() => remove(s)} disabled={busy}
                style={{ border: `1px solid ${LINE}`, background: "transparent", color: MUTED, borderRadius: 7, padding: "3px 9px", cursor: busy ? "default" : "pointer", fontSize: 13 }}>
                Remove
              </button>
            </div>
          ))
        )}
      </div>

      {/* Add a student */}
      {full ? (
        <p style={{ color: MUTED, fontSize: 14 }}>This group is full ({program.capacity} seats). Remove a student to free a seat.</p>
      ) : (
        <div style={{ position: "relative", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ position: "relative", flex: "1 1 240px", minWidth: 200 }}>
            <input placeholder="Add a student — type a name" value={name}
              onChange={(e) => setName(e.target.value)}
              onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
              autoComplete="off"
              style={{ width: "100%", padding: "10px 12px", border: `1px solid ${LINE}`, borderRadius: 8, font: "inherit", color: INK, background: CARD }} />
            {matches.length > 0 && (
              <div style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 50, background: CARD, border: `1px solid ${LINE}`, borderRadius: 8, boxShadow: "0 6px 20px rgba(0,0,0,.14)", marginTop: 4, maxHeight: 260, overflowY: "auto" }}>
                {matches.map((c) => (
                  <button key={c.id} type="button"
                    onMouseDown={(e) => { e.preventDefault(); enroll({ name: c.name, email: c.email, phone: c.phone, clientId: c.id }); }}
                    style={{ display: "block", width: "100%", textAlign: "left", padding: "9px 12px", border: 0, borderBottom: `1px solid var(--line,#eef2f2)`, background: "transparent", color: INK, cursor: "pointer", font: "inherit" }}>
                    <span style={{ fontWeight: 600 }}>{c.name}</span>
                    {c.email ? <span style={{ color: MUTED, fontSize: 12.5 }}>{"  "}{c.email}</span>
                      : <span style={{ color: "#b00020", fontSize: 12 }}>{"  "}no email on file</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <input placeholder="Email (optional)" value={email} onChange={(e) => setEmail(e.target.value)}
            style={{ flex: "1 1 180px", minWidth: 150, padding: "10px 12px", border: `1px solid ${LINE}`, borderRadius: 8, font: "inherit", color: INK, background: CARD }} />
          <button type="button" disabled={busy || !name.trim()} onClick={() => enroll({ name, email })}
            style={{ padding: "10px 16px", borderRadius: 8, border: 0, background: busy || !name.trim() ? "#9cc3bf" : TEAL, color: "#fff", fontWeight: 700, cursor: busy || !name.trim() ? "default" : "pointer" }}>
            Enrol
          </button>
        </div>
      )}
      {msg && <p style={{ color: MUTED, fontSize: 13, marginTop: 10 }}>{msg}</p>}
      <p style={{ color: MUTED, fontSize: 12.5, marginTop: 6 }}>
        Pick a student to enrol them instantly, or type a name and email for someone not yet in your client list.
      </p>

      {/* Where it applies */}
      <h2 style={{ fontSize: 15, fontWeight: 700, color: INK, margin: "26px 0 8px" }}>Upcoming sessions ({upcoming.length})</h2>
      {upcoming.length === 0 ? (
        <p style={{ color: MUTED, fontSize: 13.5, lineHeight: 1.5 }}>
          No upcoming sessions for this group yet. Create them on the <Link href="/schedule" style={{ color: TEAL, fontWeight: 600 }}>calendar</Link> (set the type to this group and choose Repeat: Weekly). Enrolled students are added to each one automatically.
        </p>
      ) : (
        <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, background: CARD, overflow: "hidden" }}>
          {upcoming.map((u) => (
            <div key={u.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 14px", borderBottom: `1px solid var(--line,#eef2f2)` }}>
              <span style={{ color: INK, fontSize: 14 }}>{fmtWhen(u.startAt)}</span>
              <span style={{ color: MUTED, fontSize: 13 }}>{u.attendees}/{u.capacity} seats</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
