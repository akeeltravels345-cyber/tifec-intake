// =============================================================================
// TIFEC "Release of Information and Authorization to Disclose Protected Health
// Information" (ROI). Unlike the HSA government forms, this is TIFEC's OWN form,
// so there is no original-PDF-byte requirement: we reconstruct it cleanly in
// pdf-lib from the exact wording of the Word source, carrying the Institute for
// Essential Care letterhead. The clinician prefills what we hold (client identity)
// and completes the rest on screen; the PDF is generated from the SAVED record.
//
// US Letter, 612x792 pt. A top-origin y-cursor flows down the page and spills to
// a second page when it runs low, so the form always fits whatever is typed.
// =============================================================================
import fs from "fs";
import path from "path";
import { PDFDocument, PDFPage, PDFFont, StandardFonts, rgb } from "pdf-lib";

const PAGE_W = 612;
const PAGE_H = 792;
const ML = 54;              // left margin
const MR = 558;             // right edge (612 - 54)
const CONTENT_W = MR - ML;  // 504
const BLACK = rgb(0, 0, 0);
const MUTED = rgb(0.33, 0.33, 0.33);
const BOTTOM = 56;          // start a new page when the cursor passes (792 - this)

export type ROIDirection = "exchange" | "release" | "obtain" | null;

/** Everything the ROI needs. Identity fields prefill from the client hub; the
 *  release direction, recipient, items, purpose and signatures are completed by
 *  the clinician/client. Signature lines print blank for a hand signature. */
export interface ROIData {
  clientName?: string;       // last, first
  authorizingName?: string;  // "I (client or legal guardian), ___"
  authorizedParty?: string;  // "authorize ___"
  atLocation?: string;       // "at ___ (Clinic, Specific Individual)"
  direction?: ROIDirection;  // exchange with / release only to / obtain only from
  // Recipient / other party
  otherIndividual?: string;  // Specific individual, Program, Clinic
  relationship?: string;     // Relationship to client
  otherAddress?: string;
  otherApt?: string;
  otherCity?: string;
  otherZip?: string;
  otherPhone?: string;
  otherEmail?: string;
  // Information to be disclosed
  discTreatmentSummary?: boolean;
  discPsychEval?: boolean;
  discMedicalRecords?: boolean;
  discEducationalRecords?: boolean;
  discAllRelevant?: boolean;
  discEmergencyContact?: boolean;
  discOther?: boolean;
  discOtherText?: string;
  discSubstanceUse?: boolean;
  substanceInitial?: string;
  // Substance-use detail (only relevant when discSubstanceUse)
  tifecDiscloser?: string;
  nonTifecReceiver?: string;
  substanceDescribed?: string;
  // Purpose
  purTreatmentPlanning?: boolean;
  purCoordination?: boolean;
  purPsychEval?: boolean;
  purEmergencyContact?: boolean;
  purReportsToParties?: boolean;
  purOther?: boolean;
  purOtherText?: string;
  // Expiry + signature identity (signatures themselves are hand-signed)
  expiry?: string;
  signPrintedName?: string;
  signDob?: string;
  signPhone?: string;
}

let cachedLogo: Uint8Array | null = null;
function logoBytes(): Uint8Array {
  if (!cachedLogo) cachedLogo = new Uint8Array(fs.readFileSync(path.join(process.cwd(), "public", "forms", "tifec-logo.png")));
  return cachedLogo;
}

interface Ctx {
  doc: PDFDocument;
  page: PDFPage;
  font: PDFFont;
  bold: PDFFont;
  y: number; // distance from the TOP of the page
}

