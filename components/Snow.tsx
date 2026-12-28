"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

// Staff-only screens. Snow never shows on client-facing intake / booking / login,
// so it can't distract someone filling out a form or paying.
const STAFF = ["/today", "/dashboard", "/billing", "/schedule", "/scheduling", "/team", "/notes", "/admin", "/account", "/m", "/waitlist"];

type Flake = { glyph: string; left: number; size: number; dur: number; delay: number; drift: number; spin: number; op: number };

// Text-presentation snowflake glyphs (monochrome, so our colour applies — the
// \uFE0E on the first stops Apple rendering it as a blue emoji).
const GLYPHS = ["\u2744\uFE0E", "\u2745", "\u2746"];

/** A faint, festive snow overlay. Shows only in winter (Dec-Feb), only on staff
 *  screens, and never when the device asks for reduced motion. Pure CSS motion
 *  (no canvas / animation loop), pointer-events: none, so it costs almost nothing
 *  and never blocks a click. Disappears on its own when winter ends. */
export default function Snow() {
  const pathname = usePathname();
  const [ok, setOk] = useState(false); // mounted AND winter AND motion allowed

  useEffect(() => {
    const m = new Date().getMonth(); // 0 = January
    const winter = m === 11 || m === 0 || m === 1; // Dec, Jan, Feb
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    setOk(winter && !reduce);
  }, []);

  const flakes = useMemo<Flake[]>(() => {
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    return Array.from({ length: 46 }, () => ({
      glyph: GLYPHS[Math.floor(Math.random() * GLYPHS.length)],
      left: r(0, 100), size: r(8, 17), dur: r(8, 16), delay: -r(0, 16), drift: r(-55, 55),
      spin: r(-320, 320), op: r(0.3, 0.6),
    }));
  }, []);

  const onStaff = !!pathname && STAFF.some((s) => pathname === s || pathname.startsWith(s + "/"));
  if (!ok || !onStaff) return null;

  return (
    <div className="xsnow" aria-hidden="true">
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
