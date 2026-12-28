"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

// Staff-only screens. Snow never shows on client-facing intake / booking / login,
// so it can't distract someone filling out a form or paying.
const STAFF = ["/today", "/dashboard", "/billing", "/schedule", "/scheduling", "/team", "/notes", "/admin", "/account", "/m", "/waitlist"];

const DURATION_MS = 30_000;   // a brief welcome flurry on sign-in
const FADE_MS = 1_400;        // matches the CSS opacity transition
const KEY = "xsnow-start";    // sessionStorage: when this session's flurry began

type Flake = { glyph: string; left: number; size: number; dur: number; delay: number; drift: number; spin: number; op: number };

// Text-presentation snowflake glyphs (monochrome, so our colour applies — the
// \uFE0E on the first stops Apple rendering it as a blue emoji).
const GLYPHS = ["\u2744\uFE0E", "\u2745", "\u2746"];

const isStaff = (p: string | null) => !!p && STAFF.some((s) => p === s || p.startsWith(s + "/"));

/** A faint, festive snow effect that drifts BEHIND the content. Shows only in
 *  winter (Dec-Feb), only on staff screens, and never when the device asks for
 *  reduced motion. It runs for ~30 seconds once per sign-in (tracked per browser
 *  session; signing in clears the flag), then fades out. Pure-CSS motion,
 *  pointer-events: none, so it costs almost nothing and never blocks a click. */
export default function Snow() {
  const pathname = usePathname();
  const [inApp, setInApp] = useState(false);
  const [show, setShow] = useState(false);
  const [fading, setFading] = useState(false);

  // Visiting the sign-in page clears the flag, so the next landing in the app
  // starts a fresh 30-second flurry — i.e. once per sign-in.
  useEffect(() => {
    if (pathname?.startsWith("/login")) {
      try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
    }
  }, [pathname]);

  // Flip on once we're actually inside the app (a staff screen), latching true.
  useEffect(() => {
    if (!inApp && isStaff(pathname)) setInApp(true);
  }, [pathname, inApp]);

  // Start the timed flurry exactly once, when we first land in the app.
  useEffect(() => {
    if (!inApp) return;
    const m = new Date().getMonth(); // 0 = January
    const winter = m === 11 || m === 0 || m === 1; // Dec, Jan, Feb
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (!winter || reduce) return;

    let start = 0;
    try { start = Number(sessionStorage.getItem(KEY) || 0); } catch { /* ignore */ }
    if (!start) { start = Date.now(); try { sessionStorage.setItem(KEY, String(start)); } catch { /* ignore */ } }

    const remaining = DURATION_MS - (Date.now() - start);
    if (remaining <= 0) return; // already played this session

    setShow(true);
    const tFade = setTimeout(() => setFading(true), Math.max(0, remaining - FADE_MS));
    const tEnd = setTimeout(() => setShow(false), remaining);
    return () => { clearTimeout(tFade); clearTimeout(tEnd); };
  }, [inApp]);

  const flakes = useMemo<Flake[]>(() => {
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    return Array.from({ length: 46 }, () => ({
      glyph: GLYPHS[Math.floor(Math.random() * GLYPHS.length)],
      left: r(0, 100), size: r(8, 17), dur: r(8, 16), delay: -r(0, 16), drift: r(-55, 55),
      spin: r(-320, 320), op: r(0.3, 0.6),
    }));
  }, []);

  if (!show || !isStaff(pathname)) return null;

  return (
    <div className={`xsnow${fading ? " fading" : ""}`} aria-hidden="true">
      {flakes.map((f, i) => (
        <span
          key={i}
          style={{
            left: `${f.left}%`,
            fontSize: `${f.size}px`,
            animationDuration: `${f.dur}s`,
            animationDelay: `${f.delay}s`,
            ["--drift" as string]: `${f.drift}px`,
            ["--spin" as string]: `${f.spin}deg`,
            ["--o" as string]: f.op,
          } as React.CSSProperties}
        >
          {f.glyph}
        </span>
      ))}
    </div>
  );
}
