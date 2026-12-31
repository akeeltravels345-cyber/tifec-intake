"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

// Staff-only screens. Snow never shows on client-facing intake / booking / login,
// so it can't distract someone filling out a form or paying.
const STAFF = ["/today", "/dashboard", "/billing", "/schedule", "/scheduling", "/team", "/notes", "/admin", "/account", "/m", "/waitlist"];

const CYCLE_MS = 20 * 60 * 1000; // a burst every 20 minutes
const BURST_MS = 60 * 1000;      // each burst lasts 60 seconds
const FADE_MS = 1_400;           // matches the CSS opacity transition
const KEY = "xsnow-t0";          // sessionStorage: when this session's snow schedule began

type Flake = { glyph: string; left: number; size: number; dur: number; delay: number; drift: number; spin: number; op: number };

// Text-presentation snowflake glyphs (monochrome, so our colour applies — the
// \uFE0E on the first stops Apple rendering it as a blue emoji).
const GLYPHS = ["\u2744\uFE0E", "\u2745", "\u2746"];

const isStaff = (p: string | null) => !!p && STAFF.some((s) => p === s || p.startsWith(s + "/"));

/** A faint, festive snow overlay. Winter only (Dec-Feb), staff screens only, and
 *  never when the device asks for reduced motion. It plays a 60-second flurry when
 *  you land in the app, then another 60-second burst every 20 minutes for the rest
 *  of the browser session. Pure-CSS motion, pointer-events: none, so it costs
 *  almost nothing and never blocks a click. */
export default function Snow() {
  const pathname = usePathname();
  const [inApp, setInApp] = useState(false);
  const [show, setShow] = useState(false);
  const [fading, setFading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Visiting the sign-in page resets the schedule, so each sign-in starts fresh
  // with the opening flurry.
  useEffect(() => {
    if (pathname?.startsWith("/login")) {
      try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
    }
  }, [pathname]);

  // Latch on once we're actually inside the app (a staff screen).
  useEffect(() => {
    if (!inApp && isStaff(pathname)) setInApp(true);
  }, [pathname, inApp]);

  // Drive the on/off schedule from a fixed session anchor, so reloads stay in
  // phase (snow at 0, 20, 40 min... from the session start) instead of restarting.
  useEffect(() => {
    if (!inApp) return;
    const m = new Date().getMonth(); // 0 = January
    const winter = m === 11 || m === 0 || m === 1; // Dec, Jan, Feb
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (!winter || reduce) return;

    let t0 = 0;
    try { t0 = Number(sessionStorage.getItem(KEY) || 0); } catch { /* ignore */ }
    if (!t0) { t0 = Date.now(); try { sessionStorage.setItem(KEY, String(t0)); } catch { /* ignore */ } }

    const tick = () => {
      const t = (Date.now() - t0) % CYCLE_MS; // position within the current 20-min cycle
      if (t < BURST_MS - FADE_MS) {            // snowing
        setShow(true); setFading(false);
        timer.current = setTimeout(tick, BURST_MS - FADE_MS - t);
      } else if (t < BURST_MS) {               // fading out at the end of the burst
        setShow(true); setFading(true);
        timer.current = setTimeout(tick, BURST_MS - t);
      } else {                                  // quiet until the next cycle
        setShow(false); setFading(false);
        timer.current = setTimeout(tick, CYCLE_MS - t);
      }
    };
    tick();
    return () => { if (timer.current) clearTimeout(timer.current); };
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
