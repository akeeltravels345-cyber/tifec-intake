// =============================================================================
// PEERS program helpers (pure, client-safe — no server-only imports).
//
// PEERS social-skills groups run at three age bands. The younger two are for
// MINORS (a parent/guardian registers the child and completes the forms); the
// Young Adult band (18+) registers as an adult, for themselves.
//
// The "adult band" test MUST mirror peersDsm5() in lib/intakeRouting.ts so the
// age-appropriate DSM-5 screener and the "needs a guardian" decision never
// disagree: both treat "Young Adult" / "15+" as the adult group.
// =============================================================================

export function isPeersService(name: string): boolean {
  return /\bpeers\b/i.test(name || "");
}

/** The adult PEERS band (Young Adult / 15+): registers for themselves. */
export function isAdultPeersService(name: string): boolean {
  return /young\s*adult|15\s*\+/i.test(name || "");
}

/** A PEERS band for minors (Primary 6-10, High/Middle School 11-15): a
 *  parent/guardian registers the child and completes the intake. */
export function isMinorPeersService(name: string): boolean {
  return isPeersService(name) && !isAdultPeersService(name);
}

/** Does this person run PEERS groups (so they manage PEERS enrollment)? True
 *  when the PEERS intake is among their forms — i.e. Sofia. Managers who oversee
 *  the whole practice also get access; that is decided alongside this at the
 *  call site (seesAll || runsPeers). */
export function runsPeers(c: { forms?: readonly string[] } | null | undefined): boolean {
  return !!c?.forms?.includes("peers-intake");
}

/** A PEERS program is a PEERS group type with more than one seat. */
export function isPeersProgram(t: { name?: string; capacity?: number } | null | undefined): boolean {
  return !!t && isPeersService(t.name || "") && (t.capacity || 1) > 1;
}
