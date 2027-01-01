"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - react-dom ships no bundled type declarations in this project; createPortal exists at runtime.
import { createPortal } from "react-dom";
import type { Appointment, AppointmentType, AppointmentMode, AppointmentStatus, DayHours, DateOverride } from "@/lib/scheduling";
import { getClinician } from "@/lib/clinicians";
import { ROOMS, ROOM_ANSWER_KEY, ownerRoomOf, getRoom, roomIdForAppointment } from "@/lib/rooms";
import { isPeersService } from "@/lib/peers";
import AppointmentEmailHistory from "./AppointmentEmailHistory";

interface Clin { id: string; name: string; peers?: boolean; }
interface Insurer { id: string; name: string; }
interface Avail { clinicianId: string; weekly: DayHours[]; overrides: DateOverride[]; }

const CAY = 5; // Cayman is UTC-5 year-round (no DST)
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_START = 8, DAY_END = 20; // 8am-8pm
// Vertical scale of the day/week grid. Phones get a taller hour so a short
// (15-30 min) appointment still has room to show the client name + time.
const HOUR_DESKTOP = 118, HOUR_PHONE = 150;
const MODE_LABEL: Record<AppointmentMode, string> = { in_person: "In person", virtual: "Virtual", either: "Either" };
// How a mode reads on the calendar block (Acuity-style) and its colour.
const CAL_MODE_LABEL: Record<AppointmentMode, string> = { in_person: "In Person", virtual: "Online", either: "In Person / Online" };
// Tints reference CSS variables (defined in globals.css) so in-person (blue),
// online (green) and either (teal) stay on-brand but adapt to the dark theme.
const MODE_TINT: Record<AppointmentMode, { bg: string; bar: string; fg: string }> = {
  in_person: { bg: "var(--appt-ip-bg)", bar: "var(--appt-ip-bar)", fg: "var(--appt-ip-fg)" }, // blue
  virtual: { bg: "var(--appt-on-bg)", bar: "var(--appt-on-bar)", fg: "var(--appt-on-fg)" },   // green
  either: { bg: "var(--appt-ei-bg)", bar: "var(--appt-ei-bar)", fg: "var(--appt-ei-fg)" },    // teal
};
// Free consultations stand out in red so they're easy to spot on the calendar.
const FREE_TINT = { bg: "var(--appt-free-bg)", bar: "var(--appt-free-bar)", fg: "var(--appt-free-fg)" };
const isFreeConsult = (name: string | undefined | null) => /free\b.*consult/i.test(name || "");
// Most TIFEC type names embed the mode ("… - In Person" / "… - Online"); the
// calendar shows mode on its own line, so strip that suffix from the type label.
const cleanTypeName = (name: string | undefined | null) => (name || "").replace(/\s*-\s*(in\s*person|online|virtual)\b/i, "").replace(/\s{2,}/g, " ").trim();
const STATUS: { key: AppointmentStatus; label: string }[] = [
  { key: "booked", label: "Booked" }, { key: "confirmed", label: "Confirmed" },
  { key: "seen", label: "Seen" }, { key: "no_show", label: "No-show" }, { key: "cancelled", label: "Cancelled" },
];

// Small toolbar icons, matching the admin scheduling menu.
const TOOL_ICONS: Record<string, React.ReactNode> = {
  clock: <><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></>,
  video: <><polygon points="23 7 16 12 23 17 23 7" /><rect x="1" y="5" width="15" height="14" rx="2" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>,
  clipboard: <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M9 14l2 2 4-4" /></>,
  chart: <><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></>,
  plus: <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>,
  wand: <><path d="M12 3l1.7 3.9L18 8.5l-3.9 1.6L12 14l-1.6-3.9L6 8.5l3.9-1.6z" /><path d="M18.5 14.5l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z" /></>,
  dots: <><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" /></>,
  share: <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><line x1="8.6" y1="10.5" x2="15.4" y2="6.5" /><line x1="8.6" y1="13.5" x2="15.4" y2="17.5" /></>,
  check: <><polyline points="20 6 9 17 4 12" /></>,
  list: <><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" /><circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" /></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  sliders: <><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></>,
  trend: <><polyline points="23 6 13.5 15.5 8.5 10.5 1 18" /><polyline points="17 6 23 6 23 12" /></>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
};
function ToolIcon({ name }: { name: string }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{TOOL_ICONS[name]}</svg>;
}

// Status glyphs shown top-right of an appointment card. Inline SVG + inline
// styles so the feature is fully self-contained (no shared CSS dependency).
const BADGE_ICONS: Record<string, React.ReactNode> = {
  intake: <><path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6A2 2 0 0 0 22 18L13.7 3.9a2 2 0 0 0-3.4 0z" /></>, // warning triangle
  logged: <polyline points="20 6 9 17 4 12" />,                                                              // logged / seen (plain tick)
  billed: <><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>,            // billed / submitted (paper plane)
  collected: <><line x1="12" y1="1.5" x2="12" y2="22.5" /><path d="M17 5.5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></>, // collected (dollar)
  bounce: <><path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h8" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" /><path d="m17 17 4 4" /><path d="m21 17-4 4" /></>, // email bounced (mail with an x)
};
function ApptBadges({ a }: { a: Appointment }) {
  // Custom hover tooltip (instant), portalled to <body> so the small card's
  // overflow can't clip it and the native ~1s title delay is avoided.
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const items: { key: string; title: string; color: string }[] = [];
  // Attention slot: a bounced email supersedes intake-missing — it's the more urgent
  // red signal and often the very reason the intake/confirmation never arrived.
  if (a.emailBounced) items.push({ key: "bounce", title: "Email bounced — the address may be wrong, please update it", color: "#dc2626" });
  else if (a.intakeMissing) items.push({ key: "intake", title: "Intake missing — forms not completed", color: "#b45309" });
  // Billing is progressive (logged -> billed -> collected): show ONLY the furthest
  // stage reached so the card stays uncluttered. Collected supersedes billed, which
  // supersedes logged — a later stage already implies the earlier ones are done.
  if (a.collected) items.push({ key: "collected", title: "Collected — payment received", color: "#15803d" });
  else if (a.billed) items.push({ key: "billed", title: "Billed — claim submitted to the payer", color: "#2563eb" });
  else if (a.billingSessionId) items.push({ key: "logged", title: "Logged — session recorded for billing", color: "#475569" });
  if (!items.length) return null;
  const show = (e: ReactMouseEvent<HTMLSpanElement>, text: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ text, x: r.left + r.width / 2, y: r.top });
  };
  return (
    <div style={{ position: "absolute", top: 3, right: 4, display: "flex", gap: 2, zIndex: 2 }}>
      {items.map((b) => (
        <span key={b.key} aria-label={b.title}
          onMouseEnter={(e) => show(e, b.title)} onMouseLeave={() => setTip(null)}
          style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 19, height: 19, borderRadius: 999, background: "rgba(255,255,255,0.92)", boxShadow: "0 1px 2px rgba(0,0,0,0.18)" }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={b.color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{BADGE_ICONS[b.key]}</svg>
        </span>
      ))}
      {tip && typeof document !== "undefined" && createPortal(
        <div style={{ position: "fixed", left: tip.x, top: tip.y - 8, transform: "translate(-50%, -100%)", background: "#1f2937", color: "#fff", fontSize: 11, lineHeight: 1.3, padding: "4px 8px", borderRadius: 6, whiteSpace: "nowrap", pointerEvents: "none", zIndex: 9999, boxShadow: "0 2px 8px rgba(0,0,0,0.25)" }}>
          {tip.text}
        </div>, document.body)}
    </div>
  );
}

