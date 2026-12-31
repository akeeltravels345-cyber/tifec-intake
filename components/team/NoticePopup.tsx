"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

// A live announcement that pops to the whole team. Notices expire 24h after
// posting (server-side, see lib/comms.ts), so this only ever surfaces what's
// current. Each person sees a given notice once per browser: dismissing stamps
// its id in localStorage. Nothing shows if storage is blocked or the fetch fails.
interface LiveNotice {
  id: string;
  title: string;
  body: string;
  eventAt: string | null;
  pinned: boolean;
  createdAt: string;
  author: string;
  mine: boolean;
  askAck: boolean;
  iAcked: boolean;
}

const SEEN_PREFIX = "notice_seen_";
const seenKey = (id: string) => `${SEEN_PREFIX}${id}`;

function wasSeen(id: string): boolean {
  try { return localStorage.getItem(seenKey(id)) === "1"; } catch { return false; }
}
function markSeen(id: string) {
  try { localStorage.setItem(seenKey(id), "1"); } catch { /* storage blocked */ }
}

/** Drop seen-flags for notices that are no longer live, so localStorage doesn't
 *  slowly fill with keys for long-gone announcements. */
function pruneSeen(liveIds: Set<string>) {
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(SEEN_PREFIX) && !liveIds.has(k.slice(SEEN_PREFIX.length))) stale.push(k);
    }
    stale.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

const fmtEvent = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};

export default function NoticePopup() {
  const [queue, setQueue] = useState<LiveNotice[]>([]);
  const [busy, setBusy] = useState(false);

  const pull = useCallback(async () => {
    try {
      const r = await fetch("/api/comms?notices=live");
      if (!r.ok) return;
      const list: LiveNotice[] = (await r.json()).notices ?? [];
      pruneSeen(new Set(list.map((n) => n.id)));
      // Oldest first so people read announcements in the order they were posted.
      // Skip my own, ones I've already acknowledged (server truth, so it won't
      // re-pop on another device), and ones dismissed on this browser.
      const toShow = list
        .filter((n) => !n.mine && !n.iAcked && !wasSeen(n.id))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      setQueue(toShow);
    } catch { /* offline; the next tick catches up */ }
  }, []);

  useEffect(() => {
    void pull();
    const h = setInterval(() => { void pull(); }, 60000);
    return () => clearInterval(h);
  }, [pull]);

  const current = queue[0];
  if (!current) return null;

  const next = () => setQueue((q) => q.slice(1));

  async function dismiss() {
    markSeen(current.id);
    // Confirming "seen" also hides it on their board (and any other device).
    const noticeId = current.id;
    fetch("/api/comms", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "notice:dismiss", id: noticeId }),
    }).catch(() => { /* local dismiss already applied */ });
    next();
  }

  async function acknowledge() {
    setBusy(true);
    const noticeId = current.id;
    try {
      await fetch("/api/comms", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "notice:ack", id: noticeId, response: current.eventAt ? "I'll be there" : "Got it" }),
      });
    } catch { /* best effort — still dismiss locally */ }
    // Acknowledging means it's been seen: record the dismissal server-side too,
    // so it never pops again on any device (not just this browser).
    fetch("/api/comms", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "notice:dismiss", id: noticeId }),
    }).catch(() => { /* local dismiss already applied */ });
    markSeen(noticeId);
    setBusy(false);
    next();
  }

  const needsAck = current.askAck && !current.iAcked;

  return (
    <div className="np-scrim" role="dialog" aria-modal="true" aria-labelledby="np-title" onClick={dismiss}>
      <div className="np-card" onClick={(e) => e.stopPropagation()}>
        <div className="np-top">
          <span className="np-badge">📣 Announcement</span>
          <button className="np-x" onClick={dismiss} aria-label="Dismiss">✕</button>
        </div>
        <h2 className="np-title" id="np-title">{current.title}</h2>
        {current.eventAt && <div className="np-when">🗓 {fmtEvent(current.eventAt)}</div>}
        <p className="np-body">{current.body}</p>
        <div className="np-meta">Posted by {current.author}</div>
        <div className="np-actions">
          <Link href="/team/notices" className="np-link" onClick={dismiss}>Open notice board</Link>
          {needsAck
            ? <button className="np-go" onClick={acknowledge} disabled={busy}>{current.eventAt ? "I'll be there" : "Got it"}</button>
            : <button className="np-go" onClick={dismiss} disabled={busy}>Got it</button>}
        </div>
        {queue.length > 1 && <div className="np-more">{queue.length - 1} more announcement{queue.length - 1 === 1 ? "" : "s"}</div>}
      </div>
    </div>
  );
}
