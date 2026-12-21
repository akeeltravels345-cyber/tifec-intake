// Next.js server-side error capture. React hides the real error behind a
// "digest" number in production, which is useless for fixing. This hook runs on
// the server where the ACTUAL error + stack are available, and records them to
// the same crash store the dashboard + auto-fix agent read — so a server crash
// (e.g. a Server Components render error) arrives with enough detail to fix.
export async function onRequestError(
  err: unknown,
  request: { path?: string; method?: string },
  context: { routerKind?: string; routePath?: string; routeType?: string },
) {
  // Only the Node.js runtime can reach the database; skip Edge.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const e = err as { name?: string; message?: string; stack?: string; digest?: string };
    const path = (request?.path || context?.routePath || "(unknown)").slice(0, 300);
    const name = e?.name || "Error";
    const msg = (e?.message || String(err)).slice(0, 400);
    const digest = e?.digest ? ` (digest ${e.digest})` : "";
    const stack = (e?.stack || "").split("\n").slice(0, 8).join("\n").slice(0, 1200);
    const message =
      `Path: ${path}\n` +
      `Error: ${name}: ${msg}${digest}\n` +
      (stack ? `Stack:\n${stack}\n` : "") +
      `(auto-reported server)`;
    const { insertFeedback } = await import("@/lib/feedback");
    await insertFeedback("Auto-report: page crash", message, "system");
  } catch {
    // Never let error-reporting throw inside the error path.
  }
}
