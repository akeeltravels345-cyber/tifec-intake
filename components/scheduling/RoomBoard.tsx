"use client";

import { useMemo, useState } from "react";
import type { Appointment } from "@/lib/scheduling";
import { ROOMS, roomStatuses, unassignedInPerson, type RoomStatus } from "@/lib/rooms";

// Cayman is UTC-5 all year (no DST), so a fixed offset is exact.
const CAY = 5;
const cayMin = (iso: string) => { const d = new Date(Date.parse(iso) - CAY * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const nowCayMin = () => { const d = new Date(Date.now() - CAY * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const label12 = (min: number) => { const h = Math.floor(min / 60), m = min % 60; const ap = h < 12 ? "a" : "p"; const h12 = ((h + 11) % 12) + 1; return `${h12}${m ? ":" + String(m).padStart(2, "0") : ""}${ap}`; };
const addDays = (d: string, n: number) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const prettyDay = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }); };
const dowShort = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }); };
const monDay = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); };

export default function RoomBoard({ appts, clinicians, day, todayCayman, view = "day", weekDays }: {
  appts: Appointment[];
  clinicians: { id: string; name: string }[];
  day: string;
  todayCayman: string;
  view?: "day" | "week";
  weekDays?: string[];
}) {
  const nameOf = useMemo(() => {
    const m = new Map(clinicians.map((c) => [c.id, c.name]));
    return (id: string) => m.get(id) || "Someone";
  }, [clinicians]);
  const shortName = (id: string) => { const n = nameOf(id); const parts = n.replace(/^(Dr\.|Mrs\.|Mr\.|Ms\.|Miss)\s+/i, "").split(/\s+/); return parts[parts.length - 1] || n; };

  const isToday = day === todayCayman;
  const [atMin, setAtMin] = useState<number>(isToday ? Math.round(nowCayMin() / 30) * 30 : 12 * 60);

  // Whole-day occupancy per room (the timeline), and which visits need a room.
  const dayStartISO = `${day}T00:00:00.000-05:00`;
  const dayEndISO = `${day}T23:59:59.999-05:00`;
  const statuses: RoomStatus[] = useMemo(() => roomStatuses(appts, dayStartISO, dayEndISO), [appts, dayStartISO, dayEndISO]);
  const needRoom = useMemo(() => unassignedInPerson(appts, dayStartISO, dayEndISO), [appts, dayStartISO, dayEndISO]);

  // Week grid: each room's uses per day across the Mon–Sun week.
  const weekData = useMemo(() => {
    if (view !== "week" || !weekDays) return [] as { d: string; statuses: RoomStatus[] }[];
    return weekDays.map((d) => ({ d, statuses: roomStatuses(appts, `${d}T00:00:00.000-05:00`, `${d}T23:59:59.999-05:00`) }));
  }, [view, weekDays, appts]);
  const weekStart = weekDays?.[0] ?? day;

  // Timeline bounds: 8am–7pm, widened to fit anything booked outside that.
  const [startMin, endMin] = useMemo(() => {
    let lo = 8 * 60, hi = 19 * 60;
    for (const st of statuses) for (const u of st.uses) { lo = Math.min(lo, cayMin(u.startAt)); hi = Math.max(hi, cayMin(u.endAt)); }
    return [Math.floor(lo / 60) * 60, Math.ceil(hi / 60) * 60];
  }, [statuses]);
  const span = Math.max(60, endMin - startMin);
  const hourLines: number[] = []; for (let m = startMin; m <= endMin; m += 60) hourLines.push(m);

  // "Available at T": a room is busy if one of its uses spans T.
  const atUse = (st: RoomStatus) => st.uses.find((u) => cayMin(u.startAt) <= atMin && atMin < cayMin(u.endAt));

  return (
    <div style={{ maxWidth: 1040, margin: "0 auto", padding: "0 4px 48px" }}>
      <a href="/schedule" style={{ display: "inline-block", margin: "6px 0 12px", color: "var(--muted)", fontWeight: 600, fontSize: 14, textDecoration: "none" }}>← Back to the calendar</a>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 6 }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "var(--ink)" }}>Rooms</h1>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "inline-flex", border: "1px solid var(--line)", borderRadius: 9, overflow: "hidden" }}>
            <a href={`/schedule/rooms?day=${day}`} style={segStyle(view === "day")}>Day</a>
            <a href={`/schedule/rooms?view=week&day=${day}`} style={segStyle(view === "week")}>Week</a>
          </div>
          {view === "day" ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <a href={`/schedule/rooms?day=${addDays(day, -1)}`} aria-label="Previous day" style={navBtn}>‹</a>
              <a href={`/schedule/rooms?day=${todayCayman}`} style={{ ...navBtn, width: "auto", padding: "0 12px", fontWeight: 700, fontSize: 13 }}>Today</a>
              <a href={`/schedule/rooms?day=${addDays(day, 1)}`} aria-label="Next day" style={navBtn}>›</a>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <a href={`/schedule/rooms?view=week&day=${addDays(weekStart, -7)}`} aria-label="Previous week" style={navBtn}>‹</a>
              <a href={`/schedule/rooms?view=week&day=${todayCayman}`} style={{ ...navBtn, width: "auto", padding: "0 12px", fontWeight: 700, fontSize: 13 }}>This week</a>
              <a href={`/schedule/rooms?view=week&day=${addDays(weekStart, 7)}`} aria-label="Next week" style={navBtn}>›</a>
            </div>
          )}
        </div>
      </div>
      <p style={{ margin: "0 0 16px", color: "var(--muted)", fontSize: 14, fontWeight: 600 }}>
        {view === "week" ? `Week of ${monDay(weekStart)} – ${monDay(addDays(weekStart, 6))}` : `${prettyDay(day)}${isToday ? " · today" : ""}`}
      </p>

      {view === "day" && (<>
      {/* Available-at-a-time strip */}
      <div style={{ background: "var(--card)", border: "1px solid var(--line)", borderRadius: 14, padding: "14px 16px", marginBottom: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <span style={{ fontWeight: 700, color: "var(--ink)" }}>Who's free at</span>
          <select value={atMin} onChange={(e) => setAtMin(Number(e.target.value))} style={{ padding: "5px 8px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--panel)", color: "var(--ink)", fontWeight: 700 }}>
            {Array.from({ length: Math.round(span / 30) + 1 }, (_, i) => startMin + i * 30).map((m) => <option key={m} value={m}>{label12(m)}</option>)}
          </select>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
          {statuses.map((st) => {
            const busy = atUse(st);
            return (
              <div key={st.room.id} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px", background: "var(--panel)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <b style={{ color: "var(--ink)", fontSize: 14 }}>{st.room.name}</b>
                  <span style={{ fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 999, whiteSpace: "nowrap", color: busy ? "#8a1c1c" : "#1c6b2e", background: busy ? "rgba(200,40,40,.12)" : "rgba(40,160,70,.14)" }}>
                    {busy ? "In use" : "Free"}
                  </span>
                </div>
                <div style={{ marginTop: 5, fontSize: 12.5, color: "var(--muted)", fontWeight: 600, minHeight: 18 }}>
                  {busy
                    ? <>{busy.clientName || "Session"} · {shortName(busy.clinicianId)}{busy.borrowed ? " (borrowing)" : ""}, until {label12(cayMin(busy.endAt))}</>
                    : st.room.ownerId === null
                      ? "Open to anyone"
                      : st.room.shareable
                        ? `Free — ${shortName(st.room.ownerId)}'s, open to others`
                        : `Free — kept for ${shortName(st.room.ownerId)}`}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Day timeline, one column per room */}
      <div style={{ display: "grid", gridTemplateColumns: `44px repeat(${ROOMS.length}, 1fr)`, gap: 8 }}>
        <div />
        {statuses.map((st) => (
          <div key={st.room.id} style={{ textAlign: "center", fontWeight: 800, fontSize: 12.5, color: "var(--ink)", paddingBottom: 6, lineHeight: 1.25 }}>
            {st.room.short}
            {st.room.ownerId === null && <div style={{ fontSize: 10, fontWeight: 700, color: "var(--muted)" }}>shared</div>}
          </div>
        ))}

        <div style={{ position: "relative", height: span * 0.9 }}>
          {hourLines.map((m) => (
            <div key={m} style={{ position: "absolute", top: (m - startMin) * 0.9 - 7, right: 4, fontSize: 10.5, color: "var(--muted)", fontWeight: 700 }}>{label12(m)}</div>
          ))}
        </div>

        {statuses.map((st) => (
          <div key={st.room.id} style={{ position: "relative", height: span * 0.9, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
            {hourLines.map((m) => (
              <div key={m} style={{ position: "absolute", left: 0, right: 0, top: (m - startMin) * 0.9, borderTop: "1px solid var(--line-soft, var(--line))", opacity: 0.6 }} />
            ))}
            {isToday && nowCayMin() >= startMin && nowCayMin() <= endMin && (
              <div style={{ position: "absolute", left: 0, right: 0, top: (nowCayMin() - startMin) * 0.9, borderTop: "2px solid var(--accent, #c0392b)", zIndex: 3 }} />
            )}
            {st.uses.map((u) => {
              const top = (cayMin(u.startAt) - startMin) * 0.9;
              const h = Math.max(16, (cayMin(u.endAt) - cayMin(u.startAt)) * 0.9 - 2);
              return (
                <div key={u.apptId} title={`${u.clientName || "Session"} · ${nameOf(u.clinicianId)} · ${label12(cayMin(u.startAt))}–${label12(cayMin(u.endAt))}`}
                  style={{ position: "absolute", left: 3, right: 3, top, height: h, borderRadius: 7, padding: "3px 6px", overflow: "hidden", fontSize: 11, lineHeight: 1.2,
                    background: u.borrowed ? "rgba(180,120,20,.16)" : "var(--appt-ip-bg, rgba(40,100,200,.14))",
                    borderLeft: `3px solid ${u.borrowed ? "#b4781e" : "var(--appt-ip-bar, #2864c8)"}`,
                    color: "var(--appt-ip-fg, var(--ink))" }}>
                  <b style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{u.clientName || "Session"}</b>
                  <span style={{ opacity: .8 }}>{shortName(u.clinicianId)}{u.borrowed ? " · borrowing" : ""}</span>
                </div>
              );
            })}
            {st.uses.length === 0 && (
              <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11.5, fontWeight: 700, color: "var(--muted)", textAlign: "center", padding: 8 }}>
                {st.room.ownerId === null ? "Free all day" : st.room.shareable ? "Free — open to others" : "Free"}
              </div>
            )}
          </div>
        ))}
      </div>

      {needRoom.length > 0 && (
        <div style={{ marginTop: 18, background: "rgba(200,140,20,.1)", border: "1px solid rgba(200,140,20,.4)", borderRadius: 12, padding: "12px 14px" }}>
          <b style={{ color: "var(--ink)", fontSize: 14 }}>Needs a room ({needRoom.length})</b>
          <p style={{ margin: "4px 0 8px", fontSize: 12.5, color: "var(--muted)", fontWeight: 600 }}>In-person visits whose clinician has no office of their own — open the appointment on the calendar and pick a room.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {needRoom.sort((a, b) => a.startAt.localeCompare(b.startAt)).map((a) => (
              <div key={a.id} style={{ fontSize: 12.5, color: "var(--ink)", fontWeight: 600 }}>{label12(cayMin(a.startAt))} · {a.clientName || "Session"} · {shortName(a.clinicianId)}</div>
            ))}
          </div>
        </div>
      )}
      </>)}

      {view === "week" && (
        <div style={{ overflowX: "auto", border: "1px solid var(--line)", borderRadius: 12 }}>
          <table style={{ width: "100%", minWidth: 680, borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ ...wkCell, textAlign: "left", width: 96, background: "var(--card)" }}>Room</th>
                {weekData.map(({ d }) => (
                  <th key={d} style={{ ...wkCell, background: d === todayCayman ? "rgba(40,100,200,.1)" : "var(--card)", color: "var(--ink)" }}>
                    {dowShort(d)}
                    <div style={{ fontSize: 10.5, fontWeight: 600, color: "var(--muted)" }}>{monDay(d)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROOMS.map((room) => (
                <tr key={room.id}>
                  <td style={{ ...wkCell, textAlign: "left", fontWeight: 800, color: "var(--ink)", background: "var(--card)" }}>
                    {room.short}
                    {room.ownerId === null && <div style={{ fontSize: 9.5, fontWeight: 700, color: "var(--muted)" }}>shared</div>}
                  </td>
                  {weekData.map(({ d, statuses }) => {
                    const st = statuses.find((s) => s.room.id === room.id);
                    const uses = st?.uses ?? [];
                    return (
                      <td key={d} style={{ ...wkCell, verticalAlign: "top", background: d === todayCayman ? "rgba(40,100,200,.05)" : "var(--panel)" }}>
                        {uses.length === 0
                          ? <span style={{ color: "var(--muted)", fontWeight: 600 }}>{room.shareable ? "free" : "—"}</span>
                          : <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                              {uses.map((u) => (
                                <div key={u.apptId} title={`${u.clientName || "Session"} · ${nameOf(u.clinicianId)} · ${label12(cayMin(u.startAt))}–${label12(cayMin(u.endAt))}`}
                                  style={{ borderRadius: 5, padding: "2px 5px", lineHeight: 1.25, textAlign: "left",
                                    background: u.borrowed ? "rgba(180,120,20,.16)" : "var(--appt-ip-bg, rgba(40,100,200,.14))",
                                    borderLeft: `3px solid ${u.borrowed ? "#b4781e" : "var(--appt-ip-bar, #2864c8)"}`, color: "var(--ink)" }}>
                                  <b style={{ display: "block" }}>{label12(cayMin(u.startAt))}</b>
                                  <span style={{ opacity: .85, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block" }}>{shortName(u.clinicianId)}{u.borrowed ? " ·borrow" : ""}</span>
                                </div>
                              ))}
                            </div>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p style={{ marginTop: 20, fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
        Rooms fill from the calendar: an in-person visit uses its clinician&apos;s own office unless another room is chosen for it on the appointment. Dr. Latty&apos;s and Mrs. Hamilton&apos;s rooms open to others when their owner has no in-person session; the upstairs room is shared; Dr. O&apos;Connor&apos;s room is kept for him.
      </p>
    </div>
  );
}

const navBtn: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 34, height: 34, borderRadius: 9, border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)", fontWeight: 800, fontSize: 18, textDecoration: "none" };
const segStyle = (active: boolean): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", padding: "0 14px", height: 34, fontSize: 13, fontWeight: 700, textDecoration: "none", background: active ? "var(--accent, #2864c8)" : "var(--card)", color: active ? "#fff" : "var(--muted)" });
const wkCell: React.CSSProperties = { border: "1px solid var(--line)", padding: "6px 7px", textAlign: "center", verticalAlign: "middle" };
