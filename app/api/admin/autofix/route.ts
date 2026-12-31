import { NextResponse } from "next/server";
import { recordAutofix, listAutofix } from "@/lib/autofix";

export const runtime = "nodejs";

// The crash auto-fix agent POSTs here once per PR it opens, so the admin
// dashboard can show the proposed fix with an approve button. Authed with the
// same shared secret as the crash feed (CRASH_FEED_SECRET, or CRON_SECRET).
function authorized(req: Request, bodyKey?: string): boolean {
  const secret = process.env.CRASH_FEED_SECRET || process.env.CRON_SECRET;
  if (!secret) return false;
  const url = new URL(req.url);
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  return url.searchParams.get("key") === secret || bearer === secret || bodyKey === secret;
}

// GET — list (pending by default). Handy for the agent to avoid duplicate PRs.
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const rows = await listAutofix(status === "all" ? undefined : "pending");
  return NextResponse.json({ ok: true, fixes: rows });
}

export async function POST(req: Request) {
  let body: { key?: string; crashPath?: string; path?: string; title?: string; summary?: string; prUrl?: string; prNumber?: number; branch?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 }); }
  if (!authorized(req, body.key)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

  const prUrl = String(body.prUrl || "").trim();
  if (!prUrl) return NextResponse.json({ ok: false, error: "prUrl required" }, { status: 400 });

  const row = await recordAutofix({
    crashPath: String(body.crashPath || body.path || "").slice(0, 300),
    title: String(body.title || "Auto-fix").slice(0, 200),
    summary: String(body.summary || "").slice(0, 4000),
    prUrl: prUrl.slice(0, 500),
    prNumber: typeof body.prNumber === "number" ? body.prNumber : null,
    branch: String(body.branch || "").slice(0, 200),
  });
  return NextResponse.json({ ok: true, id: row.id });
}
