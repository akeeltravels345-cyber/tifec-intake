"use client";

import { useState } from "react";
import type { ReferralData } from "@/lib/authorizations/referralPdf";

type Props = { clientId: string; authId: string; initial: ReferralData; updatedAt: string };

const LBL: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 600, color: "var(--muted)", margin: "0 0 3px" };
const INP: React.CSSProperties = { width: "100%", padding: "7px 9px", border: "1px solid var(--line)", borderRadius: 7, font: "400 14px 'Open Sans'", color: "var(--ink)", background: "var(--card)", boxSizing: "border-box" };
const grid: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 18 };

export default function AuthorizationEditor({ clientId, authId, initial, updatedAt }: Props) {
  const [d, setD] = useState<ReferralData>(initial);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(updatedAt);
  const [dirty, setDirty] = useState(false);

  const set = <K extends keyof ReferralData>(k: K, v: ReferralData[K]) => { setD((p) => ({ ...p, [k]: v })); setDirty(true); };

  async function save(): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/authorizations/${authId}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ referral: d }),
      });
      if (!res.ok) { alert("Could not save. Please try again."); return false; }
      const j = await res.json();
      if (j.updatedAt) setSavedAt(j.updatedAt);
      setDirty(false);
      return true;
    } finally { setSaving(false); }
  }

  async function saveAndPrint() {
    if (dirty && !(await save())) return;
    window.open(`/api/billing/clients/${clientId}/authorizations/${authId}/pdf`, "_blank", "noopener,noreferrer");
  }

  // Called as plain functions (not <Jsx/>) so the inputs don't remount and lose
  // focus on every keystroke.
  const text = (label: string, k: keyof ReferralData, opts?: { wide?: boolean; placeholder?: string }) => (
    <div key={k} style={{ gridColumn: opts?.wide ? "1 / -1" : undefined }}>
      <label style={LBL}>{label}</label>
      <input style={INP} value={String(d[k] ?? "")} placeholder={opts?.placeholder} onChange={(e) => set(k, e.target.value as ReferralData[typeof k])} />
    </div>
  );
  const select = (label: string, k: keyof ReferralData, options: [string, string][]) => (
    <div key={k}>
      <label style={LBL}>{label}</label>
      <select style={INP} value={String(d[k] ?? "")} onChange={(e) => set(k, (e.target.value || null) as ReferralData[typeof k])}>
        {options.map(([v, lab]) => <option key={v} value={v}>{lab}</option>)}
      </select>
    </div>
  );
  const head = (t: string) => <h3 style={{ gridColumn: "1 / -1", margin: "4px 0 0", fontSize: 13, fontWeight: 700, letterSpacing: ".02em", color: "var(--ink)" }}>{t}</h3>;

  return (
    <div style={{ maxWidth: 820 }}>
      <div style={grid}>
        {head("Referral type")}
        <div>
          <label style={LBL}>Local or overseas</label>
          <select style={INP} value={d.local ? "local" : "overseas"} onChange={(e) => set("local", e.target.value === "local")}>
            <option value="local">Local</option>
            <option value="overseas">Overseas</option>
          </select>
        </div>
      </div>

      <div style={grid}>
        {head("Patient")}
        {text("Name", "name")}
        {text("Date of birth", "dob", { placeholder: "DD/MM/YYYY" })}
        {text("Address", "address", { wide: true })}
        {text("Phone (home)", "phoneHome")}
        {text("Phone (cell)", "phoneCell")}
        {text("Phone (work)", "phoneWork")}
        <div />
        {text("Next of kin", "nokName")}
        {text("Next of kin phone", "nokPhone")}
      </div>

      <div style={grid}>
        {head("CINICO identifiers")}
        {text("Docket No", "docketNo")}
        {text("ID No (member ID)", "idNo")}
        {text("Group No", "groupNo")}
      </div>

      <div style={grid}>
        {head("Clinical")}
        {text("Diagnosis", "diagnosis", { wide: true })}
        {text("Service required", "serviceRequired", { wide: true })}
        {text("Reason referred overseas", "reasonOverseas", { wide: true, placeholder: "N/A for local" })}
        {select("Degree of urgency", "urgency", [["", "— none —"], ["stat", "STAT"], ["urgent", "Urgent"], ["semi", "Semi-urgent"], ["asap", "ASAP"]])}
        {select("Referred for", "referredFor", [["", "— none —"], ["outpatient", "Outpatient investigations"], ["inpatient", "Inpatient investigations"]])}
        {select("Patient ambulating by", "ambulating", [["", "— none —"], ["unassisted", "Unassisted"], ["wheelchair", "Wheelchair"], ["nurse", "Nurse escort"]])}
        <div style={{ display: "flex", gap: 16, alignItems: "flex-end", paddingBottom: 6 }}>
          <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={!!d.devicesCrutches} onChange={(e) => set("devicesCrutches", e.target.checked)} /> Crutches
          </label>
          <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={!!d.devicesOxygen} onChange={(e) => set("devicesOxygen", e.target.checked)} /> Oxygen
          </label>
        </div>
      </div>

      <div style={grid}>
        {head("Referral footer")}
        {text("Clinician name (printed under the signature line; the line itself stays blank to sign)", "signerName", { wide: true })}
        {text("Date of referral", "dateOfReferral", { placeholder: "DD/MM/YYYY" })}
        {select("Financial status", "financialStatus", [["hsa", "H.S.A."], ["govt", "Govt. Employee / Dependant"], ["healthIns", "Health Ins."], ["self", "Self"], ["finAid", "Financial Aid"], ["", "— none —"]])}
      </div>

      <div style={{ display: "flex", gap: 12, alignItems: "center", borderTop: "1px solid var(--line)", paddingTop: 16 }}>
        <button onClick={save} disabled={saving || !dirty} style={{ font: "600 14px 'Open Sans'", padding: "9px 16px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)", cursor: dirty ? "pointer" : "default", opacity: dirty ? 1 : 0.55 }}>
          {saving ? "Saving…" : dirty ? "Save draft" : "Saved"}
        </button>
        <button onClick={saveAndPrint} disabled={saving} style={{ font: "600 14px 'Open Sans'", padding: "9px 16px", borderRadius: 8, border: "1px solid var(--teal, #319a9f)", background: "var(--teal, #319a9f)", color: "#fff", cursor: "pointer" }}>
          Save &amp; print / save PDF
        </button>
        <span style={{ fontSize: 12, color: "var(--muted)", marginLeft: "auto" }}>
          {dirty ? "Unsaved changes" : savedAt ? `Saved ${new Date(savedAt).toLocaleString()}` : ""}
        </span>
      </div>
    </div>
  );
}
