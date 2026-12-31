import { getBillingUser } from "@/lib/billingRole";
import { isSystemAdmin } from "@/lib/clinicians";
import { sendNewYearWaitlistInvite, type NewYearInviteRow, type NewYearInviteResult } from "@/lib/schedulingEmails";

export const dynamic = "force-dynamic";

// One-off "new year, want to schedule?" waitlist nudge. Owner/admin only (same
// people who manage the waitlist). GET only PREVIEWS (shows exactly who would be
// emailed and everyone else on the list, sends nothing). The POST from the page's
// Send button is the only thing that actually emails, so a stray load or refresh
// never sends. ?include=all also targets people who were recently auto-offered.

async function allowed(): Promise<boolean> {
  try {
    const user = await getBillingUser();
    return !!user && (isSystemAdmin(user.clinician) || user.clinician.contact === "owner");
  } catch { return false; }
}

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const origin = (req: Request) => (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");

function rowsTable(rows: NewYearInviteRow[], emptyNote: string): string {
  if (!rows.length) return `<p class="muted">${emptyNote}</p>`;
  const body = rows.map((r) => `<tr>
    <td>${esc(r.name)}</td>
    <td>${esc(r.email)}</td>
    <td>${esc(r.service || "-")}</td>
    <td>${r.waitingDays}d</td>
    <td>${r.status === "offered" ? "offered" : "waiting"}</td>
    <td>${r.lastEmailedDaysAgo == null ? "never" : `${r.lastEmailedDaysAgo}d ago`}</td>
  </tr>`).join("");
  return `<table><thead><tr><th>Name</th><th>Email</th><th>Service</th><th>Waiting</th><th>Status</th><th>Last emailed</th></tr></thead><tbody>${body}</tbody></table>`;
}

function page(res: NewYearInviteResult, sent: boolean): string {
  const style = `<style>
    body{font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;max-width:900px;margin:30px auto;padding:0 18px;color:#1a2b2d}
    h1{font-size:22px}h2{font-size:16px;margin-top:26px}
    table{border-collapse:collapse;width:100%;margin:10px 0;font-size:13.5px}
    th,td{border:1px solid #d7e3e4;padding:6px 9px;text-align:left}th{background:#eef5f5}
    .muted{color:#6b7e80}.bar{display:flex;gap:10px;align-items:center;margin:18px 0;flex-wrap:wrap}
    button{font:600 14px sans-serif;background:#2f8e93;color:#fff;border:0;border-radius:8px;padding:10px 18px;cursor:pointer}
    a{color:#2f8e93}.ok{background:#e8f6ee;border:1px solid #9ad3b0;border-radius:8px;padding:12px 14px;color:#176b3a}
  </style>`;
  if (sent) {
    return `<!doctype html><meta charset="utf-8"><title>New-year invite sent</title>${style}
      <h1>New-year invite sent</h1>
      <div class="ok"><b>Emailed ${res.sent}</b> ${res.sent === 1 ? "person" : "people"}${res.include === "all" ? " (included recently-offered)" : " (people still waiting)"}.</div>
      <h2>Who was emailed</h2>${rowsTable(res.toSend, "Nobody matched.")}
      <p style="margin-top:20px"><a href="/scheduling/waitlist">Back to the waitlist</a></p>`;
  }
  const other = res.include === "all" ? "" : `<a href="?include=all">Also include recently-offered people &rarr;</a>`;
  return `<!doctype html><meta charset="utf-8"><title>Preview: new-year invite</title>${style}
    <h1>New-year "want to schedule?" invite</h1>
    <p class="muted">Preview only. Nothing is sent until you press the button below. Each person gets a warm note with a booking link (prefilled to their service/clinician when known).</p>
    <h2>Would be emailed now (${res.toSend.length}) ${res.include === "all" ? "— waiting + recently-offered" : "— still waiting, not recently offered"}</h2>
    ${rowsTable(res.toSend, "Nobody is in this group right now.")}
    <div class="bar">
      <form method="post"><input type="hidden" name="include" value="${res.include}"><button type="submit">Send to ${res.toSend.length} ${res.toSend.length === 1 ? "person" : "people"}</button></form>
      ${other}
    </div>
    <h2>Also on the waitlist, not in this send (${res.alsoOnList.length})</h2>
    <p class="muted">${res.include === "all" ? "Everyone is in the send above." : "These were recently auto-offered a specific slot, so they are left out to avoid a second email the same day. Use \u201cinclude recently-offered\u201d above if you want them too."}</p>
    ${rowsTable(res.alsoOnList, "Nobody.")}`;
}

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

export async function GET(req: Request) {
  if (!(await allowed())) return html("<p>Not allowed. Sign in to the portal as an owner or admin first.</p>", 403);
  const include = new URL(req.url).searchParams.get("include") === "all" ? "all" : "waiting";
  const res = await sendNewYearWaitlistInvite(origin(req), { dryRun: true, include });
  return html(page(res, false));
}

export async function POST(req: Request) {
  if (!(await allowed())) return html("<p>Not allowed. Sign in to the portal as an owner or admin first.</p>", 403);
  let include: "waiting" | "all" = "waiting";
  try { const form = await req.formData(); if (String(form.get("include")) === "all") include = "all"; } catch { /* default */ }
  const res = await sendNewYearWaitlistInvite(origin(req), { dryRun: false, include });
  return html(page(res, true));
}
