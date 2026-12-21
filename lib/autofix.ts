// Proposed auto-fixes awaiting the admin's approval. The crash auto-fix agent
// records one row per PR it opens; the admin dashboard shows them and the admin
// approves (merges + deploys) or dismisses. Dual-mode like the rest of the app:
//   Postgres: self-creating `autofix` table.  Local dev: data/autofix.local.json.
import fs from "fs";
import path from "path";
import { randomId } from "./crypto";

export type AutofixStatus = "pending" | "approved" | "dismissed";
export interface AutofixRow {
  id: string;
  crashPath: string;      // the page that crashed
  title: string;          // short human title
  summary: string;        // plain-English root cause + what changed
  prUrl: string;
  prNumber: number | null;
  branch: string;
  status: AutofixStatus;
  createdAt: string;
  decidedAt: string | null;
}

const usePostgres = !!process.env.DATABASE_URL;
async function pg() { const { neon } = await import("@neondatabase/serverless"); return neon(process.env.DATABASE_URL as string); }
const FILE = path.join(process.cwd(), "data", "autofix.local.json");
const readLocal = (): AutofixRow[] => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return []; } };
const writeLocal = (rows: AutofixRow[]) => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(rows, null, 2)); };

let ready = false;
async function ensureTable(sql: Awaited<ReturnType<typeof pg>>) {
  if (ready) return;
  await sql`CREATE TABLE IF NOT EXISTS autofix (
    id text PRIMARY KEY, crash_path text, title text, summary text,
    pr_url text, pr_number integer, branch text, status text,
    created_at timestamptz, decided_at timestamptz
  )`;
  ready = true;
}
const rowOf = (r: Record<string, unknown>): AutofixRow => ({
  id: String(r.id), crashPath: String(r.crash_path || ""), title: String(r.title || ""), summary: String(r.summary || ""),
  prUrl: String(r.pr_url || ""), prNumber: r.pr_number != null ? Number(r.pr_number) : null, branch: String(r.branch || ""),
  status: (r.status === "approved" || r.status === "dismissed" ? r.status : "pending") as AutofixStatus,
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ""),
  decidedAt: r.decided_at ? (r.decided_at instanceof Date ? r.decided_at.toISOString() : String(r.decided_at)) : null,
});

export async function recordAutofix(input: { crashPath: string; title: string; summary: string; prUrl: string; prNumber?: number | null; branch?: string }): Promise<AutofixRow> {
  const row: AutofixRow = {
    id: randomId(), crashPath: input.crashPath || "", title: input.title || "Auto-fix", summary: input.summary || "",
    prUrl: input.prUrl || "", prNumber: input.prNumber ?? null, branch: input.branch || "",
    status: "pending", createdAt: new Date().toISOString(), decidedAt: null,
  };
  if (usePostgres) {
    const sql = await pg(); await ensureTable(sql);
    await sql`INSERT INTO autofix (id, crash_path, title, summary, pr_url, pr_number, branch, status, created_at, decided_at)
      VALUES (${row.id}, ${row.crashPath}, ${row.title}, ${row.summary}, ${row.prUrl}, ${row.prNumber}, ${row.branch}, ${row.status}, ${row.createdAt}, ${null})`;
    return row;
  }
  const all = readLocal(); all.push(row); writeLocal(all); return row;
}

export async function listAutofix(status?: AutofixStatus): Promise<AutofixRow[]> {
  if (usePostgres) {
    try {
      const sql = await pg(); await ensureTable(sql);
      const rows = (status
        ? await sql`SELECT * FROM autofix WHERE status = ${status} ORDER BY created_at DESC`
        : await sql`SELECT * FROM autofix ORDER BY created_at DESC`) as Record<string, unknown>[];
      return rows.map(rowOf);
    } catch { return []; }
  }
  const all = readLocal().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return status ? all.filter((r) => r.status === status) : all;
}

export async function getAutofix(id: string): Promise<AutofixRow | null> {
  if (usePostgres) {
    const sql = await pg(); await ensureTable(sql);
    const rows = (await sql`SELECT * FROM autofix WHERE id = ${id}`) as Record<string, unknown>[];
    return rows[0] ? rowOf(rows[0]) : null;
  }
  return readLocal().find((r) => r.id === id) ?? null;
}

export async function setAutofixStatus(id: string, status: AutofixStatus): Promise<void> {
  const now = new Date().toISOString();
  if (usePostgres) {
    const sql = await pg(); await ensureTable(sql);
    await sql`UPDATE autofix SET status = ${status}, decided_at = ${now} WHERE id = ${id}`;
    return;
  }
  const all = readLocal(); const r = all.find((x) => x.id === id); if (r) { r.status = status; r.decidedAt = now; writeLocal(all); }
}

export async function countPendingAutofix(): Promise<number> {
  return (await listAutofix("pending")).length;
}

/** Merge a PR on GitHub (so approving in-app also deploys). Needs a token with
 *  repo contents + PR write in GITHUB_FIX_TOKEN. Returns {merged} or a reason. */
export async function mergePullRequest(prNumber: number): Promise<{ merged: boolean; reason?: string }> {
  const token = process.env.GITHUB_FIX_TOKEN;
  const repo = process.env.GITHUB_FIX_REPO || "akeeltravels345-cyber/tifec-intake";
  if (!token) return { merged: false, reason: "no-token" };
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/pulls/${prNumber}/merge`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
      body: JSON.stringify({ merge_method: "squash" }),
    });
    if (res.ok) return { merged: true };
    const text = await res.text().catch(() => "");
    return { merged: false, reason: `github ${res.status}: ${text.slice(0, 200)}` };
  } catch (e) {
    return { merged: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
