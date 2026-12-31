import { NextResponse, type NextRequest } from "next/server";
import { getCurrentClinician } from "@/lib/auth";
import { logAuth } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Shared-domain session cookie (mirrors lib/auth).
const COOKIE_DOMAIN = process.env.COOKIE_DOMAIN || undefined;

// Plain-navigation sign-out. A GET route so the "Sign out" control can be a real
// link that logs you out with a normal page load — it works even if the page's
// JavaScript never hydrated, which an onClick handler does not. Clears the
// session cookie directly on the redirect response so it can't be missed.
export async function GET(req: NextRequest) {
  try {
    const me = await getCurrentClinician();
    if (me) await logAuth(me.id, "logout", "signed out");
  } catch { /* best effort — never block sign-out */ }

  const res = NextResponse.redirect(new URL("/login?next=/today", req.url));
  res.cookies.set("tifec_session", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    ...(COOKIE_DOMAIN ? { domain: COOKIE_DOMAIN } : {}),
  });
  // Also drop the dev switcher / view-as cookies, matching the old client handler.
  for (const c of ["dev_role", "dev_as", "admin_as"]) res.cookies.set(c, "", { path: "/", maxAge: 0 });
  return res;
}
