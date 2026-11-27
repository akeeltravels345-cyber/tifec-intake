"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ICD10, ICD10_ALIASES, ICD10_CATEGORIES, type Icd10Code } from "@/lib/icd10";

// Built-in selectable codes (ranges/categories like F10–F19 aren't a single diagnosis).
const BUILTIN = ICD10.filter((c) => !c.range);
const flat = (s: string) => s.toLowerCase().replace(/[\s.]/g, "");

// code -> the acronyms/short names that point at it (reverse of ICD10_ALIASES).
const ALIASES_FOR = new Map<string, string[]>();
for (const [alias, codes] of Object.entries(ICD10_ALIASES)) {
  for (const code of codes) ALIASES_FOR.set(code, [...(ALIASES_FOR.get(code) ?? []), alias]);
}

// Does a string look like an ICD-10 code (vs. a plain-English search)?
const looksLikeCode = (s: string) => /^[A-Za-z][0-9]/.test(s.trim());

// Rank a code against the query: exact code, code prefix, description prefix,
// then any substring — by code or by description, so "Major" and "F32" both work.
function search(q: string, exclude: Set<string>, pickable: Icd10Code[]): Icd10Code[] {
  const query = q.trim().toLowerCase();
  const qc = flat(query);
  const scored = pickable.filter((c) => !exclude.has(c.code)).map((c) => {
    const codeN = flat(c.code);
    const desc = c.description.toLowerCase();
    let score = 0;
    const aliases = ALIASES_FOR.get(c.code) ?? [];
    if (!query) score = 1;
    else if (codeN === qc) score = 100;
    else if (aliases.includes(query)) score = 95; // exact acronym, e.g. "ptsd"
    else if (qc && codeN.startsWith(qc)) score = 90;
    else if (aliases.some((a) => a.startsWith(query))) score = 85;
    else if (desc.startsWith(query)) score = 80;
    else if (desc.includes(query)) score = 60;
    else if (qc.length >= 2 && codeN.includes(qc)) score = 50;
    return { c, score };
  }).filter((x) => x.score > 0);
  scored.sort((a, b) => b.score - a.score || a.c.code.localeCompare(b.c.code));
  return scored.slice(0, query ? 12 : 200).map((x) => x.c);
}

/** Type-ahead + browse picker for ICD-10 diagnoses. Search by description
 *  ("Major…") or by code ("F32…"); pick several; each shows as a chip. If a
 *  diagnosis isn't in the list, add it to the system from here. */
