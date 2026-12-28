// =============================================================================
// HSA "Request for the Chief Medical Officer to Refer a Patient outside the
// CIHSA" form, filled pixel-exact. Government form: the printed output must be a
// literal copy, no deviation in color, alignment or font. So we do NOT recreate
// it. We load the ORIGINAL blank PDF (public/forms/hsa-referral.pdf) untouched as
// the page and stamp only our typed data over it in a neutral font at fixed
// coordinates. The form's own artwork, lines, fonts and colour are the original
// file, byte for byte; only the DATA is ours. (Same approach as lib/cms1500Pdf.)
//
// US Letter, 612x792 pt. Coordinates below are baseline (x, yTop) in points from
// the TOP-LEFT (as measured off the template), converted to PDF's bottom-left on
// draw. Measured with pymupdf word boxes; see scheduling/authorization notes.
// =============================================================================
import fs from "fs";
import path from "path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const PAGE_H = 792;
const BLACK = rgb(0, 0, 0);
const DATA_SIZE = 10; // typed-data size; the form's own type is untouched

// --- Checkbox tick positions (baseline x, yTop) ---------------------------
const CHECK = {
  local: { x: 37.5, y: 167 },
  overseas: { x: 370.5, y: 167 },
  urgencyStat: { x: 218, y: 418 },
  urgencyUrgent: { x: 274.5, y: 418 },
  urgencySemi: { x: 354, y: 418 },
  urgencyAsap: { x: 468.5, y: 418 },
  ambWheelchair: { x: 233.5, y: 452 },
  ambNurse: { x: 335.5, y: 452 },
  ambUnassisted: { x: 448.5, y: 452 },
  devCrutches: { x: 291.5, y: 469 },
  devOxygen: { x: 362.5, y: 469 },
  refInpatient: { x: 209, y: 487 },
  refOutpatient: { x: 346, y: 487 },
  finHsa: { x: 133, y: 580 },
  finGovt: { x: 191.5, y: 580 },
  finHealthIns: { x: 360.5, y: 580 },
  finSelf: { x: 438.5, y: 580 },
  finFinAid: { x: 482.5, y: 580 },
} as const;

// --- Free-text field positions (baseline x, yTop, max chars before truncating) -
const FIELD = {
  name: { x: 72, y: 196, max: 46 },
  dob: { x: 393, y: 196, max: 22 },
  docketNo: { x: 95, y: 223.5, max: 22 },
  idNo: { x: 268, y: 223.5, max: 18 },
  groupNo: { x: 430, y: 223.5, max: 18 },
  address: { x: 85, y: 251, max: 70 },
  phoneHome: { x: 72, y: 279, max: 18 },
  phoneCell: { x: 216, y: 279, max: 22 },
  phoneWork: { x: 400, y: 279, max: 18 },
  nokName: { x: 100, y: 307, max: 24 },
  nokPhone: { x: 285, y: 307, max: 16 },
  diagnosis: { x: 92, y: 334, max: 74 },
  reasonOverseas: { x: 165, y: 362, max: 68 },
  serviceRequired: { x: 123, y: 390, max: 72 },
  referringPhysician: { x: 40, y: 531, max: 44 },
} as const;

// The form's two pre-printed rules sit at yTop 533.1: Referring Physician
// x36->180 (left) and Date of Referral x345->504 (right). We add a clinician
// signature line in the GAP between them, centred, on the same baseline, so all
// three rules line up. Name is printed centred under the middle line; the date
// is printed centred on the right rule. (Left rule stays blank for a hand sig.)
const SIG_LINE = { x0: 205, x1: 320, y: 533.1 }; // centre 262.5, in the 180->345 gap
const SIG_CX = (SIG_LINE.x0 + SIG_LINE.x1) / 2;  // clinician name centres here
const DATE_CX = (345.1 + 504.1) / 2;             // 424.6 — centre of the right rule
const SIG_NAME_Y = 545;                          // name baseline, just under the line
const DATE_Y = 531;                              // date baseline, just above the rule

export type Urgency = "stat" | "urgent" | "semi" | "asap" | null;
export type Ambulating = "wheelchair" | "nurse" | "unassisted" | null;
export type ReferredFor = "inpatient" | "outpatient" | null;
export type FinancialStatus = "hsa" | "govt" | "healthIns" | "self" | "finAid" | null;

/** Everything the referral form needs. Patient fields come from the client hub,
 *  diagnosis from intake, provider fields from config; this type is the seam. */