export async function roiPdf(d: ROIData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([PAGE_W, PAGE_H]);
  const ctx: Ctx = { doc, page, font, bold, y: 46 };

  // --- Primitives -----------------------------------------------------------
  const yb = (top: number) => PAGE_H - top; // top-origin -> pdf-lib bottom-origin

  const ensure = (need: number) => {
    if (ctx.y + need > PAGE_H - BOTTOM) {
      ctx.page = doc.addPage([PAGE_W, PAGE_H]);
      ctx.y = 54;
    }
  };

  const draw = (s: string, x: number, topY: number, size: number, f = ctx.font, color = BLACK) =>
    ctx.page.drawText(s, { x, y: yb(topY), size, font: f, color });

  const wrap = (s: string, f: PDFFont, size: number, maxW: number): string[] => {
    const words = s.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const w of words) {
      const test = line ? line + " " + w : w;
      if (f.widthOfTextAtSize(test, size) > maxW && line) { lines.push(line); line = w; }
      else line = test;
    }
    if (line) lines.push(line);
    return lines;
  };

  // A paragraph of body text, wrapped to the content width.
  const para = (s: string, opts?: { size?: number; bold?: boolean; gap?: number; lead?: number }) => {
    const size = opts?.size ?? 10;
    const f = opts?.bold ? ctx.bold : ctx.font;
    const lead = opts?.lead ?? size + 3;
    for (const ln of wrap(s, f, size, CONTENT_W)) {
      ensure(lead);
      draw(ln, ML, ctx.y + size, size, f);
      ctx.y += lead;
    }
    ctx.y += opts?.gap ?? 0;
  };

  // A checkbox with a label; returns the x where the label ends (for inline fills).
  const box = (checked: boolean | undefined, label: string, x: number, topY: number, size = 10): number => {
    const s = 9;
    ctx.page.drawRectangle({ x, y: yb(topY + 1.5), width: s, height: s, borderWidth: 0.9, borderColor: BLACK });
    if (checked) {
      ctx.page.drawLine({ start: { x: x + 1.4, y: yb(topY + 1) }, end: { x: x + s - 1.4, y: yb(topY - s + 2.5) }, thickness: 1, color: BLACK });
      ctx.page.drawLine({ start: { x: x + 1.4, y: yb(topY - s + 2.5) }, end: { x: x + s - 1.4, y: yb(topY - 1) }, thickness: 1, color: BLACK });
    }
    if (label) draw(label, x + s + 5, topY, size);
    return x + s + 5 + ctx.font.widthOfTextAtSize(label, size);
  };

  // A fill-in rule with a value sitting on it and a small caption underneath.
  const fieldLine = (x: number, w: number, value: string | undefined, caption: string, topY: number) => {
    if (value) draw(value, x + 2, topY - 1.5, 10);
    ctx.page.drawLine({ start: { x, y: yb(topY + 2) }, end: { x: x + w, y: yb(topY + 2) }, thickness: 0.7, color: BLACK });
    if (caption) draw(caption, x, topY + 11, 7.5, ctx.font, MUTED);
  };

  // --- Letterhead -----------------------------------------------------------
  const logo = await doc.embedPng(logoBytes());
  const lw = 150, lh = (logo.height / logo.width) * lw;
  ctx.page.drawImage(logo, { x: (PAGE_W - lw) / 2, y: yb(ctx.y + lh), width: lw, height: lh });
  ctx.y += lh + 6;
  for (const line of ["59 Maclendon Dr · P.O. Box 515 GT · George Town, Grand Cayman · Cayman Islands KY1-1106"]) {
    const w = ctx.font.widthOfTextAtSize(line, 8);
    draw(line, (PAGE_W - w) / 2, ctx.y + 8, 8, ctx.font, MUTED);
    ctx.y += 14;
  }
  ctx.y += 4;
  for (const t of ["RELEASE OF INFORMATION AND AUTHORIZATION", "TO DISCLOSE PROTECTED HEALTH INFORMATION"]) {
    const w = ctx.bold.widthOfTextAtSize(t, 11.5);
    draw(t, (PAGE_W - w) / 2, ctx.y + 11.5, 11.5, ctx.bold);
    ctx.y += 15;
  }
  ctx.y += 10;

  // --- Client + authorization sentence --------------------------------------
  ensure(26);
  draw("Client Name (last, first)", ML, ctx.y + 10, 10);
  fieldLine(ML + 135, CONTENT_W - 135, d.clientName, "", ctx.y + 10);
  ctx.y += 28;

  ensure(26);
  draw("I (client or legal guardian),", ML, ctx.y + 10, 10);
  fieldLine(ML + 142, 190, d.authorizingName, "", ctx.y + 10);
  draw("the undersigned,", ML + 142 + 196, ctx.y + 10, 10);
  ctx.y += 24;

  ensure(30);
  draw("authorize", ML, ctx.y + 10, 10);
  fieldLine(ML + 52, 170, d.authorizedParty, "", ctx.y + 10);
  draw("at", ML + 52 + 176, ctx.y + 10, 10);
  fieldLine(ML + 52 + 176 + 16, CONTENT_W - (52 + 176 + 16), d.atLocation, "(Clinic, Specific Individual)", ctx.y + 10);
  ctx.y += 30;

  para("The Institute for Essential Care Ltd to:", { bold: true, gap: 4 });

  ensure(18);
  let x = ML;
  x = box(d.direction === "exchange", "Exchange with", x, ctx.y + 9) + 22;
  x = box(d.direction === "release", "Release only to", x, ctx.y + 9) + 22;
  box(d.direction === "obtain", "Obtain only from", x, ctx.y + 9);
  ctx.y += 24;

  // --- Recipient details ----------------------------------------------------
  const half = (CONTENT_W - 24) / 2;
  ensure(30);
  fieldLine(ML, CONTENT_W - 150, d.otherIndividual, "Specific individual, Program, Clinic", ctx.y + 10);
  fieldLine(MR - 140, 140, d.relationship, "Relationship to client", ctx.y + 10);
  ctx.y += 32;
  ensure(30);
  fieldLine(ML, CONTENT_W - 90, d.otherAddress, "Address", ctx.y + 10);
  fieldLine(MR - 80, 80, d.otherApt, "Apt. #", ctx.y + 10);
  ctx.y += 32;
  ensure(30);
  fieldLine(ML, CONTENT_W - 150, d.otherCity, "City", ctx.y + 10);
  fieldLine(MR - 140, 140, d.otherZip, "Zip Code", ctx.y + 10);
  ctx.y += 32;
  ensure(30);
  fieldLine(ML, half, d.otherPhone, "Phone number", ctx.y + 10);
  fieldLine(ML + half + 24, half, d.otherEmail, "Email address", ctx.y + 10);
  ctx.y += 34;

  // --- Information to be disclosed ------------------------------------------
  para("The specific information to be disclosed is:", { bold: true, gap: 4 });
  const col2 = ML + CONTENT_W / 2;
  const discRow = (l?: boolean, lt = "", r?: boolean, rt = "") => {
    ensure(17);
    box(l, lt, ML, ctx.y + 9);
    if (rt) box(r, rt, col2, ctx.y + 9);
    ctx.y += 17;
  };
  discRow(d.discTreatmentSummary, "Treatment Summary", d.discPsychEval, "Psychological Evaluation");
  discRow(d.discMedicalRecords, "Medical Records", d.discEducationalRecords, "Educational Records");
  discRow(d.discAllRelevant, "All Relevant Information", d.discEmergencyContact, "Emergency Contact");
  ensure(17);
  const ox = box(d.discOther, "Other:", ML, ctx.y + 9) + 6;
  fieldLine(ox, MR - ox, d.discOtherText, "", ctx.y + 9);
  ctx.y += 18;
  ensure(17);
  const sx = box(d.discSubstanceUse, "Historical or Current Drug or Alcohol Use", ML, ctx.y + 9) + 6;
  fieldLine(sx, 60, d.substanceInitial, "", ctx.y + 9);
  draw("(client initial required)", sx + 66, ctx.y + 9, 9, ctx.font, MUTED);
  ctx.y += 22;

  para("If the information pertains to substance use or abuse, a specific individual must be named that is authorized to disclose and receive substance use information.", { size: 9, gap: 4 });
  ensure(26);
  draw("TIFEC individual authorized to disclose information:", ML, ctx.y + 10, 9.5);
  fieldLine(ML + 250, MR - (ML + 250), d.tifecDiscloser, "", ctx.y + 10);
  ctx.y += 22;
  ensure(26);
  draw("Non-TIFEC individual receiving information:", ML, ctx.y + 10, 9.5);
  fieldLine(ML + 222, MR - (ML + 222), d.nonTifecReceiver, "", ctx.y + 10);
  ctx.y += 22;
  ensure(26);
  draw("Substance use information disclosed must be explicitly described:", ML, ctx.y + 10, 9.5);
  ctx.y += 16;
  {
    const lines = wrap(d.substanceDescribed ?? "", ctx.font, 10, CONTENT_W);
    for (let i = 0; i < 3; i++) {
      ensure(18);
      if (lines[i]) draw(lines[i], ML + 2, ctx.y + 8.5, 10);
      ctx.page.drawLine({ start: { x: ML, y: yb(ctx.y + 10.5) }, end: { x: MR, y: yb(ctx.y + 10.5) }, thickness: 0.7, color: BLACK });
      ctx.y += 18;
    }
  }
  ctx.y += 8;

  // --- Purpose --------------------------------------------------------------
  para("I understand that the information disclosed is at my request and to be used for:", { bold: true, gap: 4 });
  const purRow = (l?: boolean, lt = "", r?: boolean, rt = "") => {
    ensure(17);
    box(l, lt, ML, ctx.y + 9);
    if (rt) box(r, rt, col2, ctx.y + 9);
    ctx.y += 17;
  };
  purRow(d.purTreatmentPlanning, "Treatment Planning", d.purCoordination, "Coordination of Services");
  purRow(d.purPsychEval, "Psychological Evaluation", d.purEmergencyContact, "Emergency Contact");
  purRow(d.purReportsToParties, "Provide information or reports to interested parties");
  ensure(17);
  const px = box(d.purOther, "Other:", ML, ctx.y + 9) + 6;
  fieldLine(px, MR - px, d.purOtherText, "", ctx.y + 9);
  ctx.y += 22;

  // --- Expiry + legal -------------------------------------------------------
  ensure(26);
  draw("This consent for release of information will expire on", ML, ctx.y + 10, 10);
  fieldLine(ML + 262, 120, d.expiry, "", ctx.y + 10);
  ctx.y += 16;
  para("or if no date given, one year from signature date.", { size: 10, gap: 8 });

  para("I understand that the information I am authorizing to be released is limited to the purposes and people/agencies stated above and that I may revoke this consent at any time in writing. I understand that treatment, payment, enrollment, or eligibility for benefits may not be conditioned on obtaining this authorization. I understand I am entitled to receive a copy of this authorization.", { size: 9, gap: 6 });
  para("I understand that if I am receiving substance abuse treatment, my substance use records are also protected and cannot be disclosed without written consent.", { size: 9, gap: 10 });

  // --- Signatures (lines print blank for a hand signature) ------------------
  const w3a = CONTENT_W - 150 - 120 - 24;
  ensure(30);
  fieldLine(ML, w3a, d.signPrintedName, "Client or legal guardian printed name", ctx.y + 12);
  fieldLine(ML + w3a + 12, 138, d.signDob, "Date of birth", ctx.y + 12);
  fieldLine(MR - 110, 110, d.signPhone, "Phone number", ctx.y + 12);
  ctx.y += 38;

  const sig2 = (caption: string) => {
    ensure(32);
    fieldLine(ML, CONTENT_W - 160, undefined, caption, ctx.y + 12);
    fieldLine(MR - 148, 148, undefined, "Date signed", ctx.y + 12);
    ctx.y += 36;
  };
  sig2("Client signature");
  sig2("Legal guardian signature");
  sig2("Staff signature");

  return doc.save();
}
