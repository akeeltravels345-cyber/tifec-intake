"use client";

import { useState, useRef } from "react";

interface ClinicianOpt { id: string; name: string; credentials?: string }

// Public referral form. Posts multipart/form-data to /api/refer. Light, warm and
// self-contained (explicit colours, no theme vars) so it renders identically for
// an outside referrer regardless of their device theme.
export default function ReferralPortalForm({ practiceName, clinicians }: { practiceName: string; clinicians: ClinicianOpt[] }) {
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    setFiles(picked.slice(0, 5));
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const form = e.currentTarget;
    const fd = new FormData(form);
    // Replace the raw file input's entries with our capped, state-held list.
    fd.delete("files");
    for (const f of files) fd.append("files", f);
    setStatus("sending");
    try {
      const res = await fetch("/api/refer", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error || "Something went wrong. Please try again."); setStatus("error"); return; }
      setStatus("done");
    } catch {
      setError("Could not reach the server. Please check your connection and try again.");
      setStatus("error");
    }
  }

  if (status === "done") {
    return (
      <main style={S.page}>
        <div style={S.card}>
          <div style={{ fontSize: 44, lineHeight: 1 }}>✓</div>
          <h1 style={S.h1}>Referral received</h1>
          <p style={S.lead}>
            Thank you. Your referral has been sent securely to {practiceName}. Our team will review it and be in touch. You can close this page.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main style={S.page}>
      <form style={S.card} onSubmit={onSubmit}>
        <h1 style={S.h1}>Refer a patient</h1>
        <p style={S.lead}>
          Use this form to refer a patient to {practiceName}. Your details and any documents you attach are sent securely. Fields marked * are required.
        </p>

        {/* Honeypot — hidden from real users; bots that fill it are dropped. */}
        <input type="text" name="company" tabIndex={-1} autoComplete="off" aria-hidden="true"
          style={{ position: "absolute", left: "-9999px", width: 1, height: 1, opacity: 0 }} />

        <h2 style={S.h2}>Your details (the referrer)</h2>
        <div style={S.grid}>
          <Field label="Your name *"><input name="referrerName" required style={S.input} /></Field>
          <Field label="Organisation / practice"><input name="referrerOrg" style={S.input} /></Field>
          <Field label="Your email *"><input name="referrerEmail" type="email" required style={S.input} /></Field>
          <Field label="Your phone"><input name="referrerPhone" style={S.input} /></Field>
        </div>

        <h2 style={S.h2}>Patient details</h2>
        <div style={S.grid}>
          <Field label="First name *"><input name="patientFirst" required style={S.input} /></Field>
          <Field label="Last name *"><input name="patientLast" required style={S.input} /></Field>
          <Field label="Date of birth"><input name="patientDob" type="date" style={S.input} /></Field>
          <Field label="Patient phone"><input name="patientPhone" style={S.input} /></Field>
          <Field label="Patient email"><input name="patientEmail" type="email" style={S.input} /></Field>
          <Field label="Insurer"><input name="patientInsurer" placeholder="e.g. CINICO" style={S.input} /></Field>
          <Field label="Insurance / member ID"><input name="patientMemberId" style={S.input} /></Field>
        </div>

        <h2 style={S.h2}>Reason for referral</h2>
        <Field label="What is the patient being referred for?">
          <textarea name="reason" rows={4} style={{ ...S.input, resize: "vertical" }} placeholder="Presenting concern, diagnosis, or services requested" />
        </Field>

        {clinicians.length > 0 && (
          <Field label="Refer to a specific clinician (optional)">
            <select name="requestedClinicianId" style={S.input} defaultValue="">
              <option value="">No preference — the practice will assign</option>
              {clinicians.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.credentials ? `, ${c.credentials}` : ""}</option>
              ))}
            </select>
          </Field>
        )}

        <Field label="Anything else we should know? (optional)">
          <textarea name="notes" rows={3} style={{ ...S.input, resize: "vertical" }} />
        </Field>

        <h2 style={S.h2}>Attachments</h2>
        <p style={{ ...S.hint, marginTop: 0 }}>Attach the referral letter or any supporting documents. PDF, JPG, PNG or Word, up to 5 files, 10 MB each.</p>
        <input ref={fileRef} type="file" name="files" multiple accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,application/pdf,image/jpeg,image/png" onChange={onPickFiles} style={{ fontSize: 14 }} />
        {files.length > 0 && (
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 13, color: "#44506a" }}>
            {files.map((f, i) => <li key={i}>{f.name} <span style={{ color: "#8a93a6" }}>({(f.size / 1024 / 1024).toFixed(1)} MB)</span></li>)}
          </ul>
        )}

        {error && <div style={S.error}>{error}</div>}

        <button type="submit" disabled={status === "sending"} style={{ ...S.submit, opacity: status === "sending" ? 0.6 : 1 }}>
          {status === "sending" ? "Sending…" : "Submit referral"}
        </button>
        <p style={S.fine}>Submitting sends this information securely to {practiceName}. Please do not use this form for emergencies.</p>
      </form>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "block" }}>
      <span style={S.labelText}>{label}</span>
      {children}
    </label>
  );
}

const S: Record<string, React.CSSProperties> = {
  page: { minHeight: "100vh", background: "#f4f1ec", padding: "32px 16px", display: "flex", justifyContent: "center", fontFamily: "'Open Sans', system-ui, sans-serif", color: "#2b3242" },
  card: { width: "100%", maxWidth: 680, background: "#fff", borderRadius: 16, padding: "32px 30px", boxShadow: "0 2px 24px rgba(40,50,70,0.08)", border: "1px solid #ece7df" },
  h1: { fontFamily: "'Newsreader', Georgia, serif", fontSize: 30, fontWeight: 600, margin: "0 0 6px", color: "#1e2636" },
  h2: { fontSize: 15, fontWeight: 700, margin: "26px 0 10px", color: "#27787c", letterSpacing: 0.2 },
  lead: { fontSize: 14.5, lineHeight: 1.55, color: "#4a5468", margin: "0 0 4px" },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px 16px" },
  labelText: { display: "block", fontSize: 12.5, fontWeight: 600, color: "#5a6478", margin: "0 0 4px" },
  input: { width: "100%", boxSizing: "border-box", padding: "9px 11px", borderRadius: 9, border: "1px solid #d4cfc5", fontSize: 14, background: "#fcfbf9", color: "#2b3242", fontFamily: "inherit" },
  hint: { fontSize: 13, color: "#6b7488", margin: "0 0 8px" },
  error: { marginTop: 16, padding: "10px 13px", borderRadius: 9, background: "#fdeceb", border: "1px solid #f3c6c2", color: "#a8362e", fontSize: 13.5 },
  submit: { marginTop: 22, width: "100%", padding: "13px", borderRadius: 11, border: "none", background: "#27787c", color: "#fff", font: "700 15px 'Open Sans', sans-serif", cursor: "pointer" },
  fine: { fontSize: 12, color: "#8a93a6", margin: "12px 0 0", textAlign: "center" },
};