export interface ReferralData {
  local: boolean; // true = LOCAL referral (our case), false = OVERSEAS
  name?: string;
  dob?: string;
  docketNo?: string;
  idNo?: string; // CINICO member id
  groupNo?: string;
  address?: string;
  phoneHome?: string;
  phoneCell?: string;
  phoneWork?: string;
  nokName?: string;
  nokPhone?: string;
  diagnosis?: string;
  reasonOverseas?: string; // "N/A" for local
  serviceRequired?: string;
  urgency?: Urgency;
  ambulating?: Ambulating;
  devicesCrutches?: boolean;
  devicesOxygen?: boolean;
  referredFor?: ReferredFor;
  referringPhysician?: string; // signature line — left blank for a hand signature
  signerName?: string;         // treating clinician's name, printed under the label
  dateOfReferral?: string;
  financialStatus?: FinancialStatus;
}

let cachedTpl: Uint8Array | null = null;
function templateBytes(): Uint8Array {
  if (!cachedTpl) cachedTpl = new Uint8Array(fs.readFileSync(path.join(process.cwd(), "public", "forms", "hsa-referral.pdf")));
  return cachedTpl;
}

/** Build a print-ready, pixel-exact HSA referral PDF. Generated "completed but
 *  unsigned" per HSA instructions: the Referring Physician signature and the
 *  "For Official Use Only" block are left for hand/HSA completion. */
export async function referralPdf(d: ReferralData): Promise<Uint8Array> {
  const doc = await PDFDocument.load(templateBytes());
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.getPage(0);

  const text = (val: string | undefined, f: { x: number; y: number; max: number }, size = DATA_SIZE) => {
    if (!val) return;
    const s = val.length > f.max ? val.slice(0, f.max) : val;
    page.drawText(s, { x: f.x, y: PAGE_H - f.y, size, font, color: BLACK });
  };
  const tick = (on: boolean | undefined, c: { x: number; y: number }) => {
    if (!on) return;
    page.drawText("X", { x: c.x, y: PAGE_H - c.y, size: 11, font, color: BLACK });
  };
  // Draw a value centred horizontally on cx (used for the names/dates that sit on
  // a printed rule, so they read as centred on the line rather than left-hung).
  const textCentered = (val: string | undefined, cx: number, yTop: number, size = DATA_SIZE, max = 40) => {
    if (!val) return;
    const s = val.length > max ? val.slice(0, max) : val;
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: cx - w / 2, y: PAGE_H - yTop, size, font, color: BLACK });
  };

  tick(d.local, CHECK.local);
  tick(!d.local, CHECK.overseas);

  text(d.name, FIELD.name);
  text(d.dob, FIELD.dob);
  text(d.docketNo, FIELD.docketNo);
  text(d.idNo, FIELD.idNo);
  text(d.groupNo, FIELD.groupNo);
  text(d.address, FIELD.address);
  text(d.phoneHome, FIELD.phoneHome);
  text(d.phoneCell, FIELD.phoneCell);
  text(d.phoneWork, FIELD.phoneWork);
  text(d.nokName, FIELD.nokName);
  text(d.nokPhone, FIELD.nokPhone);
  text(d.diagnosis, FIELD.diagnosis);
  text(d.reasonOverseas, FIELD.reasonOverseas);
  text(d.serviceRequired, FIELD.serviceRequired);

  tick(d.urgency === "stat", CHECK.urgencyStat);
  tick(d.urgency === "urgent", CHECK.urgencyUrgent);
  tick(d.urgency === "semi", CHECK.urgencySemi);
  tick(d.urgency === "asap", CHECK.urgencyAsap);

  tick(d.ambulating === "wheelchair", CHECK.ambWheelchair);
  tick(d.ambulating === "nurse", CHECK.ambNurse);
  tick(d.ambulating === "unassisted", CHECK.ambUnassisted);
  tick(d.devicesCrutches, CHECK.devCrutches);
  tick(d.devicesOxygen, CHECK.devOxygen);

  tick(d.referredFor === "inpatient", CHECK.refInpatient);
  tick(d.referredFor === "outpatient", CHECK.refOutpatient);

  text(d.referringPhysician, FIELD.referringPhysician);
  // Clinician signature line in the middle gap, on the same baseline as the two
  // printed rules; clinician name centred under it, date centred on the right rule.
  page.drawLine({ start: { x: SIG_LINE.x0, y: PAGE_H - SIG_LINE.y }, end: { x: SIG_LINE.x1, y: PAGE_H - SIG_LINE.y }, thickness: 0.7, color: BLACK });
  textCentered(d.signerName, SIG_CX, SIG_NAME_Y, 8.5);
  textCentered(d.dateOfReferral, DATE_CX, DATE_Y);

  tick(d.financialStatus === "hsa", CHECK.finHsa);
  tick(d.financialStatus === "govt", CHECK.finGovt);
  tick(d.financialStatus === "healthIns", CHECK.finHealthIns);
  tick(d.financialStatus === "self", CHECK.finSelf);
  tick(d.financialStatus === "finAid", CHECK.finFinAid);

  return doc.save();
}
