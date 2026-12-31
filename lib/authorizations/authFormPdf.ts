// =============================================================================
// HSA 3-page Authorization form — pixel-exact overlay engine. Loads the cleaned
// ORIGINAL blank PDF untouched and stamps only typed data + X ticks on top, at
// the coordinates declared in authFormLayout.ts. Government form: no artwork,
// lines, colour or font of the original are changed. Generated unsigned for a
// hand signature, per HSA instructions.
// =============================================================================
import fs from "fs";
import path from "path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { ALL_CHECKS, ALL_FIELDS, BAKED_DEFAULT_TICKS, MRN_ON_PAGES, type FieldDef } from "./authFormLayout";

const PAGE_H = 792;
const BLACK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);
const DATA_SIZE = 9;

/** Flat record: a boolean per checkbox id and a string per field id, both keyed
 *  by the ids in authFormLayout. Prefill and the editor both speak this shape. */
export interface AuthFormData {
  checks: Record<string, boolean>;
  fields: Record<string, string>;
}

let cachedTpl: Uint8Array | null = null;
function templateBytes(): Uint8Array {
  if (!cachedTpl) cachedTpl = new Uint8Array(fs.readFileSync(path.join(process.cwd(), "public", "forms", "hsa-authorization.pdf")));
  return cachedTpl;
}

export async function authFormPdf(d: AuthFormData): Promise<Uint8Array> {
  const doc = await PDFDocument.load(templateBytes());
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const checks = d.checks ?? {};
  const fields = d.fields ?? {};

  const drawText = (pageIdx: number, s: string, x: number, yTop: number, size = DATA_SIZE) => {
    const p = pages[pageIdx];
    if (!p || !s) return;
    p.drawText(s, { x, y: PAGE_H - yTop, size, font, color: BLACK });
  };
  const drawX = (pageIdx: number, x: number, yTop: number) => {
    const p = pages[pageIdx];
    if (!p) return;
    p.drawText("X", { x: x + 1.1, y: PAGE_H - (yTop + 8.3), size: 9.5, font, color: BLACK });
  };
  const whitePatch = (pageIdx: number, x: number, yTop: number) => {
    // cover just the tick inside a box glyph (inset ~1.3pt) to keep the outline
    const p = pages[pageIdx];
    if (!p) return;
    p.drawRectangle({ x: x + 1.4, y: PAGE_H - (yTop + 8.4), width: 6.4, height: 7, color: WHITE });
  };

  // Checkboxes. Baked-default ticks invert: show unless cleared (then patch out).
  for (const c of ALL_CHECKS) {
    const on = !!checks[c.id];
    if (c.id in BAKED_DEFAULT_TICKS) {
      if (!on) whitePatch(c.page, c.x, c.y);
    } else if (on) {
      drawX(c.page, c.x, c.y);
    }
  }

  // Text fields (single or multi-line).
  const textWidth = (s: string, size: number) => font.widthOfTextAtSize(s, size);
  const wrapTo = (s: string, size: number, maxW: number, maxLines: number): string[] => {
    const out: string[] = [];
    for (const para of s.split("\n")) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        const t = line ? line + " " + word : word;
        if (textWidth(t, size) > maxW && line) { out.push(line); line = word; }
        else line = t;
        if (out.length >= maxLines) break;
      }
      if (line && out.length < maxLines) out.push(line);
      if (out.length >= maxLines) break;
    }
    return out.slice(0, maxLines);
  };
  const place = (f: FieldDef) => {
    const v = fields[f.id];
    if (!v) return;
    const size = f.size ?? DATA_SIZE;
    if (f.multiline && f.multiline > 1) {
      const lines = wrapTo(v, size, f.w, f.multiline);
      lines.forEach((ln, i) => drawText(f.page, ln, f.x + 1, f.y + 7.5 + i * 10.3, size));
    } else {
      let s = v;
      while (s.length > 1 && textWidth(s, size) > f.w) s = s.slice(0, -1);
      drawText(f.page, s, f.x + 1, f.y + 7.5, size);
    }
  };
  for (const f of ALL_FIELDS) place(f);

  // MRN repeats at the top of pages 2 and 3.
  const mrn = fields["mrn"];
  if (mrn) for (const m of MRN_ON_PAGES) drawText(m.page, mrn, m.x + 1, m.y + 7.5);

  return doc.save();
}
