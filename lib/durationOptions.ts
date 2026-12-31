// A service set to 60 minutes can also be booked at 90, so a client (or staff)
// may choose a longer session without the clinic having to keep a duplicate
// service. Every 60-minute one-to-one service gets the option automatically,
// now and in future, so there is nothing to configure per service.
//
// Group sessions (fixed, staff-scheduled slots with seats) keep their single
// length, and so does any service that isn't exactly 60 minutes. The rule is
// purely length-based, which is why it's a tiny pure helper shared by the
// booking UI and the booking APIs.

export const EXTENDED_FROM = 60; // services at this length...
export const EXTENDED_TO = 90; // ...also offer this length

type DurType = { durationMin: number; capacity?: number | null };

/** The session lengths (minutes) a service can be booked at, default first. */
export function durationChoices(type: DurType): number[] {
  const capacity = type.capacity ?? 1;
  if (capacity > 1) return [type.durationMin]; // group session: fixed length
  if (type.durationMin === EXTENDED_FROM) return [EXTENDED_FROM, EXTENDED_TO];
  return [type.durationMin];
}

/** True when the client/staff may pick between lengths for this service. */
export function hasDurationChoice(type: DurType): boolean {
  return durationChoices(type).length > 1;
}

/** Coerce a requested length to one the service allows, else its default. */
export function resolveDuration(type: DurType, requested: unknown): number {
  const n = Number(requested);
  const choices = durationChoices(type);
  return Number.isFinite(n) && choices.includes(n) ? n : type.durationMin;
}