// ---- date helpers (Cayman = fixed UTC-5) ----
const pad = (n: number) => String(n).padStart(2, "0");
const partsOf = (dateStr: string) => dateStr.split("-").map((x) => parseInt(x, 10));
const addDays = (dateStr: string, n: number) => { const [y, m, d] = partsOf(dateStr); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const addMonths = (dateStr: string, n: number) => { const [y, m, d] = partsOf(dateStr); const dt = new Date(Date.UTC(y, m - 1 + n, 1)); const dim = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate(); return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(Math.min(d, dim))}`; };
const longDate = (dateStr: string, opts: Intl.DateTimeFormatOptions) => { const [y, m, d] = partsOf(dateStr); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts }); };
const weekdayMon = (dateStr: string) => { const [y, m, d] = partsOf(dateStr); return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; }; // 0=Mon
const mondayOf = (dateStr: string) => addDays(dateStr, -weekdayMon(dateStr));
const cayFromUtc = (iso: string) => new Date(Date.parse(iso) - CAY * 3600e3); // read UTC parts = Cayman wall
const cayDay = (iso: string) => cayFromUtc(iso).toISOString().slice(0, 10);
const cayMinutes = (iso: string) => { const d = cayFromUtc(iso); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const utcFromCay = (dateStr: string, minutes: number) => { const [y, m, d] = partsOf(dateStr); return new Date(Date.UTC(y, m - 1, d, CAY + Math.floor(minutes / 60), minutes % 60)).toISOString(); };
const hhmm = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const label12 = (minutes: number) => { let h = Math.floor(minutes / 60); const m = minutes % 60; const ap = h < 12 ? "am" : "pm"; h = h % 12 || 12; return `${h}${m ? ":" + pad(m) : ""}${ap}`; };
const prettyDate = (dateStr: string) => { const [y, m, d] = partsOf(dateStr); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }); };

type Draft = Partial<Appointment> & { _date?: string; _startMin?: number; _durMin?: number; _repeatEvery?: number; _repeatCount?: number; _repeatEnds?: "count" | "date" | "year"; _repeatUntil?: string; _allDay?: boolean; _blockThrough?: string };

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

export default function CalendarView({ clinicians, types, insurers, availabilities, todayCayman, initial, canEditAll = true, lockedClinicianId = null, myClinicianId = null, defaultWho = null, origin = null, hoursHref = null, connectionsHref = null, connectionsLabel = "Settings", connectionsIcon = "gear", statsHref = null, intakeHref = null, linksHref = null, setupHref = null, servicesHref = null, waitlistHref = null, insightsHref = null, bookingRulesHref = null, roomsHref = null, intakeForms = [] }: {
  clinicians: Clin[]; types: AppointmentType[]; insurers: Insurer[]; availabilities: Avail[]; todayCayman: string; initial: Appointment[]; canEditAll?: boolean; lockedClinicianId?: string | null; myClinicianId?: string | null; defaultWho?: string | null; origin?: string | null; hoursHref?: string | null; connectionsHref?: string | null; connectionsLabel?: string; connectionsIcon?: string; statsHref?: string | null; intakeHref?: string | null; linksHref?: string | null; setupHref?: string | null; servicesHref?: string | null; waitlistHref?: string | null; insightsHref?: string | null; bookingRulesHref?: string | null; roomsHref?: string | null; intakeForms?: { key: string; label: string }[];
}) {
  // Who can edit what: everyone (admin/owner/Donnet) or only your own bookings.
  // Everyone can see the whole team's calendar; a non-manager can only edit
  // their OWN appointments (their own id), never a colleague's.
  const ownId = lockedClinicianId || myClinicianId;
  const canEdit = (a: Appointment) => canEditAll || (!!ownId && a.clinicianId === ownId);
  const canCreate = canEditAll || !!ownId;
  // PEERS services can only be run by a PEERS provider (today just Sofia). The
  // clinician picker is narrowed to them when a PEERS service is chosen, and the
  // server enforces the same rule.
  const peersProviderIds = new Set(clinicians.filter((c) => c.peers).map((c) => c.id));
  const firstPeersProvider = clinicians.find((c) => c.peers)?.id || "";
  const availMap = new Map(availabilities.map((a) => [a.clinicianId, a]));
  // Working intervals (minutes) for a clinician on a date; null = we don't know.
  function workingBlocks(clinId: string, dayStr: string): { s: number; e: number }[] | null {
    const av = availMap.get(clinId);
    if (!av) return null;
    const ov = av.overrides.find((o) => o.date === dayStr);
    if (ov) return ov.closed ? [] : ov.blocks.map((b) => ({ s: toMin(b.start), e: toMin(b.end) }));
    const [y, m, d] = dayStr.split("-").map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat, matches stored weekly.day
    const dh = av.weekly.find((x) => x.day === wd);
    return dh ? dh.blocks.map((b) => ({ s: toMin(b.start), e: toMin(b.end) })) : [];
  }
  function closedRegions(clinId: string, dayStr: string): { s: number; e: number }[] {
    const blocks = workingBlocks(clinId, dayStr);
    if (blocks === null) return [];
    const lo = DAY_START * 60, hi = DAY_END * 60;
    const sorted = blocks.filter((b) => b.e > lo && b.s < hi).map((b) => ({ s: Math.max(lo, b.s), e: Math.min(hi, b.e) })).sort((a, b) => a.s - b.s);
    const regions: { s: number; e: number }[] = []; let cur = lo;
    for (const b of sorted) { if (b.s > cur) regions.push({ s: cur, e: b.s }); cur = Math.max(cur, b.e); }
    if (cur < hi) regions.push({ s: cur, e: hi });
    return regions;
  }
  const [view, setView] = useState<"day" | "week" | "month">("week");
  const [anchor, setAnchor] = useState(todayCayman); // the focused date
  const monday = mondayOf(anchor);
  const [appts, setAppts] = useState<Appointment[]>(initial);
  const [extBusy, setExtBusy] = useState<{ clinicianId: string; start: string; end: string; title?: string; source?: string }[]>([]);
  const [busyInfo, setBusyInfo] = useState<{ name: string; source: string; when: string; clinicianId: string } | null>(null);
  // Locked viewers see only themselves; everyone else opens on their own
  // schedule when provided (defaultWho), but can switch to "All" or a colleague.
  const [who, setWho] = useState<string>(lockedClinicianId || defaultWho || "all");
  const [viewAppt, setViewAppt] = useState<Appointment | null>(null); // read-only detail
  const [groupView, setGroupView] = useState<Appointment[] | null>(null); // collapsed-group roster
  const [intakeFormKey, setIntakeFormKey] = useState<string>(intakeForms[0]?.key || "individual");
  const [linkEdit, setLinkEdit] = useState(false); // editor: show the video link editable vs read-only
  const [notifyClient, setNotifyClient] = useState(true); // editor: email the client their confirmation
  const [actBusy, setActBusy] = useState(false);
  const [actMsg, setActMsg] = useState("");
  const [moreOpen, setMoreOpen] = useState(false); // mobile "More" tools menu
  const [phone, setPhone] = useState(false); // taller grid rows on phones
  const HOUR = phone ? HOUR_PHONE : HOUR_DESKTOP;
  // Live "current time" line on the grid. Re-tick each minute so the red line
  // tracks the clock while the page is open.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNowMs(Date.now()), 60000); return () => clearInterval(id); }, []);
  const [shared, setShared] = useState(false); // "Copied" flash on the Share button

  // The booking page to share. If a single clinician is in focus (locked, or
  // the filter is set to one person), share their personal page; otherwise the
  // whole-practice page. Always resolvable so every view has a link to share.
  const shareTarget = lockedClinicianId || (who !== "all" ? who : null);
  const bookingUrl = origin ? `${origin}/book${shareTarget ? `?clinician=${shareTarget}` : ""}` : null;
  function legacyCopy(text: string): boolean {
    try {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch { return false; }
  }
  async function shareBooking() {
    if (!bookingUrl) return;
    const name = shareTarget ? clinName(shareTarget) : null;
    const title = name ? `Book with ${name}` : "Book an appointment";
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title, url: bookingUrl });
        return;
      }
    } catch { /* user dismissed the share sheet, or it's unavailable — fall back to copy */ }
    let copied = false;
    try { await navigator.clipboard.writeText(bookingUrl); copied = true; } catch { copied = legacyCopy(bookingUrl); }
    // Flash "Copied" on success; the full URL is always in the button's tooltip.
    if (copied) { setShared(true); setTimeout(() => setShared(false), 1800); }
  }
  // Phase 0 surfacing: does this appointment's client already exist elsewhere?
  const [links, setLinks] = useState<{ billingClient: { id: string; name: string } | null; intake: { count: number; status?: "not_required" | "pending" | "received"; missing?: string[] } } | null>(null);
  async function loadLinks(a: Appointment) {
    setLinks(null);
    if (a.kind === "block" || !a.clientName) return;
    try { const res = await fetch(`/api/scheduling/appointments/links?id=${encodeURIComponent(a.id)}`); const d = await res.json(); if (res.ok) setLinks(d); } catch { /* best-effort */ }
  }
  function openView(a: Appointment) { setViewAppt(a); loadLinks(a); }
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState(""); // transient confirmation banner (e.g. series created)
  const [attName, setAttName] = useState("");
  const [attEmail, setAttEmail] = useState("");
  // Existing-client typeahead for the appointment form: pick a known client to
  // auto-fill their email and link the exact record (so confirmations/reminders
  // reach them). Loaded once, lazily, the first time a non-block form opens.
  const [clientDir, setClientDir] = useState<{ id: string; name: string; email: string; phone: string }[]>([]);
  const clientDirLoaded = useRef(false);
  const [nameFocus, setNameFocus] = useState(false);
  // Group roster: typeahead focus + feedback for "copy last week's roster".
  const [rosterFocus, setRosterFocus] = useState(false);
  const [copyMsg, setCopyMsg] = useState("");

  // Add one attendee to the open group draft, de-duped on name+email and capped
  // at the session's seats. Used by both the roster typeahead and manual Add.
  function addAttendee(a: { name: string; email?: string; phone?: string }) {
    setDraft((d) => {
      if (!d) return d;
      const cap = d.capacity || 1;
      const list = d.attendees || [];
      if (list.length >= cap) return d;
      const key = (x: { name: string; email: string }) => `${x.name.trim().toLowerCase().replace(/\s+/g, " ")}|${(x.email || "").trim().toLowerCase()}`;
      const incoming = { name: (a.name || "").trim(), email: (a.email || "").trim(), phone: (a.phone || "").trim() };
      if (!incoming.name) return d;
      if (list.some((x) => key(x) === key(incoming))) return d;
      return { ...d, attendees: [...list, incoming] };
    });
  }

  // "Copy last week's roster": pull the most recent earlier session of the SAME
  // group (same type + clinician, a group with seats) and merge its attendees in,
  // de-duped and capped. Saves re-typing a stable weekly group every week.
  async function copyLastRoster() {
    if (!draft || !draft.typeId || !draft.clinicianId || !draft._date) return;
    const thisStart = utcFromCay(draft._date, draft._startMin ?? 0);
    const fromIso = new Date(Date.parse(thisStart) - 70 * 86400e3).toISOString();
    setCopyMsg("Looking…");
    try {
      const q = new URLSearchParams({ from: fromIso, to: thisStart, clinicianId: draft.clinicianId });
      const res = await fetch(`/api/scheduling/appointments?${q}`);
      const data = await res.json().catch(() => ({}));
      const prior = ((data.appointments || []) as Appointment[])
        .filter((a) => a.typeId === draft.typeId && (a.capacity || 1) > 1 && a.status !== "cancelled" && Date.parse(a.startAt) < Date.parse(thisStart) && (a.attendees || []).length > 0)
        .sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt))[0];
      if (!prior) { setCopyMsg("No earlier session with a roster found."); return; }
      const cap = draft.capacity || 1;
      const key = (x: { name: string; email: string }) => `${x.name.trim().toLowerCase().replace(/\s+/g, " ")}|${(x.email || "").trim().toLowerCase()}`;
      const existing = draft.attendees || [];
      const have = new Set(existing.map(key));
      const merged = [...existing];
      let added = 0;
      for (const a of prior.attendees) {
        if (merged.length >= cap) break;
        if (have.has(key(a))) continue;
        merged.push({ name: a.name, email: a.email, phone: a.phone || "" });
        have.add(key(a));
        added++;
      }
      setDraft((d) => (d ? { ...d, attendees: merged } : d));
      setCopyMsg(added ? `Added ${added} student${added === 1 ? "" : "s"}. Remember to Save.` : "Everyone was already on the list.");
    } catch {
      setCopyMsg("Couldn't load the previous session.");
    }
  }

  const days = view === "day" ? [anchor] : Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  // Month grid: six Mon-start weeks covering the month of `anchor`.
  const monthGrid = (() => {
    const [y, m] = partsOf(anchor);
    const gridStart = mondayOf(`${y}-${String(m).padStart(2, "0")}-01`);
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  })();
  const anchorMonth = partsOf(anchor)[1];

  // ---- drag-to-block: press on empty time and drag to select a range ----
  const dragRef = useRef<{ day: string; anchor: number } | null>(null);
  const [sel, setSel] = useState<{ day: string; from: number; to: number } | null>(null);
  const minAtY = (el: HTMLElement, clientY: number) => {
    const rect = el.getBoundingClientRect();
    const raw = DAY_START * 60 + ((clientY - rect.top) / HOUR) * 60;
    return Math.max(DAY_START * 60, Math.min(DAY_END * 60, Math.round(raw / 15) * 15));
  };
  function slotDown(e: React.MouseEvent<HTMLDivElement>, day: string) {
    if (!canCreate || e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".cal-appt")) return; // clicks on an appointment are handled there
    const m = minAtY(e.currentTarget, e.clientY);
    dragRef.current = { day, anchor: m };
    setSel({ day, from: m, to: m });
  }
  function slotMove(e: React.MouseEvent<HTMLDivElement>, day: string) {
    const d = dragRef.current;
    if (!d || d.day !== day) return;
    setSel({ day, from: d.anchor, to: minAtY(e.currentTarget, e.clientY) });
  }
  function slotUp(e: React.MouseEvent<HTMLDivElement>, day: string) {
    const d = dragRef.current;
    if (!d || d.day !== day) return;
    const to = minAtY(e.currentTarget, e.clientY);
    dragRef.current = null;
    setSel(null);
    const from = Math.min(d.anchor, to), end = Math.max(d.anchor, to);
    if (end - from >= 15) openBlock(day, from, end);          // a real drag → block that range
    else openNew(day, from);                                   // a plain click → new appointment
  }
  // If the mouse is released outside a column, cancel the in-progress selection.
  useEffect(() => {
    const cancel = () => { if (dragRef.current) { dragRef.current = null; setSel(null); } };
    window.addEventListener("mouseup", cancel);
    return () => window.removeEventListener("mouseup", cancel);
  }, []);

  async function load() {
    const from = view === "day" ? utcFromCay(anchor, 0) : view === "month" ? utcFromCay(monthGrid[0], 0) : utcFromCay(monday, 0);
    const to = view === "day" ? utcFromCay(addDays(anchor, 1), 0) : view === "month" ? utcFromCay(addDays(monthGrid[41], 1), 0) : utcFromCay(addDays(monday, 7), 0);
    const q = new URLSearchParams({ from, to });
    if (who !== "all") q.set("clinicianId", who);
    const res = await fetch(`/api/scheduling/appointments?${q}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok) { setAppts(data.appointments || []); setExtBusy(data.externalBusy || []); }
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [view, anchor, who]);

  // Load the client directory once, the first time an appointment form opens, for
  // the name typeahead. Scoped server-side to what this user may see.
  useEffect(() => {
    if (!draft || draft.kind === "block" || clientDirLoaded.current) return;
    clientDirLoaded.current = true;
    fetch("/api/scheduling/clients")
      .then((r) => (r.ok ? r.json() : { clients: [] }))
      .then((d) => setClientDir(Array.isArray(d.clients) ? d.clients : []))
      .catch(() => {});
  }, [draft]);
  // Clear the roster copy feedback when a different session (or none) is opened.
  useEffect(() => { setCopyMsg(""); setRosterFocus(false); }, [draft?.id]);
  // Phones open on Day view — a 7-column week grid is unusable at phone width.
  // Only nudges the initial default; a manual pick of Week/Month afterwards stays.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 640px)");
    const apply = () => setPhone(mq.matches);
    apply();
    if (mq.matches) setView((v) => (v === "week" ? "day" : v));
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const typeById = (id: string | null) => types.find((t) => t.id === id) || null;
  const clinName = (id: string) => clinicians.find((c) => c.id === id)?.name || id;
  // Who created this booking, in plain words. Client self-bookings read as the
  // client; an Acuity import says so; otherwise it's the staff member (clinician
  // or admin/owner) who entered it, resolved to their name even if they aren't
  // on the bookable roster.
  const bookedByLabel = (a: Appointment) => {
    if (a.source === "client") return "the client (booked online)";
    if (a.createdBy === "acuity-import") return "Acuity import";
    if (!a.createdBy) return "staff";
    return getClinician(a.createdBy)?.name || clinName(a.createdBy);
  };
  // Date + time a booking was made, in Cayman time (consistent with the rest of
  // the calendar). Falls back to just the date if there's no timestamp.
  const bookedWhen = (iso: string) => {
    if (!iso) return "";
    try { return `${prettyDate(cayDay(iso))} at ${label12(cayMinutes(iso))}`; } catch { return ""; }
  };
  // Compact label for the calendar filter toggles: drop the title prefix
  // (Dr./Mrs./…) and keep the first name, which reads cleanly on a chip.
  const shortName = (full: string) => full.replace(/^(Dr|Dr\.|Mrs|Mrs\.|Mr|Mr\.|Ms|Ms\.)\s+/i, "").split(/\s+/)[0] || full;

  // ---- new / edit ----
  function openNew(date?: string, startMin?: number) {
    setLinkEdit(false); setNotifyClient(true);
    const t = types[0];
    setErr("");
    setDraft({
      kind: "appointment", clientName: "", clientEmail: "", clinicianId: canEditAll ? (lockedClinicianId || (who !== "all" ? who : (clinicians[0]?.id || ""))) : (ownId || ""),
      typeId: t?.id || null, mode: t?.mode || "in_person", locationOrLink: "", status: "booked",
      insurancePath: "self_pay", insurerId: null, policyNo: "", notes: "",
      capacity: t?.capacity || 1, attendees: [],
      _date: date || days[0], _startMin: startMin ?? 9 * 60, _durMin: t?.durationMin || 50,
      _repeatEvery: 0, _repeatCount: 4,
    });
  }
  function openEdit(a: Appointment) {
    setErr(""); setLinkEdit(false); setNotifyClient(true);
    setDraft({ ...a, _date: cayDay(a.startAt), _startMin: cayMinutes(a.startAt), _durMin: Math.round((Date.parse(a.endAt) - Date.parse(a.startAt)) / 60000) });
    loadLinks(a);
  }
  // Pre-filled "block time" from a drag: time auto-set to the range dragged.
  function openBlock(date: string, startMin: number, endMin: number) {
    setErr("");
    setDraft({
      kind: "block", clientName: "", clientEmail: "", clinicianId: canEditAll ? (lockedClinicianId || (who !== "all" ? who : (clinicians[0]?.id || ""))) : (ownId || ""),
      typeId: null, mode: "in_person", locationOrLink: "", status: "booked",
      insurancePath: "self_pay", insurerId: null, policyNo: "", notes: "", title: "",
      capacity: 1, attendees: [],
      _date: date, _startMin: startMin, _durMin: Math.max(15, endMin - startMin),
      _repeatEvery: 0, _repeatCount: 4,
    });
  }
  function pickType(id: string) {
    const t = typeById(id);
    // Picking a PEERS service forces the clinician to a PEERS provider (unless
    // the current one already is). Managers can still pick between providers if
    // there is more than one; a non-manager keeps their own id and is caught at
    // save if they aren't a provider.
    const lockPeers = t && isPeersService(t.name) && canEditAll && firstPeersProvider;
    setDraft((d) => {
      if (!d) return d;
      const clinicianId = lockPeers && !peersProviderIds.has(d.clinicianId || "") ? firstPeersProvider : d.clinicianId;
      return { ...d, typeId: id, clinicianId, mode: t?.mode || d.mode, _durMin: t?.durationMin || d._durMin, capacity: t?.capacity || 1 };
    });
  }

  const isGroup = (d: Draft | null) => !!d && d.kind !== "block" && (d.capacity || 1) > 1;
  async function save() {
    if (!draft) return;
    // A group session is labelled by its type; individuals need a client name.
    if (isGroup(draft) && !String(draft.clientName || "").trim()) draft.clientName = typeById(draft.typeId || "")?.name || "Group session";
    if (draft.kind !== "block" && !isGroup(draft) && !String(draft.clientName || "").trim()) { setErr("Who is it for?"); return; }
    if (!draft.clinicianId) { setErr("Pick a clinician."); return; }
    // PEERS services only run with a PEERS provider (also enforced server-side).
    if (draft.kind !== "block" && isPeersService(typeById(draft.typeId || "")?.name || "") && !peersProviderIds.has(draft.clinicianId)) {
      setErr(firstPeersProvider ? "PEERS runs with a PEERS provider only. Pick the PEERS provider as the clinician." : "No PEERS provider is set up (a clinician who handles the PEERS intake).");
      return;
    }
    // A whole-day block over a date range (e.g. vacation): the server makes one
    // full-day block per day, so start/duration don't apply — just the dates.
    const isRangeBlock = !draft.id && draft.kind === "block" && !!draft._allDay;
    if (isRangeBlock && draft._blockThrough && draft._blockThrough < (draft._date || "")) { setErr("The end date is before the start date."); return; }
    const startAt = isRangeBlock ? utcFromCay(draft._date!, DAY_START * 60) : utcFromCay(draft._date!, draft._startMin!);
    const endAt = isRangeBlock ? utcFromCay(draft._date!, DAY_END * 60) : utcFromCay(draft._date!, draft._startMin! + (draft._durMin || 50));
    setBusy(true);
    const payload: Record<string, unknown> = { ...draft, startAt, endAt };
    if (isRangeBlock) {
      payload.allDay = true;
      payload.blockFrom = draft._date;
      payload.blockThrough = draft._blockThrough || draft._date;
    } else if (!draft.id && draft._repeatEvery) {
      payload.repeatEveryDays = draft._repeatEvery;
      if (draft._repeatEnds === "date" && draft._repeatUntil) payload.repeatUntil = draft._repeatUntil;
      // "Ongoing" materialises about a year's worth (the server caps at 52).
      else if (draft._repeatEnds === "year") payload.repeatCount = Math.min(52, Math.floor(365 / draft._repeatEvery));
      else payload.repeatCount = draft._repeatCount || 1;
    }
    delete payload._date; delete payload._startMin; delete payload._durMin; delete payload._repeatEvery; delete payload._repeatCount; delete payload._repeatEnds; delete payload._repeatUntil; delete payload._allDay; delete payload._blockThrough;
    const action = draft.id ? "update" : "create";
    const res = await fetch("/api/scheduling/appointments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...payload, notifyClient }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error || "Could not save."); return; }
    // Recurring: tell staff how many landed and whether any weeks were already taken.
    if (data.count > 1) {
      const skipped = Number(data.skipped) || 0;
      setNotice(`Created ${data.count} appointment${data.count === 1 ? "" : "s"} in the series${skipped ? `. ${skipped} week${skipped === 1 ? " was" : "s were"} skipped because that slot was already booked.` : "."}`);
    }
    setDraft(null); load();
  }
  async function setStatus(a: Appointment, status: AppointmentStatus) {
    const res = await fetch("/api/scheduling/appointments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "status", id: a.id, status }) });
    const data = await res.json().catch(() => ({}));
    load();
    setDraft((d) => (d && d.id === a.id ? { ...d, status, billingSessionId: data.appointment?.billingSessionId ?? d.billingSessionId } : d));
  }
  async function remove(a: Appointment) {
    if (!confirm(`Delete this ${a.kind === "block" ? "block" : "appointment"}? This can't be undone.`)) return;
    await fetch("/api/scheduling/appointments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "delete", id: a.id }) });
    setDraft(null); setViewAppt(null); load();
  }
  async function sendIntake(a: Appointment, formKey: string) {
    setActBusy(true); setActMsg("");
    try {
      const res = await fetch("/api/scheduling/intake-send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: a.id, form: formKey }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setActMsg(data.error || "Could not send the intake form.");
      else { setActMsg("✓ Intake form sent to the client."); load(); }
    } catch { setActMsg("Could not send the intake form."); }
    finally { setActBusy(false); }
  }
  async function resendConfirmation(a: Appointment) {
    setActBusy(true); setActMsg("");
    try {
      const res = await fetch("/api/scheduling/appointments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "resendConfirmation", id: a.id }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setActMsg(data.error || "Could not resend the confirmation.");
      else { setActMsg(`✓ Confirmation resent to ${data.sentTo || "the client"}.`); load(); }
    } catch { setActMsg("Could not resend the confirmation."); }
    finally { setActBusy(false); }
  }
  async function regenerateLink(a: Appointment) {
    if (!confirm("Create a fresh video link on your currently connected account and email it to the client? The old link will stop being the one you host.")) return;
    setActBusy(true); setActMsg("");
    try {
      const res = await fetch("/api/scheduling/appointments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "regenerateLink", id: a.id }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setActMsg(data.error || "Could not regenerate the link.");
      else { setActMsg(data.sentTo ? `✓ New link created and emailed to ${data.sentTo}.` : "✓ New link created (no client email on file to send to)."); load(); }
    } catch { setActMsg("Could not regenerate the link."); }
    finally { setActBusy(false); }
  }
  async function cancelAndRebook(a: Appointment) {
    if (!confirm("Cancel this appointment and email the client to ask them to rebook?")) return;
    setActBusy(true); setActMsg("");
    try {
      const res = await fetch("/api/scheduling/appointments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancelRebook", id: a.id }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setActMsg(data.error || "Could not cancel."); setActBusy(false); return; }
      setViewAppt(null); setActMsg(""); load();
    } catch { setActMsg("Could not cancel."); setActBusy(false); }
  }
  async function removeSeries(a: Appointment) {
    if (!a.seriesId) return;
    if (!confirm("Remove this and all later appointments in the series?")) return;
    await fetch("/api/scheduling/appointments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "series:removeFrom", seriesId: a.seriesId, fromStartAt: a.startAt }) });
    setDraft(null); load();
  }
  // Drag to reschedule: keep the length, move to the dropped day + start time.
  async function reschedule(id: string, day: string, startMin: number, notify: boolean) {
    const a = appts.find((x) => x.id === id);
    if (!a) return;
    const dur = Math.round((Date.parse(a.endAt) - Date.parse(a.startAt)) / 60000);
    const clamped = Math.max(DAY_START * 60, Math.min(startMin, DAY_END * 60 - dur));
    const startAt = utcFromCay(day, clamped), endAt = utcFromCay(day, clamped + dur);
    setAppts((list) => list.map((x) => (x.id === id ? { ...x, startAt, endAt } : x))); // optimistic
    await fetch("/api/scheduling/appointments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "update", id, startAt, endAt, notifyClient: notify }) });
    load();
  }
  // Dropping doesn't reschedule immediately: confirm the move (and whether to
  // email the client) first, so an accidental drag is easy to undo.
  const [moveConfirm, setMoveConfirm] = useState<{ id: string; day: string; minute: number } | null>(null);
  const [moveNotify, setMoveNotify] = useState(true);
  function onDrop(e: React.DragEvent, day: string) {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain");
    if (!id) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const min = DAY_START * 60 + Math.round(((e.clientY - rect.top) / HOUR) * 60 / 15) * 15;
    const a = appts.find((x) => x.id === id);
    if (!a) return;
    const dur = Math.round((Date.parse(a.endAt) - Date.parse(a.startAt)) / 60000);
    const clamped = Math.max(DAY_START * 60, Math.min(min, DAY_END * 60 - dur));
    if (utcFromCay(day, clamped) === a.startAt) return; // no change
    setMoveNotify(a.kind !== "block" && !!a.clientEmail);
    setMoveConfirm({ id, day, minute: clamped });
  }

  // ---- lane layout per day (side-by-side for overlaps) ----
  function layout(dayAppts: Appointment[]) {
    // Collapse group bookings — several clients booked into the SAME clinician +
    // type + exact time slot (e.g. a PEERS class) — into one cell carrying its
    // members, so the group shows as a single block instead of N narrow lanes.
    // Each member stays its own appointment (so each is billed individually).
    const bySlot = new Map<string, Appointment[]>();
    for (const a of dayAppts) {
      const key = `${a.clinicianId}|${a.typeId || ""}|${a.startAt}|${a.endAt}`;
      (bySlot.get(key) || bySlot.set(key, []).get(key)!).push(a);
    }
    const items = [...bySlot.values()].map((members) => {
      const a = members[0];
      return { a, members, s: cayMinutes(a.startAt), e: cayMinutes(a.startAt) + Math.round((Date.parse(a.endAt) - Date.parse(a.startAt)) / 60000) };
    }).sort((x, y) => x.s - y.s);
    const lanes: number[] = []; // lane -> end minute
    const placed = items.map((it) => {
      let lane = lanes.findIndex((end) => end <= it.s);
      if (lane === -1) { lane = lanes.length; lanes.push(it.e); } else lanes[lane] = it.e;
      return { ...it, lane };
    });
    const laneCount = Math.max(1, lanes.length);
    return placed.map((p) => ({ ...p, laneCount }));
  }

  const step = (dir: -1 | 1) => setAnchor(view === "day" ? addDays(anchor, dir) : view === "month" ? addMonths(anchor, dir) : addDays(anchor, dir * 7));
  const rangeLabel = view === "day"
    ? longDate(anchor, { weekday: "long", day: "numeric", month: "long" })
    : view === "month"
      ? longDate(anchor, { month: "long", year: "numeric" })
      : `${prettyDate(monday)} to ${prettyDate(addDays(monday, 6))}`;

  return (
    <div className="cal">
      <div className="cal-bar">
        {/* Row 1 — when you're looking, how you're viewing, and create. */}
        <div className="cal-bar-row">
          <div className="cal-nav">
            <button onClick={() => step(-1)} aria-label="Previous">‹</button>
            <button className="today" onClick={() => setAnchor(todayCayman)}>Today</button>
            <button onClick={() => step(1)} aria-label="Next">›</button>
          </div>
          <div className="cal-week">{rangeLabel}</div>
          <span className="cal-sp" />
          <div className="cal-viewseg">
            {(["day", "week", "month"] as const).map((v) => (
              <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>
            ))}
          </div>
          {bookingUrl && (
            <button type="button" className="cal-share" onClick={shareBooking} title={`Share booking link: ${bookingUrl}`}>
              <ToolIcon name={shared ? "check" : "share"} /><span>{shared ? "Copied" : "Share"}</span>
            </button>
          )}
          {canCreate && <button className="cal-new" onClick={() => openNew()}><ToolIcon name="plus" /><span>New</span></button>}
        </div>

        {/* Row 2 — whose calendar, and the tools. */}
        <div className="cal-bar-row cal-bar-tools">
          {lockedClinicianId ? (
            <span className="cal-mine">{clinName(lockedClinicianId)}</span>
          ) : (
            <div className="cal-whoseg" role="tablist" aria-label="Filter calendar by clinician">
              <button
                type="button"
                role="tab"
                aria-selected={who === "all"}
                className={who === "all" ? "on" : ""}
                onClick={() => setWho("all")}
              >
                All
              </button>
              {clinicians.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={who === c.id}
                  className={who === c.id ? "on" : ""}
                  onClick={() => setWho(c.id)}
                  title={c.name}
                >
                  {shortName(c.name)}
                </button>
              ))}
            </div>
          )}
          <span className="cal-sp" />
          <div className="cal-toolswrap">
            {/* On phones the tools collapse behind this "More" button. */}
            <button type="button" className="cal-moretoggle" aria-expanded={moreOpen} aria-haspopup="true" onClick={() => setMoreOpen((o) => !o)}>
              <ToolIcon name="dots" /><span>More</span>
            </button>
            {moreOpen && <div className="cal-moreoverlay" onClick={() => setMoreOpen(false)} />}
            <div className={`cal-tools ${moreOpen ? "open" : ""}`} onClick={() => setMoreOpen(false)}>
              {setupHref && <a className="cal-hours cal-setup" href={setupHref}><ToolIcon name="wand" /><span>Set up</span></a>}
              {hoursHref && <a className="cal-hours" href={hoursHref}><ToolIcon name="clock" /><span>My hours</span></a>}
              {servicesHref && <a className="cal-hours" href={servicesHref}><ToolIcon name="list" /><span>Services</span></a>}
              {bookingRulesHref && <a className="cal-hours" href={bookingRulesHref}><ToolIcon name="sliders" /><span>Booking rules</span></a>}
              {connectionsHref && <a className="cal-hours" href={connectionsHref}><ToolIcon name={connectionsIcon} /><span>{connectionsLabel}</span></a>}
              {linksHref && <a className="cal-hours" href={linksHref}><ToolIcon name="link" /><span>My link</span></a>}
              {intakeHref && <a className="cal-hours" href={intakeHref}><ToolIcon name="clipboard" /><span>Intake</span></a>}
              {waitlistHref && <a className="cal-hours" href={waitlistHref}><ToolIcon name="users" /><span>Waitlist</span></a>}
              {insightsHref && <a className="cal-hours" href={insightsHref}><ToolIcon name="trend" /><span>Insights</span></a>}
              {statsHref && <a className="cal-hours" href={statsHref}><ToolIcon name="chart" /><span>Stats</span></a>}
              {roomsHref && <a className="cal-hours" href={roomsHref}><ToolIcon name="grid" /><span>Rooms</span></a>}
            </div>
          </div>
        </div>
      </div>

      {notice && (
        <div className="cal-notice" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice("")}>✕</button>
        </div>
      )}

      {view === "month" ? (
        <div className="cal-month">
          <div className="cal-mdow">{DOW.map((d) => <div key={d}>{d}</div>)}</div>
          <div className="cal-mgrid">
            {monthGrid.map((day) => {
              const dayAppts = appts.filter((a) => a.kind !== "block" && cayDay(a.startAt) === day)
                .sort((x, y) => cayMinutes(x.startAt) - cayMinutes(y.startAt));
              const other = partsOf(day)[1] !== anchorMonth;
              const isToday = day === todayCayman;
              const shown = dayAppts.slice(0, 3);
              return (
                <div key={day} className={`cal-mcell${other ? " other" : ""}${isToday ? " today" : ""}`}
                  onClick={() => { setAnchor(day); setView("day"); }}>
                  <div className="cal-mnum">{partsOf(day)[2]}</div>
                  {shown.map((a) => {
                    const tint = isFreeConsult(typeById(a.typeId)?.name) ? FREE_TINT : (MODE_TINT[a.mode] || MODE_TINT.either);
                    return (
                      <div key={a.id} className="cal-mchip" style={{ background: tint.bg, color: tint.fg }}
                        onClick={(ev) => { ev.stopPropagation(); openView(a); }}>
                        {label12(cayMinutes(a.startAt))} {a.clientName || typeById(a.typeId)?.name || "Appt"}
                      </div>
                    );
                  })}
                  {dayAppts.length > shown.length && <div className="cal-mmore">+{dayAppts.length - shown.length} more</div>}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
      <div className="cal-gridwrap">
        <div className="cal-grid" style={{ height: (DAY_END - DAY_START) * HOUR + 30, gridTemplateColumns: `52px repeat(${days.length}, minmax(112px, 1fr))`, minWidth: days.length === 1 ? 0 : undefined }}>
          <div className="cal-gutter">
            <div className="cal-colhead" />
            {Array.from({ length: DAY_END - DAY_START }, (_, i) => (
              <div key={i} className="cal-hour" style={{ top: 30 + i * HOUR }}>{label12((DAY_START + i) * 60)}</div>
            ))}
          </div>
          {days.map((day) => {
            const isToday = day === todayCayman;
            const dayAppts = appts.filter((a) => cayDay(a.startAt) === day);
            const placed = layout(dayAppts);
            const [y, m, d] = partsOf(day);
            return (
              <div key={day} className={`cal-col ${isToday ? "today" : ""}`}>
                <div className="cal-colhead"><b>{DOW[weekdayMon(day)]}</b> {new Date(Date.UTC(y, m - 1, d)).getUTCDate()}</div>
                <div className="cal-slots"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => onDrop(e, day)}
                  onMouseDown={(e) => slotDown(e, day)}
                  onMouseMove={(e) => slotMove(e, day)}
                  onMouseUp={(e) => slotUp(e, day)}>
                  {Array.from({ length: DAY_END - DAY_START }, (_, i) => <div key={i} className="cal-line" style={{ top: i * HOUR }} />)}
                  {(() => {
                    // A red "now" line, only on today's column and only while the
                    // clock sits inside the visible window.
                    const iso = new Date(nowMs).toISOString();
                    if (cayDay(iso) !== day) return null;
                    const nm = cayMinutes(iso);
                    if (nm < DAY_START * 60 || nm > DAY_END * 60) return null;
                    return <div className="cal-now" style={{ top: ((nm - DAY_START * 60) / 60) * HOUR }} title={`Now · ${label12(nm)}`} aria-hidden />;
                  })()}
                  {who !== "all" && closedRegions(who, day).map((r, i) => (
                    <div key={`c${i}`} className="cal-closed" style={{ top: ((r.s - DAY_START * 60) / 60) * HOUR, height: ((r.e - r.s) / 60) * HOUR }} />
                  ))}
                  {sel && sel.day === day && Math.abs(sel.to - sel.from) >= 15 && (() => {
                    const a = Math.min(sel.from, sel.to), b = Math.max(sel.from, sel.to);
                    return <div className="cal-select" style={{ top: ((a - DAY_START * 60) / 60) * HOUR, height: ((b - a) / 60) * HOUR }}>{label12(a)}-{label12(b)}</div>;
                  })()}
                  {placed.map(({ a, members, s, e, lane, laneCount }) => {
                    const t = typeById(a.typeId);
                    const isBlock = a.kind === "block";
                    // A whole-day block (e.g. vacation) spans 00:00–23:59; clamp it
                    // to the visible 8am–8pm window so it renders as a clean
                    // full-column bar instead of overflowing the grid.
                    const vs = isBlock ? Math.max(s, DAY_START * 60) : s;
                    const ve = isBlock ? Math.min(e, DAY_END * 60) : e;
                    const top = ((vs - DAY_START * 60) / 60) * HOUR;
                    const height = Math.max(18, ((ve - vs) / 60) * HOUR - 2);
                    const width = 100 / laneCount, left = lane * width;
                    const isGroup = members.length > 1; // several clients in one slot
                    const tint = isFreeConsult(t?.name) ? FREE_TINT : (MODE_TINT[a.mode] || MODE_TINT.either);
                    // Acuity-style label: "Client: Service - Format", then the time range.
                    const service = a.capacity > 1 ? `${t?.name || "Group"} (${(a.attendees || []).length}/${a.capacity})` : (t?.name || "");
                    const title = [service, CAL_MODE_LABEL[a.mode]].filter(Boolean).join(" - ");
                    // A block covering the whole visible day reads as "All day"
                    // rather than a literal 12am–11:59pm range.
                    const allDayBlock = isBlock && s <= DAY_START * 60 && e >= DAY_END * 60;
                    const timeRange = allDayBlock ? "All day" : `${label12(s)}-${label12(e)}`;
                    const style = { top, height, left: `${left}%`, width: `calc(${width}% - 3px)`,
                      ...(isBlock ? {} : { background: tint.bg, borderLeftColor: tint.bar, color: tint.fg }) };
                    return (
                      <div key={isGroup ? `grp-${a.startAt}-${a.typeId}` : a.id} className={`cal-appt st-${a.status}${isBlock ? " cal-appt-block" : ""}${isGroup ? " cal-appt-grp" : ""}`} style={style}
                        draggable={!isGroup && canEdit(a)} onDragStart={(ev) => { if (isGroup || !canEdit(a)) return; ev.dataTransfer.setData("text/plain", a.id); ev.dataTransfer.effectAllowed = "move"; }}
                        onClick={(ev) => { ev.stopPropagation(); if (isGroup) setGroupView(members); else openView(a); }}>
                        {isBlock ? (
                          <>
                            <div className="cal-appt-n">Unavailable{a.title ? `: ${a.title}` : ""}</div>
                            <div className="cal-appt-m">{timeRange}</div>
                          </>
                        ) : isGroup ? (
                          <>
                            <div className="cal-appt-n"><b>{cleanTypeName(t?.name) || "Group"}</b></div>
                            <div className="cal-appt-type">{members.length} {members.length === 1 ? "person" : "people"}</div>
                            <div className="cal-appt-sub">{CAL_MODE_LABEL[a.mode]}</div>
                            <div className="cal-appt-m">{timeRange}{who === "all" ? ` · ${clinName(a.clinicianId).split(" ").slice(-1)}` : ""}</div>
                          </>
                        ) : (
                          <>
                            <ApptBadges a={a} />
                            <div className="cal-appt-n" style={(a.intakeMissing || a.emailBounced || a.billingSessionId || a.billed || a.collected) ? { paddingRight: 44 } : undefined}><b>{a.clientName || "Appointment"}</b></div>
                            <div className="cal-appt-type">{cleanTypeName(t?.name) || service || "Appointment"}</div>
                            <div className="cal-appt-sub">{CAL_MODE_LABEL[a.mode]}</div>
                            <div className="cal-appt-m">{a.seriesId ? "↻ " : ""}{timeRange}{who === "all" ? ` · ${clinName(a.clinicianId).split(" ").slice(-1)}` : ""}</div>
                          </>
                        )}
                      </div>
                    );
                  })}
                  {extBusy.filter((b) => cayDay(b.start) === day && (who === "all" || b.clinicianId === who)).map((b, i) => {
                    const bs = Math.max(DAY_START * 60, cayMinutes(b.start));
                    const be = Math.min(DAY_END * 60, cayMinutes(b.end) || DAY_END * 60);
                    if (be <= bs) return null;
                    const top = ((bs - DAY_START * 60) / 60) * HOUR;
                    const height = Math.max(14, ((be - bs) / 60) * HOUR - 2);
                    const srcLabel = b.source === "google" ? "Google Calendar" : b.source === "ical" ? "iCal" : "External calendar";
                    const name = b.title || "Blocked";
                    return (
                      <div key={`eb-${day}-${i}`} className="cal-busy" style={{ top, height }} title={`${name} — ${srcLabel}`}
                        onMouseDown={(ev) => ev.stopPropagation()}
                        onClick={(ev) => { ev.stopPropagation(); setBusyInfo({ name, source: srcLabel, when: `${prettyDate(day)} · ${label12(bs)}-${label12(be)}`, clinicianId: b.clinicianId }); }}>
                        <div className="cal-appt-n">{name}{who === "all" ? ` · ${clinName(b.clinicianId).split(" ").slice(-1)}` : ""}</div>
                        <div className="cal-appt-m">{label12(bs)}-{label12(be)} · {srcLabel}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      )}

      {draft && (
        <div className="cal-modal" onClick={() => setDraft(null)}>
          <div className="cal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="cal-sheethead">
              <div className="cal-kind">
                <button className={draft.kind !== "block" ? "on" : ""} onClick={() => setDraft({ ...draft, kind: "appointment" })}>Appointment</button>
                <button className={draft.kind === "block" ? "on" : ""} onClick={() => setDraft({ ...draft, kind: "block" })}>Block time</button>
              </div>
              <button className="cal-close" onClick={() => setDraft(null)}>×</button>
            </div>

            {err && <p className="cal-err">{err}</p>}

            {draft.id && draft.kind !== "block" && (() => {
              const phone = (draft.notes || "").match(/phone:\s*([+\d][\d\s()-]{4,})/i)?.[1]?.trim();
              const intake = draft.intakeStatus === "pending" ? "Intake: not in yet" : draft.intakeStatus === "received" ? "Intake: received" : "Intake: not needed";
              return (
                <div className="cal-details">
                  <span className={`cal-chip ${draft.source === "client" ? "src-client" : "src-staff"}`}>{draft.source === "client" ? "Client booked" : "Staff booked"}</span>
                  <span className={`cal-chip ${draft.intakeStatus === "pending" ? "warn" : ""}`}>{intake}</span>
                  {draft.insurancePath === "insurance" && <span className="cal-chip">Insurance{draft.insurerId ? ` · ${insurers.find((i) => i.id === draft.insurerId)?.name || ""}` : ""}</span>}
                  {phone && <span className="cal-chip">☎ {phone}</span>}
                  {draft.capacity && draft.capacity > 1 ? <span className="cal-chip">{(draft.attendees || []).length}/{draft.capacity} seats</span> : null}
                  {draft.billingSessionId && <span className="cal-chip ok">In billing queue</span>}
                  {links?.billingClient && <a className="cal-chip link" href={`/billing/clients/${links.billingClient.id}`} title="This client already has a billing record">Billing record ↗</a>}
                  {links && links.intake.count > 0 && <span className="cal-chip">Intake on file · {links.intake.count}</span>}
                  {draft.createdAt && <span className="cal-chip-when">added {prettyDate(cayDay(draft.createdAt))}{draft.source === "client" ? " online" : ""}</span>}
                </div>
              );
            })()}

            <div className="cal-form">
              {draft.kind !== "block" ? (
                <>
                  {!isGroup(draft) && <>
                    <label className="cal-f grow" style={{ position: "relative" }}><span>Client name</span>
                      <input
                        value={draft.clientName || ""}
                        onChange={(e) => setDraft({ ...draft, clientName: e.target.value, clientId: null })}
                        onFocus={() => setNameFocus(true)}
                        onBlur={() => setTimeout(() => setNameFocus(false), 150)}
                        placeholder="Full name" autoFocus autoComplete="off" />
                      {(() => {
                        const q = (draft.clientName || "").trim().toLowerCase();
                        if (!nameFocus || q.length < 2 || draft.clientId) return null;
                        const matches = clientDir.filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)).slice(0, 6);
                        if (!matches.length) return null;
                        return (
                          <div style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 50, background: "var(--card,#fff)", border: "1px solid var(--line,#d7e3e4)", borderRadius: 8, boxShadow: "0 6px 20px rgba(0,0,0,.14)", marginTop: 4, maxHeight: 240, overflowY: "auto" }}>
                            {matches.map((c) => (
                              <button key={c.id} type="button"
                                onMouseDown={(e) => { e.preventDefault(); setDraft({ ...draft, clientName: c.name, clientEmail: c.email || draft.clientEmail || "", clientId: c.id }); setNameFocus(false); }}
                                style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 12px", border: 0, borderBottom: "1px solid var(--line,#eef2f2)", background: "transparent", cursor: "pointer", font: "inherit" }}>
                                <span style={{ fontWeight: 600 }}>{c.name}</span>
                                {c.email
                                  ? <span style={{ color: "var(--muted,#6b7e80)", fontSize: 12.5 }}>{"  "}{c.email}</span>
                                  : <span style={{ color: "#b00020", fontSize: 12 }}>{"  "}no email on file</span>}
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                    </label>
                    <label className="cal-f grow"><span>Client email{draft.clientId ? <span style={{ color: "var(--teal-deep,#176b3a)", fontWeight: 700, fontSize: 11 }}> · linked</span> : null}</span><input value={draft.clientEmail || ""} onChange={(e) => setDraft({ ...draft, clientEmail: e.target.value })} placeholder="for confirmation & reminders" /></label>
                  </>}
                  <label className="cal-f grow"><span>Appointment type</span>
                    <select value={draft.typeId || ""} onChange={(e) => pickType(e.target.value)}>
                      {types.length === 0 && <option value="">No types yet</option>}
                      {Array.from(new Map(types.map((t) => [t.category || "Other", true])).keys()).map((cat) => (
                        <optgroup key={cat} label={cat}>
                          {types.filter((t) => (t.category || "Other") === cat).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <label className="cal-f grow"><span>Label</span><input value={draft.title || ""} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="e.g. Lunch, Admin, Leave" autoFocus /></label>
              )}

              {(() => {
                const peersType = draft.kind !== "block" && isPeersService(typeById(draft.typeId || "")?.name || "");
                const options = peersType ? clinicians.filter((c) => c.peers) : clinicians;
                return (
                  <label className="cal-f"><span>Clinician</span>
                    {canEditAll ? (
                      <select value={draft.clinicianId || ""} onChange={(e) => setDraft({ ...draft, clinicianId: e.target.value })}>
                        {peersType && options.length === 0 && <option value="">No PEERS provider set up</option>}
                        {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    ) : (
                      <input value={clinName(draft.clinicianId || ownId || "")} readOnly disabled />
                    )}
                    {peersType && <small style={{ color: "var(--muted,#6b7e80)", fontSize: 11, marginTop: 3 }}>PEERS runs with a PEERS provider only.</small>}
                  </label>
                );
              })()}
              {draft.kind === "block" && !draft.id && (
                <label className="cal-f"><span>Length</span>
                  <select value={draft._allDay ? "allday" : "hours"} onChange={(e) => setDraft({ ...draft, _allDay: e.target.value === "allday" })}>
                    <option value="hours">Part of the day</option>
                    <option value="allday">Whole day(s)</option>
                  </select>
                </label>
              )}
              <label className="cal-f"><span>{draft.kind === "block" && draft._allDay ? "From" : "Date"}</span><input type="date" value={draft._date || ""} onChange={(e) => setDraft({ ...draft, _date: e.target.value })} /></label>
              {draft.kind === "block" && draft._allDay ? (
                <label className="cal-f"><span>To</span><input type="date" value={draft._blockThrough || draft._date || ""} min={draft._date} onChange={(e) => setDraft({ ...draft, _blockThrough: e.target.value })} /></label>
              ) : (
                <>
                  <label className="cal-f"><span>Start</span><input type="time" value={hhmm(draft._startMin || 540)} onChange={(e) => { const [h, m] = e.target.value.split(":").map(Number); setDraft({ ...draft, _startMin: h * 60 + m }); }} /></label>
                  <label className="cal-f"><span>Duration (min)</span><input type="number" min={5} step={5} value={draft._durMin || 50} onChange={(e) => setDraft({ ...draft, _durMin: Number(e.target.value) })} /></label>
                </>
              )}

              {!draft.id && !(draft.kind === "block" && draft._allDay) && (
                <>
                  <label className="cal-f"><span>Repeat</span>
                    <select value={draft._repeatEvery || 0} onChange={(e) => setDraft({ ...draft, _repeatEvery: Number(e.target.value) })}>
                      <option value={0}>Doesn&apos;t repeat</option>
                      <option value={7}>Weekly</option>
                      <option value={14}>Every 2 weeks</option>
                      <option value={28}>Every 4 weeks</option>
                    </select>
                  </label>
                  {!!draft._repeatEvery && (
                    <label className="cal-f"><span>Ends</span>
                      <select value={draft._repeatEnds || "count"} onChange={(e) => setDraft({ ...draft, _repeatEnds: e.target.value as "count" | "date" | "year" })}>
                        <option value="count">After a set number of times</option>
                        <option value="date">On a date</option>
                        <option value="year">Ongoing (about a year)</option>
                      </select>
                    </label>
                  )}
                  {!!draft._repeatEvery && (draft._repeatEnds || "count") === "count" && <label className="cal-f"><span>How many</span><input type="number" min={2} max={52} value={draft._repeatCount || 4} onChange={(e) => setDraft({ ...draft, _repeatCount: Number(e.target.value) })} /></label>}
                  {!!draft._repeatEvery && draft._repeatEnds === "date" && <label className="cal-f"><span>Until</span><input type="date" value={draft._repeatUntil || ""} min={draft._date} onChange={(e) => setDraft({ ...draft, _repeatUntil: e.target.value })} /></label>}
                </>
              )}

              {draft.kind !== "block" && (
                <>
                  <label className="cal-f"><span>Mode</span>
                    <select value={draft.mode || "in_person"} onChange={(e) => setDraft({ ...draft, mode: e.target.value as AppointmentMode })}>
                      {(["in_person", "virtual", "either"] as AppointmentMode[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                    </select>
                  </label>
                  {/* In-person uses the clinician's own office by default; pick a
                      different room (a borrowed office, or the shared upstairs
                      space) when needed. Feeds the Rooms availability board. */}
                  {draft.mode !== "virtual" && (() => {
                    // Flag rooms already taken at this slot so staff don't double-book.
                    // Occupancy is derived the same way the Rooms board does it.
                    const chosen = (draft.answers || []).find((a) => a.questionId === ROOM_ANSWER_KEY)?.value || "";
                    const haveTime = !!draft._date && draft._startMin != null;
                    const dStart = haveTime ? Date.parse(utcFromCay(draft._date!, draft._startMin!)) : 0;
                    const dEnd = haveTime ? Date.parse(utcFromCay(draft._date!, draft._startMin! + (draft._durMin || 50))) : 0;
                    const busy = new Map<string, string>();
                    if (haveTime) for (const a of appts) {
                      if (a.id === draft.id) continue;
                      const rid = roomIdForAppointment(a);
                      if (rid && Date.parse(a.startAt) < dEnd && dStart < Date.parse(a.endAt)) busy.set(rid, a.clientName || "in use");
                    }
                    const auto = draft.clinicianId ? ownerRoomOf(draft.clinicianId) : undefined;
                    const effective = chosen || auto?.id || "";
                    const clash = effective && busy.has(effective) ? getRoom(effective) : null;
                    return (
                      <label className="cal-f"><span>Room</span>
                        <select
                          value={chosen}
                          onChange={(e) => {
                            const v = e.target.value;
                            const rest = (draft.answers || []).filter((a) => a.questionId !== ROOM_ANSWER_KEY);
                            setDraft({ ...draft, answers: v ? [...rest, { questionId: ROOM_ANSWER_KEY, label: "Room", value: v }] : rest });
                          }}>
                          <option value="">{auto ? `Auto — ${auto.name}${busy.has(auto.id) ? " (in use)" : ""}` : "Auto — pick a room"}</option>
                          {ROOMS.map((r) => <option key={r.id} value={r.id}>{r.name}{busy.has(r.id) ? " — in use" : ""}</option>)}
                        </select>
                        {clash && <small style={{ color: "#b4781e", fontWeight: 600, marginTop: 4 }}>{clash.name} is already in use at this time — pick another room.</small>}
                      </label>
                    );
                  })()}
                  {/* Virtual appointments show a video-link field (auto created on save when left blank). */}
                  {draft.mode !== "in_person" && (
                    <div className="cal-f grow"><span>Video link</span>
                      {draft.locationOrLink && !linkEdit ? (
                        <div className="cal-linkbox">
                          {/^https?:\/\//.test(draft.locationOrLink)
                            ? <a className="cal-linktext" href={draft.locationOrLink} target="_blank" rel="noopener noreferrer" title={draft.locationOrLink}>{draft.locationOrLink}</a>
                            : <span className="cal-linktext">{draft.locationOrLink}</span>}
                          <button type="button" className="cal-linkbtn" onClick={() => { try { navigator.clipboard?.writeText(draft.locationOrLink || ""); } catch { /* ignore */ } }}>Copy</button>
                          <button type="button" className="cal-linkbtn" onClick={() => setLinkEdit(true)}>Replace</button>
                        </div>
                      ) : (
                        <>
                          <input value={draft.locationOrLink || ""} onChange={(e) => setDraft({ ...draft, locationOrLink: e.target.value })} placeholder="Leave blank to auto-create a Zoom/Meet link" />
                          {draft.locationOrLink && linkEdit && <button type="button" className="cal-linkbtn" style={{ marginTop: 6, alignSelf: "flex-start" }} onClick={() => setLinkEdit(false)}>Done</button>}
                        </>
                      )}
                    </div>
                  )}
                  <label className="cal-f"><span>Payment path</span>
                    <select value={draft.insurancePath || "self_pay"} onChange={(e) => setDraft({ ...draft, insurancePath: e.target.value as "self_pay" | "insurance" })}>
                      <option value="self_pay">Self-pay</option><option value="insurance">Insurance</option>
                    </select>
                  </label>
                  {draft.insurancePath === "insurance" && (
                    <label className="cal-f"><span>Insurer</span>
                      <select value={draft.insurerId || ""} onChange={(e) => setDraft({ ...draft, insurerId: e.target.value || null })}>
                        <option value="">Choose…</option>
                        {insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                      </select>
                    </label>
                  )}
                </>
              )}
              <label className="cal-f grow"><span>Notes</span><input value={draft.notes || ""} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} placeholder="optional" /></label>
            </div>

            {isGroup(draft) && (
              <div className="cal-roster">
                {!draft.id ? (
                  <p className="cal-roster-hint">Group session ({draft.capacity} seats). Create it, then add attendees here.</p>
                ) : (
                  <>
                    <div className="cal-roster-h">Attendees <span>{(draft.attendees || []).length} of {draft.capacity} seats</span></div>
                    {(draft.attendees || []).map((a, i) => (
                      <div key={i} className="cal-att">
                        <span className="cal-att-n">{a.name}{a.email ? ` · ${a.email}` : ""}</span>
                        <button type="button" onClick={() => setDraft({ ...draft, attendees: (draft.attendees || []).filter((_, j) => j !== i) })}>×</button>
                      </div>
                    ))}
                    {(draft.attendees || []).length < (draft.capacity || 1) ? (
                      <div className="cal-att-add" style={{ position: "relative" }}>
                        <input placeholder="Add student — type a name" value={attName}
                          onChange={(e) => setAttName(e.target.value)}
                          onFocus={() => setRosterFocus(true)}
                          onBlur={() => setTimeout(() => setRosterFocus(false), 150)}
                          autoComplete="off" />
                        <input placeholder="Email (optional)" value={attEmail} onChange={(e) => setAttEmail(e.target.value)} />
                        <button type="button" onClick={() => { if (!attName.trim()) return; addAttendee({ name: attName, email: attEmail }); setAttName(""); setAttEmail(""); }}>Add</button>
                        {(() => {
                          const q = attName.trim().toLowerCase();
                          if (!rosterFocus || q.length < 2) return null;
                          const keyOf = (x: { name: string; email: string }) => `${x.name.trim().toLowerCase().replace(/\s+/g, " ")}|${(x.email || "").trim().toLowerCase()}`;
                          const have = new Set((draft.attendees || []).map(keyOf));
                          const matches = clientDir
                            .filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))
                            .filter((c) => !have.has(keyOf(c)))
                            .slice(0, 6);
                          if (!matches.length) return null;
                          return (
                            <div style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 50, background: "var(--card,#fff)", border: "1px solid var(--line,#d7e3e4)", borderRadius: 8, boxShadow: "0 6px 20px rgba(0,0,0,.14)", marginTop: 4, maxHeight: 240, overflowY: "auto" }}>
                              {matches.map((c) => (
                                <button key={c.id} type="button"
                                  onMouseDown={(e) => { e.preventDefault(); addAttendee({ name: c.name, email: c.email, phone: c.phone }); setAttName(""); setAttEmail(""); setRosterFocus(false); }}
                                  style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 12px", border: 0, borderBottom: "1px solid var(--line,#eef2f2)", background: "transparent", color: "var(--ink,#15302f)", cursor: "pointer", font: "inherit" }}>
                                  <span style={{ fontWeight: 600 }}>{c.name}</span>
                                  {c.email
                                    ? <span style={{ color: "var(--muted,#6b7e80)", fontSize: 12.5 }}>{"  "}{c.email}</span>
                                    : <span style={{ color: "#b00020", fontSize: 12 }}>{"  "}no email on file</span>}
                                </button>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    ) : <p className="cal-roster-hint">Full. Remove someone to free a seat.</p>}
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 6 }}>
                      <button type="button" onClick={copyLastRoster}
                        style={{ font: "inherit", fontSize: 12.5, fontWeight: 600, color: "var(--teal-deep,#176b3a)", background: "transparent", border: "1px solid var(--line,#d7e3e4)", borderRadius: 7, padding: "5px 10px", cursor: "pointer" }}>
                        ⟳ Copy last week&apos;s roster
                      </button>
                      {copyMsg && <span style={{ fontSize: 12.5, color: "var(--muted,#6b7e80)" }}>{copyMsg}</span>}
                    </div>
                    <p className="cal-roster-hint">Pick a student to add them instantly, or copy last week&apos;s group. Remember to Save.</p>
                  </>
                )}
              </div>
            )}

            {draft.id && draft.kind !== "block" && (
              <div className="cal-status">
                <span className="cal-status-l">Status</span>
                {STATUS.map((s) => <button key={s.key} className={draft.status === s.key ? `on ${s.key}` : ""} onClick={() => setStatus(draft as Appointment, s.key)}>{s.label}</button>)}
              </div>
            )}
            {draft.id && draft.kind !== "block" && (
              draft.billingSessionId
                ? <p className="cal-bridge">✓ This visit has been logged for billing — it&apos;s in the biller&apos;s queue.</p>
                : <a className="cal-logsession" href={`/billing/sessions/new?fromAppt=${draft.id}`}><ToolIcon name="clipboard" /><span>Log this session</span></a>
            )}
            {draft.id && draft.seriesId && (
              <div className="cal-series-note">↻ Part of a recurring series. <button type="button" onClick={() => removeSeries(draft as Appointment)}>Remove this and all later</button></div>
            )}

            {draft.kind !== "block" && draft.clinicianId && draft._date && (() => {
              const blocks = workingBlocks(draft.clinicianId, draft._date);
              const s = draft._startMin ?? 0, e = s + (draft._durMin || 50);
              const outside = blocks !== null && !blocks.some((b) => s >= b.s && e <= b.e);
              return outside ? <p className="cal-warn">Outside {clinName(draft.clinicianId)}&apos;s set hours for that day. You can still book it.</p> : null;
            })()}

            {draft.kind !== "block" && (
              <label className="cal-notify">
                <input type="checkbox" checked={notifyClient} onChange={(e) => setNotifyClient(e.target.checked)} />
                <span>{draft.id ? "Email the client if the time changed" : "Email the client their confirmation (and intake, if any)"}</span>
              </label>
            )}

            <div className="cal-actions">
              {draft.id ? <button className="cal-btn del" onClick={() => remove(draft as Appointment)}>Delete</button> : <span />}
              <span className="cal-sp" />
              <button className="cal-btn" onClick={() => setDraft(null)}>Cancel</button>
              <button className="cal-btn primary" onClick={save} disabled={busy}>{busy ? "Saving…" : draft.id ? "Save" : "Book"}</button>
            </div>
          </div>
        </div>
      )}

      {groupView && groupView.length > 0 && (() => {
        const g = groupView; const a0 = g[0]; const t = typeById(a0.typeId);
        const s = cayMinutes(a0.startAt);
        const dur = Math.round((Date.parse(a0.endAt) - Date.parse(a0.startAt)) / 60000);
        return (
          <div className="cal-modal" onClick={() => setGroupView(null)}>
            <div className="cal-sheet cvr" onClick={(e) => e.stopPropagation()}>
              <div className="cvr-head"><button className="cvr-hbtn" onClick={() => setGroupView(null)}>Close</button></div>
              <div className="cvr-title">
                <strong>{t?.name || "Group session"}</strong>
                <span>{prettyDate(cayDay(a0.startAt))} · {label12(s)}-{label12(s + dur)} · {CAL_MODE_LABEL[a0.mode]}</span>
              </div>
              <div className="cvr-sec">
                <div className="cvr-sec-h">{g.length} {g.length === 1 ? "person" : "people"} booked</div>
                <div className="cal-grouplist">
                  {g.slice().sort((x, y) => (x.clientName || "").localeCompare(y.clientName || "")).map((m) => (
                    <button key={m.id} type="button" className="cal-groupitem" onClick={() => { setGroupView(null); openView(m); }}>
                      <span className="cal-groupname">{m.clientName || "(no name)"}</span>
                      <span className="cal-groupgo">{m.billingSessionId ? "✓ logged" : "View / log →"}</span>
                    </button>
                  ))}
                </div>
                <p className="cvr-sub" style={{ marginTop: 8 }}>Tap a person to see their appointment and log their session individually.</p>
              </div>
            </div>
          </div>
        );
      })()}

      {viewAppt && (() => {
        const a = viewAppt; const t = typeById(a.typeId); const s = cayMinutes(a.startAt);
        const dur = Math.round((Date.parse(a.endAt) - Date.parse(a.startAt)) / 60000);
        const isBlock = a.kind === "block";
        const editable = canEdit(a);
        const title = isBlock ? (a.title || "Blocked") : (a.capacity > 1 ? (t?.name || "Group session") : a.clientName);
        const Row = ({ k, v }: { k: string; v: string }) => v ? <div className="cvr-row"><span>{k}</span><span>{v}</span></div> : null;
        // Prior appointment for this same client (name match), for the History section.
        const clientKey = (x: Appointment) => (x.clientEmail || x.clientName || "").trim().toLowerCase();
        const prev = isBlock ? null : appts
          .filter((x) => x.kind !== "block" && x.id !== a.id && clientKey(x) === clientKey(a) && Date.parse(x.startAt) < Date.parse(a.startAt))
          .sort((x, y) => Date.parse(y.startAt) - Date.parse(x.startAt))[0];
        return (
          <div className="cal-modal cal-drawer" onClick={() => setViewAppt(null)}>
            <div className="cal-sheet cvr" onClick={(e) => e.stopPropagation()}>
              <div className="cvr-head">
                <button className="cvr-hbtn" onClick={() => setViewAppt(null)}>Close</button>
                <div className="cvr-hactions">
                  {editable && <button className="cvr-hbtn" onClick={() => { openEdit(a); setViewAppt(null); }}>Edit</button>}
                  {editable && <button className="cvr-hbtn danger" onClick={() => remove(a)}>Delete</button>}
                </div>
              </div>

              <div className="cvr-title">
                <strong>{title}</strong>
                <span>{prettyDate(cayDay(a.startAt))} · {label12(s)}-{label12(s + dur)}</span>
              </div>

              {!isBlock && editable && (
                a.billingSessionId
                  ? <p className="cal-bridge" style={{ margin: "0 0 6px" }}>✓ This visit has been logged for billing — it&apos;s in the biller&apos;s queue.</p>
                  : <a className="cal-logsession" style={{ margin: "2px 0 8px" }} href={`/billing/sessions/new?fromAppt=${a.id}`}><ToolIcon name="clipboard" /><span>Log this session</span></a>
              )}

              {!isBlock && editable && a.status !== "cancelled" && (
                <div className="cvr-actrow">
                  <div className="cvr-actgroup">
                    <select className="cvr-actsel" value={intakeFormKey} onChange={(e) => setIntakeFormKey(e.target.value)} disabled={actBusy}>
                      {intakeForms.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                    <button type="button" className="cvr-actbtn" disabled={actBusy || !a.clientEmail} onClick={() => sendIntake(a, intakeFormKey)} title={a.clientEmail ? "" : "No client email on file"}>Send intake form</button>
                  </div>
                  <button type="button" className="cvr-actbtn" disabled={actBusy || !a.clientEmail} onClick={() => resendConfirmation(a)} title={a.clientEmail ? "Email the client their booking confirmation again" : "No client email on file"}>Resend confirmation</button>
                  {a.mode === "virtual" && /^https?:\/\//.test(a.locationOrLink || "") && (
                    <button type="button" className="cvr-actbtn" disabled={actBusy} onClick={() => regenerateLink(a)} title="Replace the video link with a fresh one on your connected account, then email the client">Regenerate video link</button>
                  )}
                  <button type="button" className="cvr-actbtn warn" disabled={actBusy} onClick={() => cancelAndRebook(a)}>Cancel &amp; ask to rebook</button>
                </div>
              )}
              {actMsg && <p className="cvr-actmsg">{actMsg}</p>}

              {isBlock ? (
                <div className="cvr-sec">
                  <div className="cvr-sec-h">Unavailable</div>
                  <Row k="Clinician" v={clinName(a.clinicianId)} />
                  {a.notes && <Row k="Note" v={a.notes} />}
                  <Row k="Added by" v={bookedByLabel(a)} />
                  {a.createdAt && <Row k="Added on" v={bookedWhen(a.createdAt)} />}
                </div>
              ) : (
                <>
                  {/* Clinicians use their own offices, so no room for in-person;
                      only virtual sessions show a (shareable) video link. */}
                  {a.mode === "virtual" && (
                    <div className="cvr-sec">
                      <div className="cvr-sec-h">Video link</div>
                      {a.locationOrLink && /^https?:\/\//.test(a.locationOrLink) ? (
                        <>
                          <div className="cal-linkbox">
                            <a className="cal-linktext" href={a.locationOrLink} target="_blank" rel="noopener noreferrer" title={a.locationOrLink}>{a.locationOrLink}</a>
                            <button type="button" className="cal-linkbtn" onClick={() => { try { navigator.clipboard?.writeText(a.locationOrLink); } catch { /* ignore */ } }}>Copy</button>
                          </div>
                          <div className="cvr-sub">Share this link with the client.</div>
                        </>
                      ) : (
                        <div className="cvr-sub">Online — a video link will be created when you save, or add one via Edit.</div>
                      )}
                    </div>
                  )}

                  <div className="cvr-sec">
                    <div className="cvr-sec-h">Client</div>
                    <div className="cvr-line">{a.clientName}</div>
                    {a.clientEmail ? <div className="cvr-sub">{a.clientEmail}</div> : <div className="cvr-sub">No email on file.</div>}
                    {links && (links.billingClient || links.intake.count > 0 || (links.intake.status && links.intake.status !== "not_required")) && (
                      <div className="cvr-links">
                        {links.billingClient && <a className="cal-chip link" href={`/billing/clients/${links.billingClient.id}`}>Billing record ↗</a>}
                        {links.intake.status === "received" && <span className="cal-chip ok">Intake complete</span>}
                        {links.intake.status === "pending" && <span className="cal-chip warn">Intake outstanding{links.intake.missing && links.intake.missing.length ? `: ${links.intake.missing.join(", ")}` : ""}</span>}
                        {links.intake.count > 0 && <span className="cal-chip">On file · {links.intake.count}</span>}
                      </div>
                    )}
                  </div>

                  <div className="cvr-sec">
                    <div className="cvr-sec-h">Details</div>
                    <Row k="Service" v={t?.name || "Visit"} />
                    <Row k="Clinician" v={clinName(a.clinicianId)} />
                    <Row k="Mode" v={a.mode === "virtual" ? "Online" : "In person"} />
                    <Row k="Status" v={STATUS.find((x) => x.key === a.status)?.label || a.status} />
                    <Row k="Payment" v={a.insurancePath === "insurance" ? `Insurance${a.insurerId ? " · " + (insurers.find((i) => i.id === a.insurerId)?.name || "") : ""}` : "Self-pay"} />
                    {a.capacity > 1 && <Row k="Seats" v={`${(a.attendees || []).length} of ${a.capacity}`} />}
                    <Row k="Booked by" v={bookedByLabel(a)} />
                    {a.createdAt && <Row k="Booked on" v={bookedWhen(a.createdAt)} />}
                  </div>

                  <div className="cvr-sec">
                    <div className="cvr-sec-h">Notes about this appointment</div>
                    <div className={a.notes ? "cvr-line" : "cvr-line muted"}>{a.notes || "No notes"}</div>
                  </div>

                  {(a.answers || []).filter((ans) => !ans.questionId.startsWith("_mkt") && ans.questionId !== "_room").length > 0 && (
                    <div className="cvr-sec">
                      <div className="cvr-sec-h">Booking answers</div>
                      {(a.answers || []).filter((ans) => !ans.questionId.startsWith("_mkt") && ans.questionId !== "_room").map((ans, i) => <div key={i} className="cvr-att-row"><b>{ans.label}:</b> {ans.value}</div>)}
                    </div>
                  )}

                  {a.capacity > 1 && (a.attendees || []).length > 0 && (
                    <div className="cvr-sec">
                      <div className="cvr-sec-h">Attendees</div>
                      {(a.attendees || []).map((at, i) => <div key={i} className="cvr-att-row">{at.name}{at.email ? ` · ${at.email}` : ""}</div>)}
                    </div>
                  )}

                  <div className="cvr-sec">
                    <div className="cvr-sec-h">History</div>
                    {prev ? (
                      <button className="cvr-hist" onClick={() => openView(prev)}>
                        <span>{typeById(prev.typeId)?.name || "Visit"}{prev.mode === "virtual" ? " - Online" : " - In Person"}</span>
                        <span className="cvr-hist-when">{prettyDate(cayDay(prev.startAt))} at {label12(cayMinutes(prev.startAt))} ›</span>
                      </button>
                    ) : (
                      <div className="cvr-line muted">No previous appointments for this client</div>
                    )}
                  </div>
                  <AppointmentEmailHistory apptId={a.id} />
                </>
              )}
            </div>
          </div>
        );
      })()}

      {busyInfo && (
        <div className="cal-modal" onClick={() => setBusyInfo(null)}>
          <div className="cal-sheet cvr" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
            <div className="cvr-head">
              <button className="cvr-hbtn" onClick={() => setBusyInfo(null)}>Close</button>
            </div>
            <div className="cvr-title">
              <strong>{busyInfo.name}</strong>
              <span>{busyInfo.when}</span>
            </div>
            <div className="cvr-sec">
              <div className="cvr-sec-h">Blocked time</div>
              <div className="cvr-line">From your {busyInfo.source}</div>
              <div className="cvr-sub">This time is taken by an event on your other calendar, so it can&apos;t be booked or scheduled over. To free it up, change or remove the event on {busyInfo.source}.</div>
              {who === "all" && <div className="cvr-sub">Clinician: {clinName(busyInfo.clinicianId)}</div>}
            </div>
          </div>
        </div>
      )}

      {moveConfirm && (() => {
        const a = appts.find((x) => x.id === moveConfirm.id);
        if (!a) return null;
        const isBlock = a.kind === "block";
        const dur = Math.round((Date.parse(a.endAt) - Date.parse(a.startAt)) / 60000);
        const oldWhen = `${prettyDate(cayDay(a.startAt))} · ${label12(cayMinutes(a.startAt))}-${label12(cayMinutes(a.startAt) + dur)}`;
        const newWhen = `${prettyDate(moveConfirm.day)} · ${label12(moveConfirm.minute)}-${label12(moveConfirm.minute + dur)}`;
        return (
          <div className="cal-modal" onClick={() => setMoveConfirm(null)}>
            <div className="cal-sheet cvr" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
              <div className="cvr-head">
                <button className="cvr-hbtn" onClick={() => setMoveConfirm(null)}>Cancel</button>
                <div className="cvr-hactions">
                  <button className="cvr-hbtn go" onClick={() => { reschedule(moveConfirm.id, moveConfirm.day, moveConfirm.minute, !isBlock && moveNotify); setMoveConfirm(null); }}>Move it</button>
                </div>
              </div>
              <div className="cvr-title">
                <strong>Move {isBlock ? "this block" : (a.clientName || "this appointment")}?</strong>
                <span>Confirm the new date and time.</span>
              </div>
              <div className="cvr-sec">
                <div className="cvr-row"><span>From</span><span>{oldWhen}</span></div>
                <div className="cvr-row"><span>To</span><span>{newWhen}</span></div>
              </div>
              {!isBlock && a.clientEmail && (
                <div className="cvr-sec">
                  <label className="cal-check"><input type="checkbox" checked={moveNotify} onChange={(e) => setMoveNotify(e.target.checked)} /> Email {a.clientName || "the client"} about the change</label>
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
