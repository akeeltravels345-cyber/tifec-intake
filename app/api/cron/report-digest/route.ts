import { NextResponse } from "next/server";
import { listFeedback } from "@/lib/feedback";
import { getClinician } from "@/lib/clinicians";
import { sendClientEmail } from "@/lib/email";
import { caymanToday } from "@/lib/caymanTime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Weekly digest of the auto-reported issues (page crashes + broken-link 404s that
// the app files into the feedback store). An external scheduler hits this with the
// shared secret; it groups the last 7 days' reports by path and emails one tidy
// summary so they can be triaged in a glance instead of a pile of separate emails.
// Goes to REPORTS_DIGEST_EMAIL (comma-separated), falling back to the support inbox.
// Requires CRON_SECRET.
function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return key === secret;
}

const parsePath = (msg: string) => (msg.match(/Path:\s*(.+)/)?.[1] || "(unknown)").trim();
const parseError = (msg: string) => (msg.match(/Error:\s*(.+)/)?.[1] || "").trim();
const when = (iso: string) => { try { return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch { return iso; } };

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const recipients = (process.env.REPORTS_DIGEST_EMAIL || process.env.SUPPORT_EMAIL || "admin@caymanessentialcare.com")
    .split(",").map((s) => s.trim()).filter(Boolean);
  if (recipients.length === 0) return NextResponse.json({ ok: true, skipped: "no recipient" });

  const since = Date.now() - 7 * 864e5;
  const rows = (await listFeedback(500)).filter((r) => r.category.startsWith("Auto-report") && Date.parse(r.created_at) >= since);

  type Agg = { path: string; count: number; last: string; who: Set<string>; errors: Set<string> };
  const group = (wantCrash: boolean): Agg[] => {
    const map = new Map<string, Agg>();
    for (const r of rows) {
      const isCrash = r.category.includes("crash");
      if (isCrash !== wantCrash) continue;
      const p = parsePath(r.message);
      const a = map.get(p) || { path: p, count: 0, last: r.created_at, who: new Set<string>(), errors: new Set<string>() };
      a.count++;
      if (r.created_at > a.last) a.last = r.created_at;
      a.who.add(getClinician(r.clinician_id)?.name || r.clinician_id);
      const e = parseError(r.message); if (e) a.errors.add(e);
      map.set(p, a);
    }
    return [...map.values()].sort((x, y) => y.count - x.count);
  };
  const crashes = group(true);
  const links = group(false);
  const total = rows.length;
  const today = caymanToday();

  const L: string[] = [];
  L.push(`TIFEC weekly issue digest · ${today}`);
  L.push(`${total} auto-report${total === 1 ? "" : "s"} in the last 7 days.`);
  L.push("");
  if (total === 0) {
    L.push("No crashes or broken links reported this week. All clear.");
  } else {
    if (links.length) {
      L.push(`BROKEN LINKS (404) · ${links.reduce((t, a) => t + a.count, 0)} hit(s), ${links.length} path(s)`);
      for (const a of links) L.push(`  ${a.count}x  ${a.path}   (last ${when(a.last)} · ${[...a.who].join(", ")})`);
      L.push("");
    }
    if (crashes.length) {
      L.push(`PAGE CRASHES · ${crashes.reduce((t, a) => t + a.count, 0)} hit(s), ${crashes.length} path(s)`);
      for (const a of crashes) {
        L.push(`  ${a.count}x  ${a.path}   (last ${when(a.last)} · ${[...a.who].join(", ")})`);
        if (a.errors.size) L.push(`        ${[...a.errors].slice(0, 2).join("  |  ")}`);
      }
      L.push("");
    }
    L.push("See them all in the app: /admin > Reported issues.");
    L.push("Note: common guessed URLs (queue, today, handbook, rates) are auto-redirected now, so they should fade from this list.");
  }

  const text = L.join("\n");
  const results = await Promise.all(recipients.map((to) => sendClientEmail(to, `TIFEC weekly issue digest · ${today} (${total})`, text)));
  const sent = results.filter((r) => r.sent).length;
  return NextResponse.json({ ok: true, total, crashPaths: crashes.length, linkPaths: links.length, sent, recipients: recipients.length });
}
