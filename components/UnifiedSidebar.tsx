"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { SidebarData } from "@/lib/sidebarData";
import NotificationBell from "@/components/team/NotificationBell";
import NoticePopup from "@/components/team/NoticePopup";

const S = (d: React.ReactNode) => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{d}</svg>);
const IcToday = () => S(<><path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" /></>);
const IcDoc = () => S(<><path d="M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1z" /><path d="M8 4H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2" /><path d="M8 11h8M8 15h5" /></>);
const IcForms = () => S(<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>);
const IcOverview = () => S(<path d="M3 13h8V3H3zM13 21h8V3h-8zM3 21h8v-6H3z" />);
const IcClin = () => S(<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8" />);
const IcUser = () => S(<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8" />);
const IcQueue = () => S(<path d="M20 12V8H6a2 2 0 0 1 0-4h12v4M4 6v12a2 2 0 0 0 2 2h14v-4" />);
const IcLog = () => S(<path d="M12 5v14M5 12h14" />);
const IcBoard = () => S(<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>);
const IcChat = () => S(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />);
const IcTicket = () => S(<><path d="M4 9V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M13 5v14" /></>);
const IcOwed = () => S(<><path d="M3 6h18v12H3z" /><path d="M3 10h18" /><circle cx="8" cy="14" r="1.4" /></>);
const IcCoins = () => S(<><ellipse cx="9" cy="6" rx="6" ry="3" /><path d="M3 6v6c0 1.66 2.69 3 6 3s6-1.34 6-3V6" /><path d="M15 12.5c2.42-.3 4-1.2 4-2.5" /><path d="M9 15v3c0 1.66 2.69 3 6 3s6-1.34 6-3v-6c0-1.2-1.38-2.24-3.4-2.72" /></>);
const IcWork = () => S(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h8M8 17h5" /></>);
const IcKey = () => S(<><circle cx="8" cy="15" r="4" /><path d="M10.85 12.15 19 4M18 5l2 2M15 8l2 2" /></>);
const IcSetup = () => S(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>);

interface Item { href: string; label: string; icon: React.FC; badge?: number; match: (p: string) => boolean; glow?: string; highlight?: boolean; beta?: boolean; external?: boolean; }
interface Group { label: string; items: Item[]; collapsible?: boolean; }

function initialsOf(name: string): string {
  const parts = name.replace(/\(.*?\)/g, "").replace(/^(Dr\.?|Mrs\.?|Mr\.?|Ms\.?|Miss)\s+/i, "").trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

// Glow a nav entry that leads to a new feature for a person's first 3 sessions,
// then stop. Each feature keeps its OWN budget (a separate counter), so a newer
// feature still highlights even after an older one has faded. Advances once per
// browser session.
function useGlowBudget(key: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      const countKey = `glow_${key}_count`;
      const count = Number(localStorage.getItem(countKey) || "0");
      if (count >= 3) return;
      const sessKey = `glow_${key}_session`;
      if (!sessionStorage.getItem(sessKey)) {
        localStorage.setItem(countKey, String(count + 1));
        sessionStorage.setItem(sessKey, "1");
      }
      setOn(true);
    } catch { /* storage unavailable — no glow */ }
  }, [key]);
  return on;
}

export default function UnifiedSidebar({ data, isDev = false }: { data: SidebarData; isDev?: boolean }) {
  const path = usePathname();
  const tab = useSearchParams().get("tab");
  const { role, hasBilling, isAdmin, canSchedule, schedulingApp, meId, name, avatar, hasOwnClients, queueCount, needReview, teamUnread, openTickets, importPending, noteCount, notesEnabled, canSwitchViews, canAuthorizations, authPending, viewingAsRole, viewingAsName, switchTargets } = data;
  const navGlow = useGlowBudget("copaynav");
  const notesGlow = useGlowBudget("notesnew");
  const handbookGlow = useGlowBudget("handbooknew");
  const hipaaGlow = useGlowBudget("hipaanew");
  const schedGlow = useGlowBudget("schednew");
  const owner = role === "owner", biller = role === "biller";
  // Session notes are for the people who treat clients: every clinician and the
  // owner, plus a biller who also carries a caseload (Nick). A pure biller or the
  // oversight admin never sees clinical content. Access to any one client's notes
  // is still limited to that client's own clinicians (enforced on the page).
  const showNotes = notesEnabled && (role === "clinician" || owner || hasOwnClients);
  // Highlighted "New" while the feature is fresh (first 3 sessions per person).
  const notesLink = { href: "/notes", label: "Session notes", icon: IcDoc, match: (p: string) => p.startsWith("/notes"), highlight: notesGlow };


  // Items every role shares, identical for all — defined once and reused so each
  // admin "view" can be a faithful, complete replica of that role's real menu.
  const uToday: Item = { href: "/today", label: "Today", icon: IcToday, match: (p) => p === "/today" };
  const uSchedule: Item = { href: "/schedule", label: "Schedule", icon: IcToday, match: (p) => p.startsWith("/schedule") || p.startsWith("/scheduling"), highlight: schedGlow };
  const uDash: Item = { href: "/dashboard", label: "Intake", icon: IcDoc, badge: needReview, match: (p) => p === "/dashboard" && tab !== "forms" };
  const uForms: Item = { href: "/dashboard?tab=forms", label: "Forms", icon: IcForms, match: (p) => p === "/dashboard" && tab === "forms" };
  const uNotices: Item = { href: "/team/notices", label: "Notice board", icon: IcBoard, match: (p) => p.startsWith("/team/notices") };
  const uMessages: Item = { href: "/team/messages", label: "Messages", icon: IcChat, badge: teamUnread, match: (p) => p.startsWith("/team/messages") };
  const uTickets: Item = { href: "/team/tickets", label: "Tickets", icon: IcTicket, badge: openTickets, match: (p) => p.startsWith("/team/tickets") };
  // The reference handbook. One route, but /billing/guide renders the guide that
  // matches the signed-in role, so every menu can link to the same place.
  const uHandbook: Item = { href: "/billing/guide", label: "Handbook", icon: IcDoc, match: (p) => p.startsWith("/billing/guide"), highlight: handbookGlow };
  // Merge duplicate client records — a back-office cleanup for the biller/owner.
  const uDuplicates: Item = { href: "/billing/duplicates", label: "Duplicates", icon: IcClin, match: (p) => p.startsWith("/billing/duplicates") };
  // HIPAA compliance tracker — an in-app board (owner + admin). First item in the
  // Team group so it's easy to find.
  const uHipaa: Item = { href: "/team/hipaa", label: "HIPAA", icon: IcKey, match: (p) => p.startsWith("/team/hipaa"), highlight: hipaaGlow };
  // Personal notebook: hidden from the menu until the feature is ready (routes
  // still exist, just not linked in the sidebar yet).
  // Authorizations work queue (owner/admin) — clients whose referral is expiring
  // or expired, plus (Phase 2) new referrals from the public portal.
  const uAuthorizations: Item = { href: "/billing/authorizations", label: "Authorizations", icon: IcDoc, badge: authPending, match: (p) => p.startsWith("/billing/authorizations") };
  let groups: Group[];
  if (schedulingApp) {
    // Standalone Scheduling app: scheduling-only navigation, nothing from
    // billing / intake / team. The calendar's own "More" menu carries the rest
    // (connections, services, stats) for managers.
    groups = [
      { label: "", items: [
        uSchedule,
        { href: "/schedule/hours", label: "Availability", icon: IcSetup, match: (p) => p.startsWith("/schedule/hours") },
      ] },
    ];
  } else if (isAdmin && hasBilling) {
    // The admin's own menu is intentionally lean: just their admin tools + team.
    // Billing / intake / clinician screens are reached by "viewing as" that role
    // via the switcher at the top of the sidebar — no duplicated menus here.
    // The admin/creator menu is ordered around what the owner-builder watches:
    // system health, tickets, how the app's used, and their own earnings — then
    // team comms, then the occasional config/admin tools.
    groups = [
      { label: "", items: [uToday] },
      { label: "Watch", items: [
        { href: "/admin", label: "System health", icon: IcKey, match: (p) => p === "/admin" },
        uTickets,
        { href: "/scheduling/reports", label: "Insights", icon: IcOverview, match: (p) => p.startsWith("/scheduling/reports") },
        { href: "/billing/fees", label: "Earnings", icon: IcQueue, match: (p) => p.startsWith("/billing/fees") },
      ] },
      { label: "Team", items: [uNotices, uMessages] },
      { label: "Admin", items: [
        { href: "/schedule", label: "Scheduling", icon: IcToday, match: (p) => p.startsWith("/schedule") || p.startsWith("/scheduling") },
        ...(canAuthorizations ? [uAuthorizations] : []),
        { href: "/billing/config", label: "Setup", icon: IcSetup, match: (p) => p.startsWith("/billing/config") },
        { href: "/billing/worklist", label: "Worklist", icon: IcWork, match: (p) => p.startsWith("/billing/worklist") },
        uHipaa,
        uHandbook,
      ] },
    ];
  } else {
    // Everyday home up top, on its own.
    groups = [{ label: "", items: [uToday] }];

    // CLIENT CARE — everything for working with a client, in the order the work
    // happens: schedule -> intake -> forms -> their record -> session notes
    // (plus "Log a session" for a treating clinician). Billing-gated pieces
    // (the client roster, notes, logging) appear only when they apply.
    const clients: Item = { href: "/billing/clients", label: owner || biller ? "Clients" : "My clients", icon: IcUser, match: (p) => p.startsWith("/billing/clients") };
    const logSession: Item = { href: "/billing/sessions/new", label: "Log a session", icon: IcLog, match: (p) => p.startsWith("/billing/sessions"), glow: "copaynav" };
    const care: Item[] = [
      ...(canSchedule || owner ? [uSchedule] : []),
      uDash, uForms,
      ...(hasBilling ? [clients] : []),
      ...(canAuthorizations ? [uAuthorizations] : []),
      ...(showNotes ? [notesLink] : []),
      ...(hasBilling && !owner && !biller ? [logSession] : []),
    ];
    groups.push({ label: "Client care", items: care });

    // BILLING — the money side, kept separate from the client work.
    if (hasBilling) {
      const money: Item[] = owner
        ? [
            { href: "/billing/payments", label: "Billing queue", icon: IcQueue, badge: queueCount, match: (p) => p.startsWith("/billing/payments") },
            { href: "/billing/overview", label: "Overview", icon: IcOverview, match: (p) => p === "/billing/overview" || p === "/billing" },
            { href: "/billing/collections", label: "Collections", icon: IcCoins, match: (p) => p.startsWith("/billing/collections") },
            { href: "/billing/balances", label: "Owed by clients", icon: IcOwed, match: (p) => p.startsWith("/billing/balances"), glow: "copaynav" },
            { href: "/billing/clinicians", label: "By clinician", icon: IcClin, match: (p) => p === "/billing/clinicians" || p.startsWith("/billing/clinician/") },
          ]
        : biller
          ? [
              { href: "/billing/payments", label: "Billing queue", icon: IcQueue, badge: queueCount, match: (p) => p.startsWith("/billing/payments") },
              { href: "/billing/biller", label: "Biller dashboard", icon: IcOverview, match: (p) => p === "/billing/biller" || p === "/billing" },
              { href: "/billing/balances", label: "Owed by clients", icon: IcOwed, match: (p) => p.startsWith("/billing/balances"), glow: "copaynav" },
              { href: "/billing/clinicians", label: "By clinician", icon: IcClin, match: (p) => p === "/billing/clinicians" || p.startsWith("/billing/clinician/") },
            ]
          : [
              { href: "/billing/me", label: "My payout", icon: IcClin, match: (p) => p === "/billing/me" || p.startsWith("/billing/clinician"), glow: "copaynav" },
              { href: "/billing/balances", label: "Owed by clients", icon: IcOwed, match: (p) => p.startsWith("/billing/balances") },
            ];
      groups.push({ label: "Billing", items: money });
    }

    // TEAM.
    groups.push({ label: "Team", items: [uNotices, uMessages, uTickets] });

    // MORE / admin — the occasional tools, collapsed by default to keep the
    // everyday list short. (Import, review and fix-dates stay out — done with
    // them; their routes are kept in case they're needed again.)
    const more: Item[] = [];
    if (hasBilling && (owner || biller)) more.push({ href: "/billing/config", label: "Setup", icon: IcSetup, match: (p) => p.startsWith("/billing/config") });
    if (hasBilling && (owner || biller)) more.push({ href: "/billing/worklist", label: "Worklist", icon: IcWork, match: (p) => p.startsWith("/billing/worklist") });
    if (hasBilling && !owner && !biller) more.push({ href: "/billing/me/setup", label: "My setup", icon: IcSetup, match: (p) => p.startsWith("/billing/me/setup") });
    if (owner) more.push(uHipaa);
    if (hasBilling && (owner || biller)) more.push(uDuplicates);
    more.push(uHandbook);
    if (more.length) groups.push({ label: owner || biller ? "More / admin" : "More", items: more, collapsible: true });
  }

  // Mobile bottom bar is a single flat row — dedupe repeated shared items (Today,
  // Team, etc. recur across the admin's role sections) so each appears once.
  const flatSeen = new Set<string>();
  const flat: Item[] = [];
  for (const g of groups) for (const it of g.items) {
    if (it.label === "Forms" || flatSeen.has(it.href)) continue;
    flatSeen.add(it.href);
    flat.push(it);
  }
  const roleLabel = isAdmin ? "Admin" : owner ? "Owner" : biller ? "Biller" : "Clinician";

  function viewAs(r: "owner" | "clinician" | "biller") {
    const who = r === "owner" ? "shion-oconnor" : r === "clinician" ? "donnet-oconnor" : "nick-oconnor";
    document.cookie = `dev_role=${r}; path=/; max-age=31536000`;
    document.cookie = `dev_as=${who}; path=/; max-age=31536000`;
    window.location.href = "/today";
  }
  // Admin "Viewing as": set (or clear) the server-checked admin_as cookie and land
  // on that role's home. Only the system admin can do this; the server enforces it.
  function switchView(target: "me" | "owner" | "biller" | "clinician") {
    if (target === "me") {
      document.cookie = "admin_as=; path=/; max-age=0";
      window.location.href = "/today";
      return;
    }
    const id = switchTargets[target];
    if (!id) return;
    document.cookie = `admin_as=${id}; path=/; max-age=31536000`;
    window.location.href = target === "owner" ? "/billing/overview" : target === "biller" ? "/billing/biller" : "/billing/me";
  }
  const SWITCHES = [["me", "Me"], ["owner", "Owner"], ["biller", "Biller"], ["clinician", "Clinician"]] as const;

  // Collapsible nav groups ("More / admin"): the open/closed choice is remembered
  // per browser, and a group always opens when the page you're on lives inside it.
  const [navOpen, setNavOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try { const raw = localStorage.getItem("bo-nav-open"); if (raw) setNavOpen(JSON.parse(raw)); } catch { /* storage unavailable */ }
  }, []);
  function toggleGroup(label: string) {
    setNavOpen((prev) => {
      const next = { ...prev, [label]: !(prev[label] ?? false) };
      try { localStorage.setItem("bo-nav-open", JSON.stringify(next)); } catch { /* storage unavailable */ }
      return next;
    });
  }

  return (
    <>
      <NoticePopup />
      <aside className="bo-side">
        <div className="bo-brandrow">
          <Link href={schedulingApp ? "/schedule" : "/today"} className="bo-brand">
            <img className="bo-logo" src="/tifec-mark.png" alt="TIFEC" />
            <div><div className="bo-bt">TIFEC</div><div className="bo-bs">{schedulingApp ? "Schedule" : "Essential Care"}</div></div>
          </Link>
          <NotificationBell initialUnread={noteCount} unreadMessages={teamUnread} />
        </div>

        {canSwitchViews && (
          <div className="bo-switch">
            <div className="bo-switch-lab">Viewing as</div>
            <div className="bo-switch-seg">
              {SWITCHES.map(([key, label]) => {
                const active = (viewingAsRole ?? "me") === key;
                const disabled = key !== "me" && !switchTargets[key];
                return (
                  <button key={key} type="button" className={`bo-switch-btn ${active ? "on" : ""}`} disabled={disabled} onClick={() => switchView(key)}>{label}</button>
                );
              })}
            </div>
            {viewingAsRole && (
              <>
                <button type="button" className="bo-switch-back" onClick={() => switchView("me")}>
                  ← Back to my admin{viewingAsName ? ` · you are seeing ${viewingAsName}'s view` : ""}
                </button>
                <div className="bo-switch-ro">Read-only — changes are disabled while viewing as someone else, so nothing is logged under their name. Return to your own account to make changes.</div>
              </>
            )}
          </div>
        )}

        <nav className="bo-nav">
          {groups.map((g, gi) => {
            const activeInside = g.items.some((it) => it.match(path));
            const shown = !g.collapsible || activeInside || !!navOpen[g.label];
            return (
            <div key={g.label || gi}>
              {g.label && (g.collapsible ? (
                <button
                  type="button"
                  className="bo-navl"
                  aria-expanded={shown}
                  onClick={() => toggleGroup(g.label)}
                  style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", background: "none", border: 0, cursor: "pointer", font: "inherit", color: "inherit", marginTop: gi === 0 ? 0 : 14 }}
                >
                  <span>{g.label}</span>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ transition: "transform .15s", transform: shown ? "rotate(90deg)" : "none", opacity: 0.7 }}><path d="M9 6l6 6-6 6" /></svg>
                </button>
              ) : (
                <div className="bo-navl" style={gi === 0 ? undefined : { marginTop: 14 }}>{g.label}</div>
              ))}
              {shown && g.items.map((n) => {
                const Icon = n.icon;
                const glowing = !!n.highlight || (!!n.glow && navGlow);
                const cls = `${n.match(path) ? "on" : ""}${glowing ? " bo-navglow" : ""}`;
                const inner = (
                  <>
                    <Icon />{n.label}
                    {n.beta && <span className="bo-betachip">Beta</span>}
                    {n.badge ? <span className="bdg">{n.badge}</span> : glowing ? <span className="bo-newchip">New</span> : null}
                  </>
                );
                return n.external
                  ? <a key={n.href} href={n.href} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a>
                  : <Link key={n.href} href={n.href} className={cls}>{inner}</Link>;
              })}
            </div>
            );
          })}
        </nav>

        <div className="bo-side-foot">
          {isDev && (
            <>
              <div className="bo-viewas">View as</div>
              <div className="bo-roles">
                {(["owner", "biller", "clinician"] as const).map((r) => (
                  <button key={r} type="button" className={`bo-role ${role === r ? "on" : ""}`} onClick={() => viewAs(r)}>{r[0].toUpperCase() + r.slice(1)}</button>
                ))}
              </div>
            </>
          )}
          <div className="bo-usr">
            <div className="bo-uav">{avatar ? <img src={avatar} alt="" /> : initialsOf(name)}</div>
            <div style={{ minWidth: 0 }}><div className="bo-un">{name}</div><div className="bo-ur">{roleLabel}</div></div>
            {/* A real link (not an onClick) so sign-out works even if the page's
                JavaScript hasn't hydrated. /logout clears the session server-side. */}
            <a className="bo-signout" href="/logout" title="Sign out" aria-label="Sign out">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg>
            </a>
          </div>
          <Link href="/account" className="bo-acctlink">Account &amp; settings</Link>
        </div>
      </aside>

      <nav className="bo-mobtabs">
        {flat.map((n) => {
          const Icon = n.icon;
          const cls = `${n.match(path) ? "on" : ""}${n.highlight ? " bo-mobglow" : ""}`;
          const inner = (
            <>
              <Icon />{n.label.startsWith("My ") ? n.label.slice(3).replace(/^./, (c) => c.toUpperCase()) : n.label.split(" ")[0]}
              {n.badge ? <span className="bdg">{n.badge}</span> : null}
            </>
          );
          return n.external
            ? <a key={n.href} href={n.href} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a>
            : <Link key={n.href} href={n.href} className={cls}>{inner}</Link>;
        })}
      </nav>
    </>
  );
}
