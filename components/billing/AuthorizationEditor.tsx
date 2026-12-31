"use client";

import { useState } from "react";
import type { ReferralData } from "@/lib/authorizations/referralPdf";
import type { ROIData } from "@/lib/authorizations/roiPdf";
import type { AuthFormData } from "@/lib/authorizations/authFormPdf";
import { AUTH_SECTIONS } from "@/lib/authorizations/authFormLayout";

type Props = {
  clientId: string;
  authId: string;
  initialReferral: ReferralData;
  initialRoi: ROIData;
  initialAuthForm: AuthFormData;
  updatedAt: string;
  emailEnabled?: boolean;
};

const LBL: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 600, color: "var(--muted)", margin: "0 0 3px" };
const INP: React.CSSProperties = { width: "100%", padding: "7px 9px", border: "1px solid var(--line)", borderRadius: 7, font: "400 14px 'Open Sans'", color: "var(--ink)", background: "var(--card)", boxSizing: "border-box" };
const grid: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 18 };
const chk: React.CSSProperties = { fontSize: 13, display: "flex", gap: 7, alignItems: "center" };

export default function AuthorizationEditor({ clientId, authId, initialReferral, initialRoi, initialAuthForm, updatedAt, emailEnabled = false }: Props) {
  const [tab, setTab] = useState<"referral" | "roi" | "auth">("referral");
  const [d, setD] = useState<ReferralData>(initialReferral);
  const [r, setR] = useState<ROIData>(initialRoi);
  const [af, setAf] = useState<AuthFormData>({ checks: initialAuthForm?.checks ?? {}, fields: initialAuthForm?.fields ?? {} });
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(updatedAt);
  const [dirty, setDirty] = useState(false);
  // HSA send panel: a review-before-send step (recipient + editable cover note).
  const [send, setSend] = useState<null | { to: string; subject: string; message: string; attachments: string[] }>(null);
  const [sending, setSending] = useState(false);
  const [sendMsg, setSendMsg] = useState("");

  const set = <K extends keyof ReferralData>(k: K, v: ReferralData[K]) => { setD((p) => ({ ...p, [k]: v })); setDirty(true); };
  const setRoi = <K extends keyof ROIData>(k: K, v: ROIData[K]) => { setR((p) => ({ ...p, [k]: v })); setDirty(true); };
  const setCheck = (id: string, on: boolean) => { setAf((p) => ({ ...p, checks: { ...p.checks, [id]: on } })); setDirty(true); };
  const setField = (id: string, v: string) => { setAf((p) => ({ ...p, fields: { ...p.fields, [id]: v } })); setDirty(true); };

  async function save(): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/authorizations/${authId}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ referral: d, roi: r, authForm: af }),
      });
      if (!res.ok) { alert("Could not save. Please try again."); return false; }
      const j = await res.json();
      if (j.updatedAt) setSavedAt(j.updatedAt);
      setDirty(false);
      return true;
    } finally { setSaving(false); }
  }

  async function saveAndPrint(which: "pdf" | "roi-pdf" | "authform-pdf") {
    if (dirty && !(await save())) return;
    window.open(`/api/billing/clients/${clientId}/authorizations/${authId}/${which}`, "_blank", "noopener,noreferrer");
  }

  // Save first, then open the HSA review panel with the default recipient + note.
  async function openSend() {
    if (dirty && !(await save())) return;
    setSendMsg("");
    const res = await fetch(`/api/billing/clients/${clientId}/authorizations/${authId}/email`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.ok) { setSendMsg(j.error || "Could not prepare the email."); setSend({ to: "", subject: "", message: "", attachments: [] }); return; }
    setSend({ to: j.to || "", subject: j.subject || "", message: j.message || "", attachments: j.attachments || [] });
  }

  async function doSend() {
    if (!send) return;
    setSending(true); setSendMsg("");
    try {
      const res = await fetch(`/api/billing/clients/${clientId}/authorizations/${authId}/email`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: send.subject, message: send.message }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) { setSendMsg(j.error || "Could not send."); return; }
      setSendMsg(`Sent to ${j.to}. The packet is saved in the client's Documents.`);
      setSend(null);
    } finally { setSending(false); }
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
  // ROI text / checkbox helpers
  const rtext = (label: string, k: keyof ROIData, opts?: { wide?: boolean; placeholder?: string }) => (
    <div key={k} style={{ gridColumn: opts?.wide ? "1 / -1" : undefined }}>
      <label style={LBL}>{label}</label>
      <input style={INP} value={String(r[k] ?? "")} placeholder={opts?.placeholder} onChange={(e) => setRoi(k, e.target.value as ROIData[typeof k])} />
    </div>
  );
  const rcheck = (label: string, k: keyof ROIData) => (
    <label key={k} style={chk}>
      <input type="checkbox" checked={!!r[k]} onChange={(e) => setRoi(k, e.target.checked as ROIData[typeof k])} /> {label}
    </label>
  );
  const head = (t: string) => <h3 style={{ gridColumn: "1 / -1", margin: "4px 0 0", fontSize: 13, fontWeight: 700, letterSpacing: ".02em", color: "var(--ink)" }}>{t}</h3>;

  // Render the data-driven HSA Authorization form from the layout sections.
  const authInput: React.CSSProperties = { ...INP, padding: "5px 8px", fontSize: 13 };
  const tabBtn = (id: "referral" | "roi" | "auth", label: string) => (
    <button onClick={() => setTab(id)} style={{
      font: "600 14px 'Open Sans'", padding: "8px 16px", borderRadius: "8px 8px 0 0", cursor: "pointer",
      border: "1px solid var(--line)", borderBottom: tab === id ? "2px solid var(--teal, #319a9f)" : "1px solid var(--line)",
      background: tab === id ? "var(--card)" : "transparent", color: tab === id ? "var(--ink)" : "var(--muted)",
    }}>{label}</button>
  );

  return (
    <div style={{ maxWidth: 820 }}>
      <div style={{ display: "flex", gap: 6, marginBottom: 16 }}>
        {tabBtn("referral", "HSA Referral")}
        {tabBtn("roi", "Release of Information")}
        {tabBtn("auth", "HSA Authorization")}
      </div>

      {tab === "referral" ? (
        <>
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
        </>
      ) : tab === "roi" ? (
        <>
          <div style={grid}>
            {head("Client")}
            {rtext("Client name (last, first)", "clientName", { wide: true })}
            {rtext("I (client or legal guardian)", "authorizingName", { wide: true })}
          </div>

          <div style={grid}>
            {head("Authorization")}
            {rtext("Authorize (specific individual / clinic)", "authorizedParty")}
            {rtext("At (clinic, specific individual)", "atLocation")}
            <div style={{ gridColumn: "1 / -1" }}>
              <label style={LBL}>Direction (The Institute for Essential Care Ltd to…)</label>
              <select style={INP} value={r.direction ?? ""} onChange={(e) => setRoi("direction", (e.target.value || null) as ROIData["direction"])}>
                <option value="">— none —</option>
                <option value="exchange">Exchange with</option>
                <option value="release">Release only to</option>
                <option value="obtain">Obtain only from</option>
              </select>
            </div>
          </div>

          <div style={grid}>
            {head("Recipient / other party")}
            {rtext("Specific individual, Program, Clinic", "otherIndividual")}
            {rtext("Relationship to client", "relationship")}
            {rtext("Address", "otherAddress")}
            {rtext("Apt. #", "otherApt")}
            {rtext("City", "otherCity")}
            {rtext("Zip Code", "otherZip")}
            {rtext("Phone number", "otherPhone")}
            {rtext("Email address", "otherEmail")}
          </div>

          <div style={grid}>
            {head("Information to be disclosed")}
            <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              {rcheck("Treatment Summary", "discTreatmentSummary")}
              {rcheck("Psychological Evaluation", "discPsychEval")}
              {rcheck("Medical Records", "discMedicalRecords")}
              {rcheck("Educational Records", "discEducationalRecords")}
              {rcheck("All Relevant Information", "discAllRelevant")}
              {rcheck("Emergency Contact", "discEmergencyContact")}
            </div>
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, alignItems: "flex-end" }}>
              <div style={{ paddingBottom: 8 }}>{rcheck("Other", "discOther")}</div>
              {rtext("Other (describe)", "discOtherText")}
            </div>
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, alignItems: "flex-end" }}>
              <div style={{ paddingBottom: 8 }}>{rcheck("Historical/Current Drug or Alcohol Use", "discSubstanceUse")}</div>
              {rtext("Client initial (required for substance use)", "substanceInitial")}
            </div>
          </div>

          {r.discSubstanceUse && (
            <div style={grid}>
              {head("Substance-use detail")}
              {rtext("TIFEC individual authorized to disclose", "tifecDiscloser", { wide: true })}
              {rtext("Non-TIFEC individual receiving information", "nonTifecReceiver", { wide: true })}
              {rtext("Substance use information to be disclosed (describe)", "substanceDescribed", { wide: true })}
            </div>
          )}

          <div style={grid}>
            {head("Purpose (information to be used for)")}
            <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              {rcheck("Treatment Planning", "purTreatmentPlanning")}
              {rcheck("Coordination of Services", "purCoordination")}
              {rcheck("Psychological Evaluation", "purPsychEval")}
              {rcheck("Emergency Contact", "purEmergencyContact")}
              {rcheck("Provide information or reports to interested parties", "purReportsToParties")}
            </div>
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, alignItems: "flex-end" }}>
              <div style={{ paddingBottom: 8 }}>{rcheck("Other", "purOther")}</div>
              {rtext("Other (describe)", "purOtherText")}
            </div>
          </div>

          <div style={grid}>
            {head("Expiry & signatory")}
            {rtext("Consent expires on", "expiry", { placeholder: "blank = 1 year from signing" })}
            <div />
            {rtext("Printed name (client or legal guardian)", "signPrintedName")}
            {rtext("Date of birth", "signDob", { placeholder: "DD/MM/YYYY" })}
            {rtext("Phone number", "signPhone")}
          </div>
        </>
      ) : (
        <div>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>
            Every box and line on the 3-page HSA Authorization form is editable here. Identity and the Summary Report are prefilled; tick the clinical sections and complete the rest, then print. The printout is an exact copy of the government form with your entries on it.
          </p>
          {AUTH_SECTIONS.map((sec) => (
            <div key={sec.title} style={{ marginBottom: 18 }}>
              <h3 style={{ margin: "0 0 8px", fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>{sec.title}</h3>
              {sec.checks && sec.checks.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "7px 16px", marginBottom: sec.fields?.length ? 10 : 0 }}>
                  {sec.checks.map((c) => (
                    <label key={c.id} style={{ fontSize: 12.5, display: "flex", gap: 6, alignItems: "center", flex: "0 0 auto" }}>
                      <input type="checkbox" checked={!!af.checks[c.id]} onChange={(e) => setCheck(c.id, e.target.checked)} /> {c.label}
                    </label>
                  ))}
                </div>
              )}
              {sec.fields && sec.fields.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  {sec.fields.map((f) => (
                    <div key={f.id} style={{ gridColumn: f.multiline ? "1 / -1" : undefined }}>
                      <label style={{ ...LBL, fontSize: 11 }}>{f.label}</label>
                      {f.multiline ? (
                        <textarea style={{ ...authInput, minHeight: 54, resize: "vertical" }} value={String(af.fields[f.id] ?? "")} onChange={(e) => setField(f.id, e.target.value)} />
                      ) : (
                        <input style={authInput} value={String(af.fields[f.id] ?? "")} onChange={(e) => setField(f.id, e.target.value)} />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "flex", gap: 12, alignItems: "center", borderTop: "1px solid var(--line)", paddingTop: 16 }}>
        <button onClick={save} disabled={saving || !dirty} style={{ font: "600 14px 'Open Sans'", padding: "9px 16px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)", cursor: dirty ? "pointer" : "default", opacity: dirty ? 1 : 0.55 }}>
          {saving ? "Saving…" : dirty ? "Save draft" : "Saved"}
        </button>
        <button onClick={() => saveAndPrint(tab === "referral" ? "pdf" : tab === "roi" ? "roi-pdf" : "authform-pdf")} disabled={saving} style={{ font: "600 14px 'Open Sans'", padding: "9px 16px", borderRadius: 8, border: "1px solid var(--teal, #319a9f)", background: "var(--teal, #319a9f)", color: "#fff", cursor: "pointer" }}>
          Save &amp; print {tab === "referral" ? "referral" : tab === "roi" ? "ROI" : "authorization"}
        </button>
        {emailEnabled && (
          <button onClick={openSend} disabled={saving || sending} style={{ font: "600 14px 'Open Sans'", padding: "9px 16px", borderRadius: 8, border: "1px solid var(--teal-deep, #27787c)", background: "var(--card)", color: "var(--teal-deep, #27787c)", cursor: "pointer" }}>
            Email all 3 to HSA…
          </button>
        )}
        <span style={{ fontSize: 12, color: "var(--muted)", marginLeft: "auto" }}>
          {dirty ? "Unsaved changes" : savedAt ? `Saved ${new Date(savedAt).toLocaleString()}` : ""}
        </span>
      </div>

      {sendMsg && !send && (
        <p style={{ margin: "12px 0 0", fontSize: 13, color: sendMsg.startsWith("Sent") ? "var(--teal-deep, #27787c)" : "#b4532f", fontWeight: 600 }}>{sendMsg}</p>
      )}

      {send && (
        <div style={{ marginTop: 16, border: "1px solid var(--line)", borderRadius: 12, padding: 16, background: "var(--card)" }}>
          <h3 style={{ margin: "0 0 10px", fontSize: 14, fontWeight: 700 }}>Email authorization packet to HSA</h3>
          <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--muted)" }}>
            Attaches all three PDFs — HSA Referral, Release of Information, and the 3-page Authorization — and files a copy in the client&rsquo;s Documents. Review the note below before sending.
          </p>
          <div style={{ marginBottom: 10 }}>
            <label style={LBL}>To</label>
            <input style={{ ...INP, background: "var(--bg, #f7f7f5)" }} value={send.to} readOnly />
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={LBL}>Subject</label>
            <input style={INP} value={send.subject} onChange={(e) => setSend({ ...send, subject: e.target.value })} />
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={LBL}>Attachments</label>
            <div style={{ fontSize: 13, color: "var(--ink)" }}>{send.attachments.join(" · ")}</div>
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={LBL}>Message</label>
            <textarea style={{ ...INP, minHeight: 150, resize: "vertical", fontFamily: "inherit" }} value={send.message} onChange={(e) => setSend({ ...send, message: e.target.value })} />
          </div>
          {sendMsg && <p style={{ margin: "0 0 10px", fontSize: 13, color: "#b4532f", fontWeight: 600 }}>{sendMsg}</p>}
          <div style={{ display: "flex", gap: 10 }}>
            <button onClick={doSend} disabled={sending || !send.to} style={{ font: "600 14px 'Open Sans'", padding: "9px 18px", borderRadius: 8, border: "1px solid var(--teal-deep, #27787c)", background: "var(--teal-deep, #27787c)", color: "#fff", cursor: send.to ? "pointer" : "default", opacity: send.to ? 1 : 0.5 }}>
              {sending ? "Sending…" : "Send packet to HSA"}
            </button>
            <button onClick={() => { setSend(null); setSendMsg(""); }} disabled={sending} style={{ font: "600 14px 'Open Sans'", padding: "9px 18px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)", cursor: "pointer" }}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