export default function Icd10Picker({ value, onChange }: { value: string[]; onChange: (codes: string[]) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Custom (practice-added) diagnoses, loaded once and merged with the built-ins.
  const [custom, setCustom] = useState<Icd10Code[]>([]);
  useEffect(() => {
    let live = true;
    fetch("/api/billing/diagnoses")
      .then((r) => (r.ok ? r.json() : { diagnoses: [] }))
      .then((d) => { if (live && Array.isArray(d.diagnoses)) setCustom(d.diagnoses.map((x: Icd10Code) => ({ code: x.code, description: x.description, category: x.category }))); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const pickable = useMemo(() => {
    const seen = new Set(BUILTIN.map((c) => flat(c.code)));
    const extra = custom.filter((c) => !seen.has(flat(c.code)));
    return [...BUILTIN, ...extra];
  }, [custom]);
  const byCode = useMemo(() => new Map(pickable.map((c) => [c.code, c] as const)), [pickable]);

  const selected = value;
  const excludeSet = useMemo(() => new Set(selected), [selected]);
  const results = useMemo(() => search(q, excludeSet, pickable), [q, excludeSet, pickable]);

  const add = (code: string) => {
    if (!selected.includes(code)) onChange([...selected, code]);
    setQ(""); setActive(0);
    inputRef.current?.focus();
  };
  const remove = (code: string) => onChange(selected.filter((c) => c !== code));

  // ---- Add-a-new-diagnosis mini-form ----
  const [adding, setAdding] = useState(false);
  const [nCode, setNCode] = useState("");
  const [nDesc, setNDesc] = useState("");
  const [nCat, setNCat] = useState<string>(ICD10_CATEGORIES[0]);
  const [addErr, setAddErr] = useState("");
  const [addBusy, setAddBusy] = useState(false);

  const openAdd = () => {
    const t = q.trim();
    setNCode(looksLikeCode(t) ? t.toUpperCase() : "");
    setNDesc(!looksLikeCode(t) ? t : "");
    setNCat(ICD10_CATEGORIES[0]);
    setAddErr(""); setAdding(true); setOpen(false);
  };
  const cancelAdd = () => { setAdding(false); setAddErr(""); };

  async function submitAdd() {
    const code = nCode.trim().toUpperCase();
    const description = nDesc.trim();
    if (!code || !description) { setAddErr("Enter both a code and a description."); return; }
    setAddBusy(true); setAddErr("");
    try {
      const res = await fetch("/api/billing/diagnoses", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, description, category: nCat }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setAddErr(data.error || "Could not add the diagnosis."); setAddBusy(false); return; }
      const added: Icd10Code = data.added;
      setCustom((prev) => (prev.some((c) => flat(c.code) === flat(added.code)) ? prev : [...prev, { code: added.code, description: added.description, category: added.category }]));
      setAdding(false); setQ("");
      if (!selected.includes(added.code)) onChange([...selected, added.code]);
      inputRef.current?.focus();
    } catch { setAddErr("Could not reach the server."); }
    finally { setAddBusy(false); }
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (results[active]) add(results[active].code); else if (q.trim()) openAdd(); }
    else if (e.key === "Escape") { setOpen(false); }
    else if (e.key === "Backspace" && !q && selected.length) { remove(selected[selected.length - 1]); }
  };

  return (
    <div className="icd">
      {selected.length > 0 && (
        <div className="icd-chips">
          {selected.map((code) => {
            const c = byCode.get(code);
            return (
              <span className="icd-chip" key={code}>
                <span className="icd-chip-code">{code}</span>
                <span className="icd-chip-desc">{c ? c.description : "Unknown code"}</span>
                <button type="button" aria-label={`Remove ${code}`} onClick={() => remove(code)}>×</button>
              </span>
            );
          })}
        </div>
      )}

      <div className="icd-box">
        <span className="icd-ic" aria-hidden="true">⌕</span>
        <input
          ref={inputRef}
          className="icd-input"
          type="text"
          placeholder={selected.length ? "Add another diagnosis…" : "Search a diagnosis — type a name or code (e.g. Major, or F32)"}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
          onFocus={() => setOpen(true)}
          onBlur={() => { blurTimer.current = setTimeout(() => setOpen(false), 120); }}
          onKeyDown={onKey}
          role="combobox" aria-expanded={open} aria-autocomplete="list"
        />
        {q && <button type="button" className="icd-clear" onClick={() => { setQ(""); inputRef.current?.focus(); }} aria-label="Clear search">×</button>}

        {open && !adding && (
          <div className="icd-menu" onMouseDown={() => { if (blurTimer.current) clearTimeout(blurTimer.current); }}>
            {results.length === 0 ? (
              <div className="icd-empty">
                No diagnosis matches “{q}”.
                <button type="button" className="icd-addnew" onMouseDown={(e) => e.preventDefault()} onClick={openAdd}>＋ Add “{q.trim()}” as a new diagnosis</button>
              </div>
            ) : (
              <>
                {results.map((c, i) => (
                  <button
                    type="button" key={c.code}
                    className={`icd-opt ${i === active ? "on" : ""}`}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => add(c.code)}
                  >
                    <span className="icd-opt-code">{c.code}</span>
                    <span className="icd-opt-desc">{c.description}</span>
                    <span className="icd-opt-cat">{c.category}</span>
                  </button>
                ))}
                <button type="button" className="icd-addnew in-list" onMouseDown={(e) => e.preventDefault()} onClick={openAdd}>＋ Can’t find it? Add a new diagnosis</button>
              </>
            )}
          </div>
        )}
      </div>

      {adding && (
        <div className="icd-addform">
          <div className="icd-addhead">Add a diagnosis to the system</div>
          <div className="icd-addrow">
            <label className="icd-addlab">
              <span>ICD-10 code</span>
              <input className="icd-addin code" value={nCode} onChange={(e) => setNCode(e.target.value.toUpperCase())} placeholder="e.g. F43.10" autoFocus />
            </label>
            <label className="icd-addlab grow">
              <span>Description</span>
              <input className="icd-addin" value={nDesc} onChange={(e) => setNDesc(e.target.value)} placeholder="e.g. Post-traumatic stress disorder" />
            </label>
          </div>
          <label className="icd-addlab">
            <span>Category</span>
            <select className="icd-addin" value={nCat} onChange={(e) => setNCat(e.target.value)}>
              {ICD10_CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
              <option value="Other / Custom">Other / Custom</option>
            </select>
          </label>
          {addErr && <p className="icd-err">{addErr}</p>}
          <div className="icd-addbtns">
            <button type="button" className="icd-addsave" onClick={submitAdd} disabled={addBusy}>{addBusy ? "Adding…" : "Add diagnosis"}</button>
            <button type="button" className="icd-addcancel" onClick={cancelAdd} disabled={addBusy}>Cancel</button>
          </div>
          <p className="icd-addnote">It joins the list for everyone and can be attached to any client. Use the correct ICD-10 code — it prints on the CMS-1500 (box 21).</p>
        </div>
      )}

      <p className="icd-hint">{selected.length} diagnosis code{selected.length === 1 ? "" : "s"} attached · search by name or code, or scroll the list. Up to 12 for a claim.</p>
    </div>
  );
}
