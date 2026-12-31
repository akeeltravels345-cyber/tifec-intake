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

// Split an ISO instant into the Cayman calendar date + wall-clock time, for the
// date/time inputs (which are in local clinic time).
const caymanParts = (iso: string) => {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Cayman", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(new Date(iso));
    const g = (t: string) => parts.find((x) => x.type === t)?.value || "";
    let hh = g("hour"); if (hh === "24") hh = "00";
    return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${hh}:${g("minute")}` };
  } catch { return { date: "", time: "" }; }
};

const inp: React.CSSProperties = { padding: "9px 11px", border: `1px solid ${LINE}`, borderRadius: 8, font: "inherit", color: INK, background: CARD };
const btnGhost: React.CSSProperties = { border: `1px solid ${LINE}`, background: "transparent", color: MUTED, borderRadius: 7, padding: "5px 10px", cursor: "pointer", fontSize: 13 };
const btnTeal: React.CSSProperties = { border: 0, background: TEAL, color: "#fff", borderRadius: 7, padding: "6px 13px", cursor: "pointer", fontSize: 13, fontWeight: 700 };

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
  const [query, setQuery] = useState("");            // search/filter the roster
  const [editId, setEditId] = useState("");          // session being rescheduled
  const [editDate, setEditDate] = useState("");
  const [editTime, setEditTime] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(""); // session pending cancel
  const [adding, setAdding] = useState(false);
  const [addDate, setAddDate] = useState("");
  const [addTime, setAddTime] = useState("");

  useEffect(() => {
    fetch("/api/scheduling/clients").then((r) => (r.ok ? r.json() : { clients: [] }))
      .then((d) => setDir(Array.isArray(d.clients) ? d.clients : [])).catch(() => {});
  }, []);

  async function post(payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const res = await fetch("/api/scheduling/programs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ typeId: program.id, ...payload }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setMsg((d as { error?: string }).error || "Something went wrong."); return null; }
    return d as Record<string, unknown>;
  }

  async function enroll(student: { name: string; email?: string; phone?: string; clientId?: string | null }) {
    if (busy || !student.name.trim()) return;
    setBusy(true); setMsg("");
    const d = await post({ action: "enroll", ...student });
    if (d) {
      setStudents((d.students as Student[]) || []);
      setUpcoming((d.upcoming as Session[]) || []);
      setName(""); setEmail(""); setFocus(false);
      const s = (d.applied as { sessions?: number } | undefined)?.sessions || 0;
      setMsg(s > 0 ? `Enrolled. Added to ${s} upcoming session${s === 1 ? "" : "s"}.`
        : "Enrolled. They'll be added to every session you create for this group.");
    }
    setBusy(false);
  }

  async function remove(s: Student) {
    if (busy) return;
    setBusy(true); setMsg("");
    const d = await post({ action: "unenroll", key: keyOf(s) });
    if (d) {
      setStudents((d.students as Student[]) || []);
      setUpcoming((d.upcoming as Session[]) || []);
      const n = (d.removedFrom as number) || 0;
      setMsg(n > 0 ? `Removed from the roster and ${n} upcoming session${n === 1 ? "" : "s"}.` : "Removed from the roster.");
    }
    setBusy(false);
  }

  function startEdit(u: Session) {
    const p = caymanParts(u.startAt);
    setEditId(u.id); setEditDate(p.date); setEditTime(p.time); setConfirmCancel(""); setMsg("");
  }

  async function saveReschedule(u: Session) {
    if (busy) return;
    setBusy(true); setMsg("");
    const d = await post({ action: "reschedule", sessionId: u.id, date: editDate, time: editTime });
    if (d) { setUpcoming((d.upcoming as Session[]) || []); setEditId(""); setMsg("Session moved. Attendees are not emailed automatically."); }
    setBusy(false);
  }

  async function cancelSession(u: Session) {
    if (busy) return;
    setBusy(true); setMsg("");
    const d = await post({ action: "cancelSession", sessionId: u.id });
    if (d) { setUpcoming((d.upcoming as Session[]) || []); setConfirmCancel(""); setMsg("Session cancelled. Attendees are not emailed automatically."); }
    setBusy(false);
  }

  async function addSession() {
    if (busy) return;
    setBusy(true); setMsg("");
    const d = await post({ action: "addSession", date: addDate, time: addTime });
    if (d) { setUpcoming((d.upcoming as Session[]) || []); setAdding(false); setAddDate(""); setAddTime(""); setMsg("Session added. Enrolled students were added to it."); }
    setBusy(false);
  }

  const have = new Set(students.map(keyOf));
  const q = name.trim().toLowerCase();
  const matches = focus && q.length >= 2
    ? dir.filter((c) => (c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)) && !have.has(keyOf(c))).slice(0, 6)
    : [];

  const fq = query.trim().toLowerCase();
  const shownStudents = fq
    ? students.filter((s) => s.name.toLowerCase().includes(fq) || s.email.toLowerCase().includes(fq))
    : students;

  const full = students.length >= program.capacity;

  return (
    <div style={{ maxWidth: 820, margin: "0 auto", padding: "4px 16px 40px" }}>
      <Link href="/schedule/programs" style={{ color: MUTED, fontSize: 13, textDecoration: "none" }}>← All PEERS programs</Link>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: INK, margin: "8px 0 2px" }}>{program.name}</h1>
      <p style={{ color: MUTED, fontSize: 14, margin: "0 0 16px", lineHeight: 1.5 }}>
        {students.length} of {program.capacity} seats enrolled. Everyone here is automatically on every upcoming session of this group.
      </p>

      {/* Search the roster */}
      {students.length > 3 && (
        <input placeholder="Search enrolled students…" value={query} onChange={(e) => setQuery(e.target.value)}
          style={{ ...inp, width: "100%", marginBottom: 10 }} />
      )}

      {/* Enrolled students */}
      <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, background: CARD, padding: "6px 8px 10px", marginBottom: 16 }}>
        {students.length === 0 ? (
          <p style={{ color: MUTED, fontSize: 14, padding: "14px 10px", margin: 0 }}>No students enrolled yet. Add one below.</p>
        ) : shownStudents.length === 0 ? (
          <p style={{ color: MUTED, fontSize: 14, padding: "14px 10px", margin: 0 }}>No enrolled student matches &ldquo;{query}&rdquo;.</p>
        ) : (
          shownStudents.map((s) => (
            <div key={keyOf(s)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "9px 10px", borderBottom: `1px solid var(--line,#eef2f2)` }}>
              <span>
                <span style={{ fontWeight: 600, color: INK }}>{s.name}</span>
                {s.email ? <span style={{ color: MUTED, fontSize: 13 }}>{"  "}· {s.email}</span>
                  : <span style={{ color: "#b00020", fontSize: 12.5 }}>{"  "}· no email on file</span>}
              </span>
              <button type="button" onClick={() => remove(s)} disabled={busy} style={btnGhost}>Remove</button>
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
              autoComplete="off" style={{ ...inp, width: "100%" }} />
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
          <input placeholder="Email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} style={{ ...inp, flex: "1 1 180px", minWidth: 150 }} />
          <button type="button" disabled={busy || !name.trim()} onClick={() => enroll({ name, email })}
            style={{ ...btnTeal, padding: "10px 16px", background: busy || !name.trim() ? "#9cc3bf" : TEAL, cursor: busy || !name.trim() ? "default" : "pointer" }}>
            Enrol
          </button>
        </div>
      )}
      {msg && <p style={{ color: MUTED, fontSize: 13, marginTop: 10 }}>{msg}</p>}
      <p style={{ color: MUTED, fontSize: 12.5, marginTop: 6 }}>
        Pick a student to enrol them instantly, or type a name and email for someone not yet in your client list.
      </p>

      {/* Sessions */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, margin: "26px 0 8px" }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, color: INK, margin: 0 }}>Upcoming sessions ({upcoming.length})</h2>
        <button type="button" onClick={() => { setAdding((v) => !v); setMsg(""); }} style={btnGhost}>{adding ? "Close" : "+ Add a session"}</button>
      </div>

      {adding && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", border: `1px solid ${LINE}`, borderRadius: 12, background: CARD, padding: "12px 14px", marginBottom: 10 }}>
          <input type="date" value={addDate} onChange={(e) => setAddDate(e.target.value)} style={inp} />
          <input type="time" value={addTime} onChange={(e) => setAddTime(e.target.value)} style={inp} />
          <button type="button" disabled={busy || !addDate || !addTime} onClick={addSession}
            style={{ ...btnTeal, background: busy || !addDate || !addTime ? "#9cc3bf" : TEAL }}>Add session</button>
          <span style={{ color: MUTED, fontSize: 12.5 }}>Enrolled students are added to it automatically.</span>
        </div>
      )}

      {upcoming.length === 0 ? (
        <p style={{ color: MUTED, fontSize: 13.5, lineHeight: 1.5 }}>
          No upcoming sessions for this group yet. Add one above, or create a recurring series on the <Link href="/schedule" style={{ color: TEAL, fontWeight: 600 }}>calendar</Link> (Repeat: Weekly). Enrolled students are added to each one automatically.
        </p>
      ) : (
        <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, background: CARD, overflow: "hidden" }}>
          {upcoming.map((u) => (
            <div key={u.id} style={{ padding: "10px 14px", borderBottom: `1px solid var(--line,#eef2f2)` }}>
              {editId === u.id ? (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <input type="date" value={editDate} onChange={(e) => setEditDate(e.target.value)} style={inp} />
                  <input type="time" value={editTime} onChange={(e) => setEditTime(e.target.value)} style={inp} />
                  <button type="button" disabled={busy || !editDate || !editTime} onClick={() => saveReschedule(u)} style={btnTeal}>Save</button>
                  <button type="button" onClick={() => setEditId("")} style={btnGhost}>Cancel</button>
                </div>
              ) : confirmCancel === u.id ? (
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ color: INK, fontSize: 14 }}>Cancel {fmtWhen(u.startAt)}?</span>
                  <button type="button" disabled={busy} onClick={() => cancelSession(u)} style={{ ...btnGhost, color: "#b00020", borderColor: "#e3b7b7" }}>Yes, cancel it</button>
                  <button type="button" onClick={() => setConfirmCancel("")} style={btnGhost}>Keep it</button>
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <span style={{ color: INK, fontSize: 14 }}>{fmtWhen(u.startAt)}</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <span style={{ color: MUTED, fontSize: 13 }}>{u.attendees}/{u.capacity} seats</span>
                    <button type="button" onClick={() => startEdit(u)} style={btnGhost}>Change date</button>
                    <button type="button" onClick={() => { setConfirmCancel(u.id); setEditId(""); }} style={btnGhost}>Cancel</button>
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {upcoming.length > 0 && (
        <p style={{ color: MUTED, fontSize: 12, marginTop: 8 }}>Moving or cancelling a session here does not email attendees.</p>
      )}
    </div>
  );
}
