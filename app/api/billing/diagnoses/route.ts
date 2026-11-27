import { NextResponse } from "next/server";
import { getBillingUser } from "@/lib/billingRole";
import { listCustomDiagnoses, addCustomDiagnosis, type CustomDiagnosis } from "@/lib/billing";
import { ICD10, ICD10_CATEGORIES } from "@/lib/icd10";
import { logChange } from "@/lib/db";

export const dynamic = "force-dynamic";

// The practice's own ICD-10 additions, merged into the diagnosis picker alongside
// the built-in library. Any signed-in billing user (biller, clinician, owner,
// admin) can read them; the same people — who already edit client diagnoses —
// can add one. Codes are validated and de-duplicated against the built-in list.

const flat = (s: string) => s.toLowerCase().replace(/[\s.]/g, "");
// A loose ICD-10 shape: a letter, a digit, then up to a few more chars, with an
// optional decimal part (e.g. F43.10, Z63.0, F99). Deliberately permissive so an
// unusual-but-real code a payer wants isn't rejected.
const CODE_RE = /^[A-Za-z][0-9][0-9A-Za-z]?(\.[0-9A-Za-z]{1,4})?$/;

export async function GET() {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  return NextResponse.json({ diagnoses: await listCustomDiagnoses() });
}

export async function POST(req: Request) {
  const user = await getBillingUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }

  const code = String(body.code ?? "").trim().toUpperCase();
  const description = String(body.description ?? "").trim();
  let category = String(body.category ?? "").trim();

  if (!code || !description) return NextResponse.json({ error: "A code and a description are both required." }, { status: 400 });
  if (!CODE_RE.test(code)) return NextResponse.json({ error: "That doesn't look like an ICD-10 code (e.g. F43.10 or Z63.0)." }, { status: 400 });
  if (description.length > 200) return NextResponse.json({ error: "Description is too long." }, { status: 400 });
  if (category && !ICD10_CATEGORIES.includes(category)) category = "Other / Custom";

  // Already in the built-in library? Point them at it rather than shadow it.
  const builtIn = ICD10.find((c) => flat(c.code) === flat(code));
  if (builtIn) {
    return NextResponse.json({ error: `${builtIn.code} is already in the diagnosis list (${builtIn.description}). Search for it instead.` }, { status: 409 });
  }

  const dx: CustomDiagnosis = { code, description, category: category || "Other / Custom", addedBy: user.clinician.name, addedAt: new Date().toISOString() };
  const diagnoses = await addCustomDiagnosis(dx);
  await logChange(user.clinician.id, "billing:diagnoses", "edit", `added diagnosis ${code} — ${description}`);
  return NextResponse.json({ ok: true, added: dx, diagnoses });
}
