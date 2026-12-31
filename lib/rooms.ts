// =============================================================================
// Rooms — the practice's physical spaces, and who may use them when.
//
// The practice has four spaces. Three are clinician offices (each normally used
// by its owner); the fourth is a shared upstairs multi-purpose room. Rather than
// book rooms separately, occupancy is DERIVED from the schedule: an in-person
// appointment uses its clinician's own office unless a different room was chosen
// for it. That keeps a single source of truth (the calendar) and means a room is
// "free for someone else" exactly when its owner has no in-person session then.
//
// Design notes:
//  - No new DB column. A non-default room choice is stored on the appointment as
//    a reserved `_room` answer (same pattern as `_mkt_*` / `_partner_*`).
//  - Dr. O'Connor's room is private: it is never offered to others, even when he
//    is free. Dr. Latty's and Mrs. Hamilton's rooms open up to others (chiefly
//    Dr. O'Connor) whenever their owner has no in-person session. The upstairs
//    room is shared by anyone when free (PEERS, summer camp, training, overflow).
// =============================================================================
import type { Appointment } from "@/lib/scheduling";

export interface Room {
  id: string;
  name: string;
  short: string;
  ownerId: string | null;   // the clinician whose office this is; null = shared
  shareable: boolean;       // when the owner is free, may others use it?
  note?: string;
}

// The reserved answer key that pins an appointment to a specific room.
export const ROOM_ANSWER_KEY = "_room";

export const ROOMS: Room[] = [
  { id: "oconnor",  name: "Dr. O'Connor's Room",    short: "O'Connor", ownerId: "shion-oconnor",  shareable: false, note: "Dr. O'Connor's office — kept for him." },
  { id: "latty",    name: "Dr. Latty's Room",       short: "Latty",    ownerId: "joan-latty",     shareable: true,  note: "Dr. Latty's office — open to others when she has no in-person session." },
  { id: "hamilton", name: "Mrs. Hamilton's Room",   short: "Hamilton", ownerId: "sofia-hamilton", shareable: true,  note: "Mrs. Hamilton's office — open to others when she has no in-person session." },
  { id: "upstairs", name: "Upstairs Multi-Purpose", short: "Upstairs", ownerId: null,             shareable: true,  note: "Shared space — PEERS, summer camp, training, and overflow." },
];

export const getRoom = (id: string | null | undefined): Room | undefined =>
  id ? ROOMS.find((r) => r.id === id) : undefined;

/** The office a clinician owns, if any (Dr. O'Connor, Dr. Latty, Mrs. Hamilton). */
export const ownerRoomOf = (clinicianId: string): Room | undefined =>
  ROOMS.find((r) => r.ownerId === clinicianId);

type AnswerLike = { questionId: string; value: string };

/** The explicit `_room` choice stored on an appointment, if it names a real room. */
export function explicitRoomId(appt: { answers?: AnswerLike[] | null }): string | null {
  const a = (appt.answers || []).find((x) => x.questionId === ROOM_ANSWER_KEY);
  const id = a?.value?.trim();
  return id && getRoom(id) ? id : null;
}

/** Which room an in-person appointment occupies: the explicit choice, else the
 *  clinician's own office. Returns null for anything that uses no room (virtual,
 *  cancelled, a block) OR for an in-person visit whose clinician has no office
 *  and no room was chosen — the latter is surfaced separately as "needs a room". */
export function roomIdForAppointment(appt: Appointment): string | null {
  if (appt.kind !== "appointment" || appt.status === "cancelled" || appt.mode === "virtual") return null;
  const explicit = explicitRoomId(appt);
  if (explicit) return explicit;
  const own = ownerRoomOf(appt.clinicianId);
  return own ? own.id : null;
}

const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) =>
  aStart < bEnd && bStart < aEnd;

export interface RoomUse {
  apptId: string;
  clinicianId: string;
  clientName: string;
  startAt: string;
  endAt: string;
  borrowed: boolean; // using a room that isn't this clinician's own office
}

export interface RoomStatus {
  room: Room;
  uses: RoomUse[];       // occupying appointments in the window, time-ordered
  freeForOwner: boolean; // owner has nothing booked here in the window
  openToOthers: boolean; // free AND shareable — someone else may take it
}

/** Each room's occupancy within [windowStart, windowEnd), plus who may use it. */
export function roomStatuses(appts: Appointment[], windowStart: string, windowEnd: string): RoomStatus[] {
  const placed = appts
    .map((a) => ({ a, roomId: roomIdForAppointment(a) }))
    .filter((x) => x.roomId && overlaps(x.a.startAt, x.a.endAt, windowStart, windowEnd));
  return ROOMS.map((room) => {
    const uses: RoomUse[] = placed
      .filter((x) => x.roomId === room.id)
      .map((x) => ({
        apptId: x.a.id, clinicianId: x.a.clinicianId, clientName: x.a.clientName,
        startAt: x.a.startAt, endAt: x.a.endAt,
        borrowed: room.ownerId != null && x.a.clinicianId !== room.ownerId,
      }))
      .sort((p, q) => p.startAt.localeCompare(q.startAt));
    const freeForOwner = uses.length === 0;
    return { room, uses, freeForOwner, openToOthers: freeForOwner && room.shareable };
  });
}

/** In-person visits that couldn't be placed in any room (the clinician has no
 *  office and no room was chosen). These need a room assigned. */
export function unassignedInPerson(appts: Appointment[], windowStart: string, windowEnd: string): Appointment[] {
  return appts.filter((a) =>
    a.kind === "appointment" && a.status !== "cancelled" && a.mode !== "virtual"
    && overlaps(a.startAt, a.endAt, windowStart, windowEnd)
    && roomIdForAppointment(a) === null);
}
