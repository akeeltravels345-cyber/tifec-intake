import { NextResponse } from "next/server";
import { getBillingUser, isBiller, isOwner } from "@/lib/billingRole";
import { getSession, applyClientPayment, applyClientDiscount } from "@/lib/billing";
import { uncollectedCopay, selfPayOutstanding } from "@/lib/billingCalc";
import { caymanToday } from "@/lib/caymanTime";
import { logChange } from "@/lib/db";

export const runtime = "nodejs";

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// Record a client payment, or forgive a balance as a discount, against what a
// client owes across one or more of their visits. The amount is applied to the
// OLDEST owed visit first; any remainder stays owed (partial payments). A
// clinician may act on their own clients' visits; biller / owner / admin on any.
export async function POST(req: Request) {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }

  const ids = Array.isArray(body.sessionIds) ? body.sessionIds.map(String).filter(Boolean) : [];
  if (ids.length === 0) return NextResponse.json({ error: "No visits given." }, { status: 400 });

  const action = body.action === "discount" ? "discount" : "collect";
  const date = body.date && isDate(String(body.date)) ? String(body.date) : caymanToday();

  const isAdmin = user.clinician.contact === "admin";
  const canAll = isBiller(user.role) || isOwner(user.role) || isAdmin;

  // Load + permission-check every session, and collect what each one still owes.
  const items: { id: string; owed: number; dos: string }[] = [];
  for (const id of ids) {
    const s = await getSession(id);
    if (!s) return NextResponse.json({ error: "A visit was not found." }, { status: 404 });
    if (!canAll && s.clinicianId !== user.clinician.id) {
      return NextResponse.json({ error: "You can only record payments on your own clients' visits." }, { status: 403 });
    }
    const owed = r2(uncollectedCopay(s) + selfPayOutstanding(s));
    if (owed > 0) items.push({ id, owed, dos: s.dateOfService });
  }
  if (items.length === 0) return NextResponse.json({ ok: true, applied: 0 });
  items.sort((a, b) => a.dos.localeCompare(b.dos)); // oldest first

  const totalOwed = r2(items.reduce((t, it) => t + it.owed, 0));
  // Default to the full balance; a smaller amount is applied oldest-first.
  let remaining = Number.isFinite(Number(body.amount)) && Number(body.amount) >= 0 ? r2(Number(body.amount)) : totalOwed;
  let applied = 0;

  for (const it of items) {
    if (remaining <= 0) break;
    const take = Math.min(it.owed, remaining);
    const got = action === "discount" ? await applyClientDiscount(it.id, take) : await applyClientPayment(it.id, take, date);
    applied = r2(applied + got);
    remaining = r2(remaining - take);
  }

  await logChange(
    user.clinician.id,
    `client:${String(body.clientId ?? ids[0])}`,
    "status",
    action === "discount" ? `discounted ${applied.toFixed(2)} owed` : `recorded a payment of ${applied.toFixed(2)}`,
  );
  return NextResponse.json({ ok: true, applied });
}
