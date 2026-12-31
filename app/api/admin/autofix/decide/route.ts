import { NextResponse } from "next/server";
import { getCurrentClinician } from "@/lib/auth";
import { isSystemAdmin } from "@/lib/clinicians";
import { getAutofix, setAutofixStatus, mergePullRequest } from "@/lib/autofix";

export const runtime = "nodejs";

// Admin-only. Approve (merge the PR + deploy) or dismiss a proposed auto-fix.
// Approving tries to merge on GitHub if GITHUB_FIX_TOKEN is set; if not, it
// marks the fix approved and tells the UI to open the PR so the admin merges
// it there (one click). Dismiss just hides it from the panel.
export async function POST(req: Request) {
  const me = await getCurrentClinician().catch(() => null);
  if (!isSystemAdmin(me)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

  let body: { id?: string; action?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 }); }

  const id = String(body.id || "");
  const action = body.action === "dismiss" ? "dismiss" : "approve";
  const fix = await getAutofix(id);
  if (!fix) return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });

  if (action === "dismiss") {
    await setAutofixStatus(id, "dismissed");
    return NextResponse.json({ ok: true, status: "dismissed" });
  }

  // Approve: try an in-app merge if we have a token and a PR number.
  if (fix.prNumber) {
    const res = await mergePullRequest(fix.prNumber);
    if (res.merged) {
      await setAutofixStatus(id, "approved");
      return NextResponse.json({ ok: true, status: "merged" });
    }
    if (res.reason === "no-token") {
      // No GitHub token wired up — mark approved and send them to the PR to merge.
      await setAutofixStatus(id, "approved");
      return NextResponse.json({ ok: true, status: "open-pr", prUrl: fix.prUrl });
    }
    return NextResponse.json({ ok: false, error: res.reason || "merge failed", prUrl: fix.prUrl }, { status: 502 });
  }

  // No PR number stored — just approve and point to the PR.
  await setAutofixStatus(id, "approved");
  return NextResponse.json({ ok: true, status: "open-pr", prUrl: fix.prUrl });
}
