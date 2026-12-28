"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

// Staff-only screens. Snow never shows on client-facing intake / booking / login,
// so it can't distract someone filling out a form or paying.
const STAFF = ["/today", "/dashboard", "/billing", "/schedule", "/scheduling", "/team", "/notes", "/admin", "/account", "/m", "/waitlist"];

type Flake = { left: number; size: number; dur: number; delay: number; drift: number; op: number };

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
    return Array.from({ length: 50 }, () => ({
      left: r(0, 100), size: r(2, 5.5), dur: r(7, 15), delay: -r(0, 15), drift: r(-45, 45), op: r(0.35, 0.7),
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
            width: `${f.size}px`,
            height: `${f.size}px`,
            animationDuration: `${f.dur}s`,
            animationDelay: `${f.delay}s`,
            ["--drift" as string]: `${f.drift}px`,
            ["--o" as string]: f.op,
          } as React.CSSProperties}
        />
      ))}
    </div>
  );
}
