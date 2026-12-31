import { NextResponse } from "next/server";
import { listFeedback, appendFeedbackNote } from "@/lib/feedback";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// A machine-readable feed of the app's auto-reported CRASHES, for an automated
// fix agent (a scheduled routine) to poll. Secured by the shared CRON_SECRET,
// same as the crons. GET returns the still-unhandled crashes, grouped by the
// page that crashed. POST marks crash report ids handled (so a fix isn't
// attempted twice) by stamping a note onto them.
function authorized(req: Request, bodyKey?: string): boolean {
  // Dedicated CRASH_FEED_SECRET (isolated from the cron secret), with CRON_SECRET
  // accepted as a fallback. The feed only ever exposes crash paths/errors (no PHI).
  const secrets = [process.env.CRASH_FEED_SECRET, process.env.CRON_SECRET].filter(Boolean);
  if (secrets.length === 0) return false;
  const url = new URL(req.url);
  const key = bodyKey || url.searchParams.get("key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return !!key && secrets.includes(key);
}

const CRASH = "Auto-report: page crash";
const isHandled = (msg: string) => /\[auto-fix:/.test(msg);
const pathOf = (msg: string) => (msg.match(/Path:\s*(.+)/)?.[1] || "(unknown)").trim();
const errorOf = (msg: string) => (msg.match(/Error:\s*(.+)/)?.[1] || "").trim();

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const rows = (await listFeedback(1000)).filter((r) => r.category === CRASH && !isHandled(r.message));
  // Group by crashing page so the agent fixes a page once, not per occurrence.
  const byPath = new Map<string, { path: string; count: number; lastAt: string; lastError: string; ids: string[]; sample: string }>();
  for (const r of rows) {
    const p = pathOf(r.message);
    const g = byPath.get(p) || { path: p, count: 0, lastAt: "", lastError: "", ids: [], sample: r.message };
    g.count++;
    g.ids.push(r.id);
    if (r.created_at > g.lastAt) { g.lastAt = r.created_at; g.lastError = errorOf(r.message); }
    byPath.set(p, g);
  }
  const crashes = [...byPath.values()].sort((a, b) => (b.lastAt > a.lastAt ? 1 : -1));
  return NextResponse.json({ ok: true, unhandled: rows.length, crashes });
}

export async function POST(req: Request) {
  let body: { key?: string; ids?: string[]; id?: string; note?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }
  if (!authorized(req, body.key)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ids = Array.isArray(body.ids) ? body.ids : body.id ? [body.id] : [];
  if (ids.length === 0) return NextResponse.json({ error: "No ids." }, { status: 400 });
  const note = (body.note || "handled by auto-fix agent").slice(0, 300);
  let marked = 0;
  for (const id of ids) if (await appendFeedbackNote(String(id), note)) marked++;
  return NextResponse.json({ ok: true, marked });
}
