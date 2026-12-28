"use client";

import { useState, useRef, useEffect, Fragment } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import EmojiPicker from "@/components/EmojiPicker";
import type { ClientProfile } from "@/lib/clients";
import { deductibleSummary } from "@/lib/deductible";
import Icd10Section from "./Icd10Section";
import DeductiblePanel from "./DeductiblePanel";
import InsuranceOverview from "./InsuranceOverview";
import BenefitPanel, { type BenefitSummary } from "./BenefitPanel";
import type { LinkedIntake } from "@/lib/intakeLink";
import { referralStatus, chargeAfterReferral, addMonths, REFERRAL_MONTH_OPTIONS } from "@/lib/referral";
import DobInput from "./DobInput";
import Foldable from "./Foldable";
import BillNoteFlag from "./BillNoteFlag";
import { collapseUnits, codeSummary } from "@/lib/cptUnits";

const randId = () => Math.random().toString(36).slice(2, 10);

export interface Activity {
  id: string; date: string; clinician: string; codes: string[]; codeLabel: string;
  insurer: string; insurerId: string | null; total: number; copay: number; copayDue: number;
  stage: "self" | "logged" | "billed" | "paid" | "writeoff" | "writedown"; paidDate: string | null; billedDate: string | null;
  selfPayStatus?: "owing" | "waived" | "probono" | null; selfPayOwed?: number; insuranceCollected?: number | null;
  /** The biller's short note on an unbilled claim, so the clinician sees the status. */
  billNote?: string;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Friendly label for an email-history entry's kind.
const EMAIL_KIND_LABELS: Record<string, string> = {
  invoice: "Invoice", claim: "Claim", booking: "Booking", intake: "Intake",
  reminder: "Reminder", reschedule: "Reschedule", cancel: "Cancellation",
  waitlist: "Waitlist", birthday: "Birthday", portal: "Portal link", other: "Email",
};
const emailKindLabel = (k: string) => EMAIL_KIND_LABELS[k] || "Email";
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const fmtSize = (n?: number) => (!n ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const noteWhen = (iso: string) => { const d = iso.slice(0, 10); const t = iso.slice(11, 16); return t ? `${d} ${t}` : d; };
const monthNameOf = (iso: string) => { const [y, m] = iso.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" }); };
const longDateOf = (iso: string) => { try { return new Date(iso + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }); } catch { return iso; } };
const STAGE: Record<Activity["stage"], { label: string; cls: string }> = {
  self: { label: "Self-pay", cls: "self" },
  logged: { label: "To bill", cls: "logged" },
  billed: { label: "Awaiting payment", cls: "billed" },
  paid: { label: "Collected", cls: "paid" },
  writeoff: { label: "Write-off", cls: "paid" },
  writedown: { label: "Write-down", cls: "paid" },
};

/** The biller's short note on a date of service, editable inline from the client
 *  profile on ANY visit, whatever its status (to bill, awaiting, collected). It's
 *  the same note shown in the billing queue. Billers/owners edit it; everyone else
 *  sees it read-only (the ⚑ flag). Empty reads as a quiet "+ note". */
function DosNote({ note, canEdit, onSave }: { note: string; canEdit: boolean; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!canEdit) return note ? <BillNoteFlag note={note} /> : null;
  if (editing) {
    return (
      <input
        className="cd-dosnote-input ls-in"
        autoFocus
        maxLength={40}
        defaultValue={note}
        placeholder="Short note (max 40)…"
        onBlur={(e) => { const v = e.target.value.trim(); if (v !== note) onSave(v); setEditing(false); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") setEditing(false); }}
      />
    );
  }
  return (
    <button
      type="button"
      className={`cd-dosnote ${note ? "filled" : "empty"}`}
      onClick={() => setEditing(true)}
      title={note ? `${note} — click to edit. Clinicians see this note too.` : "Add a short note on this visit (e.g. why it isn't paid yet). Clinicians see it too."}
    >
      {note ? <><span aria-hidden="true">⚑</span> <span className="cd-dosnote-text">{note}</span></> : <span className="cd-dosnote-add">+ note</span>}
    </button>
  );
}

export default function ClientDetail({
  id, first, last, insurerId, profile, partner = null, seenBy, insurers, clinicians = [], activity, benefit = null, canEdit, canDelete = false, today = "", intakeForms = [], currentUserId = "", currentUserRole = "clinician", cptCodes = [], history = [],
}: {
  id: string; first: string; last: string; insurerId: string | null;
  profile: ClientProfile; partner?: { id: string; name: string } | null; seenBy: string[];
  insurers: { id: string; name: string; billStyle?: "claim" | "invoice" }[]; clinicians?: { id: string; name: string }[];
  activity: Activity[]; benefit?: BenefitSummary | null; canEdit: boolean; canDelete?: boolean; today?: string;
  intakeForms?: LinkedIntake[]; currentUserId?: string; currentUserRole?: string;
  cptCodes?: { code: string; description: string; fee: number }[];
  history?: { id: string; action: string; detail: string; at: string; byName: string }[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [confirmDel, setConfirmDel] = useState(false);
  const [delCharge, setDelCharge] = useState<string | null>(null);
  // Inline edit of a logged charge (fix a mistake).
  const [editCharge, setEditCharge] = useState<string | null>(null);
  const [ecDate, setEcDate] = useState("");
  const [ecTotal, setEcTotal] = useState("");
  const [ecInsurer, setEcInsurer] = useState("");
  const [ecCopay, setEcCopay] = useState("");
  const [ecDue, setEcDue] = useState("");
  const [ecStage, setEcStage] = useState<"tobill" | "awaiting" | "paid" | "writeoff" | "writedown">("awaiting");
  // For a write-off / write-down: the amount, and whether it's the collected cash
  // or the adjusted-off amount (the biller can enter either).
  const [ecAdjAmt, setEcAdjAmt] = useState("");
  const [ecAdjMode, setEcAdjMode] = useState<"collected" | "adjusted">("adjusted");
  const [ecBilled, setEcBilled] = useState("");
  const [ecPaid, setEcPaid] = useState("");
  const [ecSelfPay, setEcSelfPay] = useState<"paid" | "owing" | "waived" | "probono">("paid");
  // Insured visit: the co-pay was waived (written off, not chased) rather than
  // just not collected. Mirrors the "Waive" option on the log-a-session form.
  const [ecCopayWaived, setEcCopayWaived] = useState(false);
  const [ecCodes, setEcCodes] = useState<string[]>([]);
  const cptFee = (code: string) => cptCodes.find((c) => c.code === code)?.fee ?? 0;
  const cptLabel = (code: string) => { const c = cptCodes.find((x) => x.code === code); return c ? `${c.code} · ${c.description}` : code; };
  const [showAdd, setShowAdd] = useState(false);
  // add-charge form
  const [acDate, setAcDate] = useState("");
  const [acClin, setAcClin] = useState(clinicians[0]?.id ?? "");
  const [acInsurer, setAcInsurer] = useState(insurerId ?? "");
  const [acAmount, setAcAmount] = useState("");
  const [acCodes, setAcCodes] = useState<string[]>([]);
  const [acPaidDate, setAcPaidDate] = useState(today);
  const [acStage, setAcStage] = useState<"tobill" | "awaiting" | "paid">("awaiting");
  // Quick-capture of a missing Member ID straight from the log-a-session form,
  // prompted (never required) when the charge has an insurer but none is on file.
  const [acMemberId, setAcMemberId] = useState("");
  // Date-of-service caution for the add-charge form: warns once when the charge is
  // dated outside the current month or in the future, then confirming lets it save.
  const [acDateWarn, setAcDateWarn] = useState<{ future: boolean } | null>(null);
  const [acDateOk, setAcDateOk] = useState("");
  const pickAcDate = (v: string) => { setAcDate(v); setAcDateWarn(null); };
  // Bulk-edit: apply one change to every selected charge at once.
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStage, setBulkStage] = useState<"keep" | "tobill" | "awaiting" | "paid">("keep");
  const [bulkInsurer, setBulkInsurer] = useState("keep"); // "keep" | "self" | insurerId
  const [bulkDate, setBulkDate] = useState(""); // "" = keep; YYYY-MM-DD to move all selected to that date

  async function deleteClientNow() {
    setBusy(true); setMsg("");
    try {
      const res = await fetch(`/api/billing/clients/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error || "Could not delete.");
      router.push("/billing/clients"); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not delete."); setBusy(false); }
  }
  function startEditCharge(a: Activity) {
    setDelCharge(null);
    setEditCharge(a.id);
    setEcDate(a.date);
    setEcTotal(String(a.total));
    setEcInsurer(a.insurerId ?? "");
    setEcCopay(String(a.copay));
    setEcDue(String(a.copayDue));
    setEcStage(a.stage === "writeoff" || a.stage === "writedown" ? a.stage : a.stage === "paid" ? "paid" : a.stage === "billed" ? "awaiting" : "tobill");
    setEcBilled(a.billedDate ?? "");
    // If the charge is already in a collected state but no collected date was ever
    // recorded, show today (what it would save as) rather than a blank field.
    const paidOnOpen = a.insurerId ? a.stage === "paid" : (a.selfPayStatus !== "owing" && a.selfPayStatus !== "waived" && a.selfPayStatus !== "probono");
    setEcPaid(a.paidDate ?? (paidOnOpen ? today : ""));
    setEcSelfPay(a.selfPayStatus === "owing" ? "owing" : a.selfPayStatus === "waived" ? "waived" : a.selfPayStatus === "probono" ? "probono" : "paid");
    setEcCopayWaived(!!a.insurerId && a.selfPayStatus === "waived");
    // Seed the adjustment amount from the stored collected amount (as the "adjusted" figure).
    const billedIns = round2(Math.max(0, (a.total || 0) - (a.copayDue || 0)));
    setEcAdjMode("adjusted");
    setEcAdjAmt(a.insuranceCollected != null ? String(round2(Math.max(0, billedIns - a.insuranceCollected))) : "");
    setEcCodes(a.codes ?? []);
  }
  // Re-suggest the fee as the sum over the (possibly repeated) code array; the
  // clinician can still override the Fee field afterwards.
  function resuggestFee(next: string[]) {
    if (cptCodes.length) {
      const sum = next.reduce((s, c) => s + cptFee(c), 0);
      if (sum > 0) setEcTotal(String(round2(sum)));
    }
  }
  // Add a code (one unit) or remove a code entirely. Codes may repeat = units.
  function toggleEcCode(code: string, on: boolean) {
    setEcCodes((prev) => {
      const next = on ? [...prev, code] : prev.filter((c) => c !== code);
      resuggestFee(next);
      return next;
    });
  }
  // Nudge a code's unit count up (+1 occurrence) or down (remove one occurrence).
  function bumpEcCode(code: string, delta: number) {
    setEcCodes((prev) => {
      const next = [...prev];
      if (delta > 0) next.push(code);
      else { const i = next.lastIndexOf(code); if (i >= 0) next.splice(i, 1); }
      resuggestFee(next);
      return next;
    });
  }
  // The same CPT picker on the ADD-a-charge form, auto-suggesting the Amount.
  function resuggestAcFee(next: string[]) {
    if (cptCodes.length) { const sum = next.reduce((s, c) => s + cptFee(c), 0); if (sum > 0) setAcAmount(String(round2(sum))); }
  }
  function toggleAcCode(code: string, on: boolean) {
    setAcCodes((prev) => { const next = on ? [...prev, code] : prev.filter((c) => c !== code); resuggestAcFee(next); return next; });
  }
  function bumpAcCode(code: string, delta: number) {
    setAcCodes((prev) => {
      const next = [...prev];
      if (delta > 0) next.push(code);
      else { const i = next.lastIndexOf(code); if (i >= 0) next.splice(i, 1); }
      resuggestAcFee(next);
      return next;
    });
  }
  // The insurance billed to the payer on the currently-edited charge.
  const ecBilledInsurance = round2(Math.max(0, (Number(ecTotal) || 0) - (Number(ecDue) || 0)));
  // For a write-off/write-down, resolve the cash collected from what the biller typed.
  const ecInsuranceCollected = () => {
    const amt = Number(ecAdjAmt) || 0;
    const collected = ecAdjMode === "collected" ? amt : ecBilledInsurance - amt;
    return round2(Math.min(ecBilledInsurance, Math.max(0, collected)));
  };
  async function saveEditCharge(sid: string) {
    if (!ecDate || ecTotal === "") { setMsg("Enter a date and amount."); return; }
    setBusy(true); setMsg("");
    try {
      const adjusting = ecInsurer && (ecStage === "writeoff" || ecStage === "writedown");
      // Is this charge being marked Collected? If so and no collected date was
      // chosen, default it to today, since a payment recorded now lands on today, not
      // the date of service.
      const markedPaid = ecInsurer ? ecStage === "paid" : ecSelfPay === "paid";
      const res = await fetch(`/api/billing/sessions/${sid}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dateOfService: ecDate, totalCost: Number(ecTotal) || 0,
          insurerId: ecInsurer || null,
          copayCollected: ecInsurer ? Number(ecCopay) || 0 : (ecSelfPay === "owing" ? Number(ecCopay) || 0 : 0),
          copayDue: ecInsurer ? Number(ecDue) || 0 : 0,
          stage: ecInsurer ? ecStage : "paid",
          selfPayStatus: ecInsurer ? (ecCopayWaived ? "waived" : null) : (ecSelfPay === "paid" ? null : ecSelfPay),
          billedDate: ecBilled || null,
          paidDate: markedPaid ? (ecPaid || today) : (ecPaid || null),
          insuranceCollected: adjusting ? ecInsuranceCollected() : null,
          cptCodes: ecCodes,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Could not save.");
      setEditCharge(null); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }
  async function deleteChargeNow(sid: string) {
    setBusy(true); setMsg("");
    try {
      const res = await fetch(`/api/billing/sessions/${sid}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error || "Could not delete.");
      setDelCharge(null); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not delete."); }
    finally { setBusy(false); }
  }
  async function addChargeNow() {
    if (!acDate || !acAmount) { setMsg("Enter a date and amount for the charge."); return; }
    if (acStage === "paid" && !acPaidDate) { setMsg("Enter the date the payment was collected."); return; }
    // Date-of-service safety: a charge dated in another month or the future is
    // almost always a slip. Ask once to confirm; a confirmed date then saves.
    if (today && acDate !== acDateOk && (acDate > today || acDate.slice(0, 7) !== today.slice(0, 7))) {
      setAcDateWarn({ future: acDate > today });
      return;
    }
    setBusy(true); setMsg("");
    try {
      const res = await fetch(`/api/billing/clients/${id}/charges`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicianId: acClin, dateOfService: acDate, insurerId: acInsurer || null, totalCost: Number(acAmount) || 0, stage: acStage, cptCodes: acCodes, ...(acStage === "paid" ? { paidDate: acPaidDate } : {}) }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Could not add.");
      setShowAdd(false); setAcDate(""); setAcAmount(""); setAcCodes([]); setAcPaidDate(today); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not add."); }
    finally { setBusy(false); }
  }
  async function applyBulk() {
    const ids = [...sel];
    if (!ids.length) return;
    const patch: Record<string, unknown> = {};
    if (bulkStage !== "keep") patch.stage = bulkStage;
    if (bulkInsurer !== "keep") patch.insurerId = bulkInsurer === "self" ? null : bulkInsurer;
    if (bulkDate) patch.dateOfService = bulkDate;
    if (Object.keys(patch).length === 0) { setMsg("Choose what to change first."); return; }
    setBusy(true); setMsg("");
    try {
      const results = await Promise.all(ids.map((sid) =>
        fetch(`/api/billing/sessions/${sid}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) })
      ));
      const failed = results.filter((r) => !r.ok).length;
      if (failed) throw new Error(`${failed} of ${ids.length} couldn't be changed.`);
      setMsg(`Updated ${ids.length} charge${ids.length === 1 ? "" : "s"}.`);
      setBulkOpen(false); setBulkStage("keep"); setBulkInsurer("keep"); setBulkDate(""); setSel(new Set());
      router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not apply the change."); }
    finally { setBusy(false); }
  }
  const activityTotal = activity.reduce((t, a) => t + a.total, 0);
  const canManageCharges = canDelete || clinicians.length > 0;
  // Who can edit the short date-of-service note (billers/owners/admin). Mirrors the
  // billing-queue permission (canMarkPaid); others see it read-only.
  const canEditNote = currentUserRole === "biller" || currentUserRole === "owner" || currentUserRole === "admin";
  // Optimistic local copy of each visit's bill note, keyed by session id, so the
  // chip updates instantly before the server refresh lands.
  const [billNotes, setBillNotes] = useState<Record<string, string>>({});
  async function saveBillNote(sessionId: string, note: string) {
    const clean = note.replace(/\s+/g, " ").trim().slice(0, 40);
    setBillNotes((m) => ({ ...m, [sessionId]: clean }));
    try {
      const res = await fetch("/api/billing/payments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, action: "note", note: clean }),
      });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || "Could not save the note."); }
      router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save the note."); }
  }

  // Deep-link from the outstanding co-pays list (?edit=<sessionId>): open that
  // visit's charge editor and scroll to it, so "Edit" there jumps straight in.
  useEffect(() => {
    const editId = searchParams.get("edit");
    if (!editId || !canManageCharges) return;
    const a = activity.find((x) => x.id === editId);
    if (!a) return;
    startEditCharge(a);
    const t = setTimeout(() => document.getElementById(`ch-${editId}`)?.scrollIntoView({ block: "center" }), 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Emails the system has sent this client, most recent first.
  const sentEmails = [...(profile.sentEmails ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  const fmtWhen = (isoStr: string) => {
    const d = new Date(isoStr);
    return isNaN(d.getTime()) ? isoStr : d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  // Flat form state mirrors the nested profile; assembled back on save.
  // Name is editable (sent only on the main Save) so it can be corrected to match
  // the insurer's records — a mismatch gets claims denied.
  const [fFirst, setFFirst] = useState(first);
  const [fLast, setFLast] = useState(last);
  const [ins, setIns] = useState(insurerId ?? "");
  const [dob, setDob] = useState(profile.dob ?? "");
  const [sex, setSex] = useState(profile.sex ?? "");
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [email, setEmail] = useState(profile.email ?? "");
  const [gName, setGName] = useState(profile.guardian?.name ?? "");
  const [gRel, setGRel] = useState(profile.guardian?.relationship ?? "");
  const [gEmail, setGEmail] = useState(profile.guardian?.email ?? "");
  const [gPhone, setGPhone] = useState(profile.guardian?.phone ?? "");
  const [line1, setLine1] = useState(profile.address?.line1 ?? "");
  const [line2, setLine2] = useState(profile.address?.line2 ?? "");
  const [city, setCity] = useState(profile.address?.city ?? "");
  const [region, setRegion] = useState(profile.address?.region ?? "");
  const [postal, setPostal] = useState(profile.address?.postal ?? "");
  const [country, setCountry] = useState(profile.address?.country ?? "");
  const [memberId, setMemberId] = useState(profile.insurance?.memberId ?? "");
  const [groupNo, setGroupNo] = useState(profile.insurance?.groupNo ?? "");
  const [planName, setPlanName] = useState(profile.insurance?.planName ?? "");
  const [relationship, setRelationship] = useState(profile.insurance?.relationship ?? "self");
  const [insuredFirst, setInsuredFirst] = useState(profile.insurance?.insuredFirst ?? "");
  const [insuredLast, setInsuredLast] = useState(profile.insurance?.insuredLast ?? "");
  const [insuredDob, setInsuredDob] = useState(profile.insurance?.insuredDob ?? "");
  // referral
  const [refSource, setRefSource] = useState(profile.referral?.source ?? "");
  const [refStart, setRefStart] = useState(profile.referral?.startDate ?? "");
  const [refMonths, setRefMonths] = useState(profile.referral?.months ? String(profile.referral.months) : "");
  const [refSessions, setRefSessions] = useState(profile.referral?.sessions ? String(profile.referral.sessions) : "");
  // Direct "valid until" the biller can type — used when they're reading the date
  // straight off the referral (e.g. correcting a flagged-for-review upload).
  const [refEndInput, setRefEndInput] = useState(profile.referral?.endDate ?? "");
  // Two ways to set the end date: "Valid from" + a "Valid for" length computes it,
  // otherwise the biller's typed "Valid until" wins (falling back to any stored
  // end date so an edit that changes nothing keeps the window).
  const refEnd = refStart && refMonths ? addMonths(refStart, Number(refMonths)) : (refEndInput || profile.referral?.endDate || "");
  // Address + referral are collapsed by default (most records don't need them
  // open), and start open only when there's already something to show.
  const [showAddr, setShowAddr] = useState(!!(profile.address?.line1 || profile.address?.line2 || profile.address?.city || profile.address?.region || profile.address?.postal || profile.address?.country));
  // Referral is edited inline on the banner (no need to open Edit details).
  const [refEdit, setRefEdit] = useState(false);
  // documents (edited live; add/remove sync back the returned list)
  const [docs, setDocs] = useState(profile.documents ?? []);
  const [ndName, setNdName] = useState("");
  const [ndKind, setNdKind] = useState("referral");
  const [ndUrl, setNdUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [showDocAdd, setShowDocAdd] = useState(false);
  // Reference sections at the foot of the record collapse by default to keep it
  // compact — the header shows the count, click to expand.
  const [showEmails, setShowEmails] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  // shared cross-role notes
  const [notes, setNotes] = useState(profile.notes ?? []);
  const [noteText, setNoteText] = useState("");
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const canModerate = currentUserRole === "owner" || currentUserRole === "admin";

  // Assemble the WHOLE profile from state; every PATCH must send it complete,
  // or fields it omits get wiped. `documents` can be overridden (add/remove).
  function buildProfile(documents = docs): ClientProfile {
    return {
      dob: dob || undefined,
      sex: (sex || undefined) as ClientProfile["sex"],
      phone: phone || undefined,
      email: email.trim() || undefined,
      guardian: (gName || gEmail || gPhone || gRel)
        ? { name: gName.trim() || undefined, relationship: gRel.trim() || undefined, email: gEmail.trim() || undefined, phone: gPhone.trim() || undefined }
        : undefined,
      address: (line1 || city || region || postal || country || line2)
        ? { line1: line1 || undefined, line2: line2 || undefined, city: city || undefined, region: region || undefined, postal: postal || undefined, country: country || undefined }
        : undefined,
      insurance: (memberId || groupNo || planName || relationship !== "self" || insuredFirst || insuredLast || insuredDob)
        ? { memberId: memberId || undefined, groupNo: groupNo || undefined, planName: planName || undefined, relationship: relationship as NonNullable<ClientProfile["insurance"]>["relationship"], insuredFirst: insuredFirst || undefined, insuredLast: insuredLast || undefined, insuredDob: insuredDob || undefined }
        : undefined,
      // Referral is edited inline on the banner via its own endpoint; this form
      // never touches it (the server preserves the existing referral).
      referral: profile.referral,
      documents,
    };
  }
  async function patchProfile(nextProfile: ClientProfile, done?: () => void, name?: { first: string; last: string }) {
    setBusy(true); setMsg("");
    try {
      const res = await fetch(`/api/billing/clients/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ insurerId: ins || null, profile: nextProfile, ...(name ? { first: name.first, last: name.last } : {}) }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Could not save.");
      done?.(); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }
  const save = () => {
    if (!fFirst.trim()) { setMsg("A first name is required."); return; }
    patchProfile(buildProfile(), () => { setMsg("Saved."); setEdit(false); }, { first: fFirst.trim(), last: fLast.trim() });
  };
  // Save just a Member ID captured from the log-a-session prompt. buildProfile()
  // reconstructs the whole profile from the loaded values, so nothing else is lost;
  // we only override insurance.memberId.
  async function saveMemberIdFromDos() {
    const v = acMemberId.trim();
    if (!v) return;
    setMemberId(v); // keep the edit card in sync
    const next = buildProfile();
    next.insurance = { ...(next.insurance ?? {}), memberId: v };
    await patchProfile(next, () => { setMsg("Member ID saved."); setAcMemberId(""); });
  }
  async function saveReferral() {
    setBusy(true); setMsg("");
    try {
      const res = await fetch(`/api/billing/clients/${id}/referral`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: refSource || undefined, startDate: refStart || undefined, months: refMonths ? Number(refMonths) : undefined, endDate: refEnd || undefined, sessions: refSessions ? Number(refSessions) : undefined }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Could not save the referral.");
      setRefEdit(false); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save the referral."); }
    finally { setBusy(false); }
  }
  async function clearReferral() {
    setBusy(true); setMsg("");
    try {
      const res = await fetch(`/api/billing/clients/${id}/referral`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clear: true }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Could not remove the referral.");
      setRefSource(""); setRefStart(""); setRefMonths(""); setRefSessions(""); setRefEdit(false); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not remove the referral."); }
    finally { setBusy(false); }
  }
  function addDocument() {
    if (!ndName.trim()) { setMsg("Give the document a name."); return; }
    const next = [...docs, { id: randId(), name: ndName.trim(), kind: ndKind, url: ndUrl.trim() || undefined, addedAt: today || new Date().toISOString().slice(0, 10) }];
    setDocs(next); setNdName(""); setNdUrl("");
    patchProfile(buildProfile(next));
  }
  async function uploadFile() {
    if (!file) { setMsg("Choose a file to upload."); return; }
    setBusy(true); setMsg("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", ndName.trim() || file.name);
      fd.append("kind", ndKind);
      const res = await fetch(`/api/billing/clients/${id}/documents`, { method: "POST", body: fd });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Upload failed.");
      setDocs(j.documents); setFile(null); setNdName(""); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Upload failed."); }
    finally { setBusy(false); }
  }
  async function removeDocument(doc: { id: string; stored?: boolean }) {
    setBusy(true); setMsg("");
    try {
      if (doc.stored) {
        const res = await fetch(`/api/billing/clients/${id}/documents/${doc.id}`, { method: "DELETE" });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || "Could not remove.");
        setDocs(j.documents); router.refresh();
      } else {
        const next = docs.filter((d) => d.id !== doc.id);
        setDocs(next);
        await patchProfile(buildProfile(next));
      }
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not remove."); }
    finally { setBusy(false); }
  }
  async function addNote() {
    if (!noteText.trim()) { setMsg("Write something first."); return; }
    setBusy(true); setMsg("");
    try {
      const res = await fetch(`/api/billing/clients/${id}/team-notes`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: noteText.trim() }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Could not add note.");
      setNotes(j.notes); setNoteText(""); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not add note."); }
    finally { setBusy(false); }
  }
  async function removeNote(noteId: string) {
    setBusy(true); setMsg("");
    try {
      const res = await fetch(`/api/billing/clients/${id}/team-notes?noteId=${noteId}`, { method: "DELETE" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Could not remove note.");
      setNotes(j.notes); router.refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not remove note."); }
    finally { setBusy(false); }
  }
  const referral = referralStatus(profile.referral?.endDate, today);
  const refDays = referral.daysLeft;
  // A referral was uploaded but its expiry couldn't be read — the notice asks for
  // a review instead of showing a (wrong or missing) countdown.
  const refReview = !!profile.referral?.needsReview;
  // The uploaded referral that set the dates (so the notice can name its source).
  const refFromDoc = profile.referral?.derivedFrom === "document" || profile.referral?.derivedFrom === "filename";
  const refDocName = profile.referral?.documentName;
  // Only CINICO requires a referral, so only CINICO clients are nudged to add
  // one. Any client who already has a referral on file still shows its status
  // (valid / expiring / expired / needs review), whatever their insurer.
  const isCinico = /cinico/i.test(insurers.find((i) => i.id === ins)?.name ?? "");
  const showReferral = isCinico || referral.state !== "none" || refReview;

  // Insured entries → CMS-1500 claim; self-pay entries (paid in full by the
  // client) → invoice. Both are selectable; the action bar offers whichever
  // generator matches what's ticked.
  const billable = activity.filter((a) => a.stage !== "self");
  const selfPayEntries = activity.filter((a) => a.stage === "self");
  // Invoice-style payers (e.g. Poinciana Rehab) bill by invoice, not a CMS-1500,
  // so their sessions must route to the payer invoice everywhere — never the claim
  // flow. Split the insured sessions accordingly.
  const isInvoicePayer = (insId: string | null) => !!insId && insurers.find((i) => i.id === insId)?.billStyle === "invoice";
  const claimBillable = billable.filter((a) => !isInvoicePayer(a.insurerId));
  const invoiceBillable = billable.filter((a) => isInvoicePayer(a.insurerId));
  // The distinct invoice-style payers this client has sessions for.
  const invoicePayers = [...new Set(invoiceBillable.map((a) => a.insurerId as string))]
    .map((pid) => ({ id: pid, name: insurers.find((i) => i.id === pid)?.name ?? "Payer" }));
  const hasInsured = claimBillable.length > 0;
  const hasSelfPay = selfPayEntries.length > 0;
  const toggleSel = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allSelected = activity.length > 0 && activity.every((a) => sel.has(a.id));
  const toggleAll = () => setSel((s) => { if (allSelected) return new Set(); const n = new Set(s); activity.forEach((a) => n.add(a.id)); return n; });
  const selInsuredIds = billable.filter((a) => sel.has(a.id)).map((a) => a.id);
  const selSelfIds = selfPayEntries.filter((a) => sel.has(a.id)).map((a) => a.id);
  const generateSelectedClaims = () => {
    if (!selInsuredIds.length) return;
    const selInvoice = invoiceBillable.filter((a) => sel.has(a.id));
    const selClaim = claimBillable.filter((a) => sel.has(a.id));
    const payerIds = [...new Set(selInvoice.map((a) => a.insurerId as string))];
    // A selection that's entirely ONE invoice-style payer goes straight to that
    // payer's invoice. Anything mixed (or multiple payers) goes to the batch page,
    // which renders CMS-1500s for standard insurers and invoice links for the rest.
    if (selInvoice.length && !selClaim.length && payerIds.length === 1) {
      router.push(`/billing/clients/${id}/invoice?type=payer&payer=${payerIds[0]}&sessions=${selInvoice.map((a) => a.id).join(",")}`);
    } else {
      router.push(`/billing/clients/batch?sessions=${selInsuredIds.join(",")}`);
    }
  };
  const generateSelectedInvoice = () => { if (selSelfIds.length) router.push(`/billing/clients/${id}/invoice?sessions=${selSelfIds.join(",")}`); };
  // `attn` gives a field a subtle amber cue. Used for the claim essentials
  // (date of birth, sex, member ID) when this is an INSURANCE client and the
  // field is still blank — a nudge to fill it, never a block.
  const field = (label: string, node: React.ReactNode, attn = false) => (
    <div className={`cd-f${attn ? " cd-f-attn" : ""}`}><span className="cd-fl">{label}</span>{node}</div>
  );
  const val = (v: string) => (v ? <span className="cd-v">{v}</span> : <span className="cd-v muted">-</span>);
  // An insurance client needs DOB, sex and member ID for a clean CMS-1500.
  const needView = !!insurerId; // saved state (view mode)
  const needEdit = !!ins;       // live insurer choice (edit mode)

  return (
    <div className="cd-wrap">
      <div className="cd-head">
        <div>
          <h1 className="cd-name">{first} {last}{partner && <span className="couple-tag" style={{ marginLeft: 10, verticalAlign: "middle" }}>👥 Couple</span>}</h1>
          <div className="cd-sub">
            {profile.dob ? `Born ${profile.dob}` : "No date of birth on file"}
            {partner && <> · partner <a href={`/billing/clients/${partner.id}`} style={{ fontWeight: 600 }}>{partner.name}</a></>}
            {seenBy.length > 0 && <> · seen by {seenBy.join(", ")}</>}
          </div>
        </div>
        <div className="cd-actions">
          {hasInsured && <a className="bl-cta" href={`/billing/clients/${id}/cms1500`}>Generate CMS-1500</a>}
          {invoicePayers.map((py) => (
            <a key={py.id} className="bl-cta" href={`/billing/clients/${id}/invoice?type=payer&payer=${py.id}`}>Generate {py.name} invoice</a>
          ))}
          {hasSelfPay && <a className="bl-cta" href={`/billing/clients/${id}/invoice`}>Generate invoice</a>}
          {canEdit && !edit && <button className="su-del" onClick={() => setEdit(true)}>Edit details</button>}
          {canDelete && <button className="cd-danger" onClick={() => setConfirmDel(true)}>Delete client</button>}
        </div>
      </div>

      {confirmDel && (
        <div className="cd-confirm">
          <span>Delete <b>{first} {last}</b> and all {activity.length} charge{activity.length === 1 ? "" : "s"}? This can&apos;t be undone.</span>
          <div style={{ flex: 1 }} />
          <button className="cd-danger" disabled={busy} onClick={deleteClientNow}>{busy ? "Deleting…" : "Yes, delete client"}</button>
          <button className="su-del" disabled={busy} onClick={() => setConfirmDel(false)}>Cancel</button>
        </div>
      )}

      {msg && <div className="ls-saved" style={{ margin: "0 0 14px" }}>{msg}</div>}

      {/* ---- Benefit used up — presented per the payer's run-out rule ---- */}
      {benefit && benefit.remaining <= 0 && (
        benefit.runOut === "fullyCovered" ? (
          <div className="cd-fundsalert" style={{ background: "#e5f3ec", color: "#1c6a6e", borderColor: "#bfe0dd" }}>
            ✓ <b>100% COVERED.</b> {first}&apos;s {benefit.insurerName} benefit for {benefit.year} is used up ({money(benefit.amount)} total), so insurance now covers visits in full — no co-pay — for the rest of the year.
          </div>
        ) : benefit.runOut === "clientPays" ? (
          <div className="cd-fundsalert">
            <b>Benefit used up.</b> {first}&apos;s {benefit.insurerName} funds for {benefit.year} are exhausted — the client now pays 100% for the rest of the benefit year.
          </div>
        ) : (
          <div className="cd-fundsalert">
            ⚠ <b>Insurance funds used up.</b> {money(Math.max(0, benefit.remaining))} of {money(benefit.amount)} left for {benefit.year}.{benefit.runOut === "pause" ? ` ${benefit.insurerName} needs review before billing further.` : ` Any new insured charge will exceed ${first}'s available funds.`}
          </div>
        )
      )}

      {/* ---- Referral status (payment-critical; insurance clients only) ---- */}
      {showReferral && (
        <div className={`cd-ref ${refReview ? "expiring" : referral.state}`}>
          <div className="cd-refrow">
            <span className="cd-reflab">Referral</span>
            {refReview ? (
              <span className="cd-refval">⚠ Referral uploaded, but I couldn&apos;t read the expiry date{refDocName ? ` from "${refDocName}"` : ""}. Open it and set the date so claims stay payable.</span>
            ) : referral.state === "none" ? (
              <span className="cd-refval">No referral on file. Add one so claims stay payable.</span>
            ) : referral.state === "expired" ? (
              <span className="cd-refval"><b>Expired {profile.referral?.endDate}</b>. Sessions after this date can&apos;t be billed.</span>
            ) : (
              <span className="cd-refval">
                Covered for <b>{refDays} more day{refDays === 1 ? "" : "s"}</b> · until <b>{profile.referral?.endDate}</b>
              </span>
            )}
            {!refReview && refFromDoc && <span className="cd-reffrom">from uploaded referral{refDocName ? `: ${refDocName}` : ""}</span>}
            {!refReview && !refFromDoc && profile.referral?.source && <span className="cd-reffrom">from {profile.referral.source}{profile.referral.sessions ? ` · ${profile.referral.sessions} sessions` : ""}</span>}
          </div>
          {canEdit && !refEdit && <button className="su-del" onClick={() => setRefEdit(true)}>{refReview ? "Set date" : referral.state === "none" ? "Add referral" : referral.state === "valid" ? "Update" : "Renew referral"}</button>}
        </div>
      )}
      {showReferral && (referral.state === "expiring" || referral.state === "expired") && !refEdit && (
        <div className={`cd-refprompt ${referral.state}`}>
          ⚠ {referral.state === "expiring"
            ? <>This referral ends in <b>{refDays} day{refDays === 1 ? "" : "s"}</b> ({profile.referral?.endDate}). Apply for a new one now. Sessions after the end date can&apos;t be billed.</>
            : <>This referral has <b>expired</b>. Apply for a new referral before billing further sessions for {first}.</>}
          {canEdit && <button className="cd-refprompt-btn" onClick={() => setRefEdit(true)}>Renew referral</button>}
        </div>
      )}
      {refEdit && (
        <div className="su-card cd-refedit">
          <div className="cd-refedit-grid">
            <label className="cd-f"><span className="cd-fl">Referring provider</span><input className="ls-in" value={refSource} onChange={(e) => setRefSource(e.target.value)} /></label>
            <label className="cd-f"><span className="cd-fl">Valid from</span><input type="date" className="ls-in" value={refStart} onChange={(e) => setRefStart(e.target.value)} /></label>
            <label className="cd-f"><span className="cd-fl">Valid for</span>
              <select className="ls-in" value={refMonths} onChange={(e) => setRefMonths(e.target.value)}>
                <option value="">Choose a length…</option>
                {REFERRAL_MONTH_OPTIONS.map((m) => <option key={m} value={m}>{m} month{m === 1 ? "" : "s"}</option>)}
              </select>
            </label>
            <label className="cd-f"><span className="cd-fl">Valid until</span>
              {refStart && refMonths
                ? <span className="cd-v">{refEnd} <span className="su-hint">auto from length</span></span>
                : <input type="date" className="ls-in" value={refEndInput} onChange={(e) => setRefEndInput(e.target.value)} />}
            </label>
            <label className="cd-f"><span className="cd-fl">Sessions authorised</span><input type="number" min="0" step="1" className="ls-in" value={refSessions} onChange={(e) => setRefSessions(e.target.value)} /></label>
          </div>
          <p className="su-hint" style={{ margin: "2px 2px 8px" }}>📎 Upload the referral letter in Documents below. The end date flags the clinician 30 days before it lapses.</p>
          <div className="cd-refedit-acts">
            <button className="ls-save sm" disabled={busy} onClick={saveReferral}>{busy ? "Saving…" : "Save referral"}</button>
            <button className="su-del sm" disabled={busy} onClick={() => setRefEdit(false)}>Cancel</button>
            {referral.state !== "none" && <button className="cd-reflink-del" disabled={busy} onClick={clearReferral}>Remove referral</button>}
          </div>
        </div>
      )}

      {/* ---- Record ---- */}
      <div className="su-sec">
        <div className="su-sechead"><h2 className="su-sech">Client record</h2>
          <span className="su-hint">Everything a CMS-1500 claim needs. Fill in what you have.</span></div>

        {!edit ? (
          <div className="su-card cd-grid">
            {field("Date of birth", val(profile.dob ?? ""), needView && !profile.dob)}
            {field("Sex", val(profile.sex ?? ""), needView && !profile.sex)}
            {field("Phone", val(profile.phone ?? ""))}
            {field("Email", val(profile.email ?? ""))}
            {field("Address", val([profile.address?.line1, profile.address?.line2, profile.address?.city, profile.address?.region, profile.address?.postal, profile.address?.country].filter(Boolean).join(", ")))}
            {(profile.guardian?.name || profile.guardian?.email || profile.guardian?.phone) &&
              field("Parent / guardian", val([profile.guardian?.name, profile.guardian?.relationship ? `(${profile.guardian.relationship})` : "", profile.guardian?.email, profile.guardian?.phone].filter(Boolean).join(" · ")))}
            {field("Usual insurer", val(insurers.find((i) => i.id === insurerId)?.name ?? (insurerId ? "" : "Self-pay")))}
            {field("Member / ID no.", val(profile.insurance?.memberId ?? ""), needView && !profile.insurance?.memberId)}
            {profile.insurance?.groupNo && field("Group no.", val(profile.insurance.groupNo))}
            {profile.insurance?.planName && field("Insurance plan name", val(profile.insurance.planName))}
            {field("Relationship to insured", val(profile.insurance?.relationship ?? "self"))}
            {profile.insurance?.relationship && profile.insurance.relationship !== "self" &&
              field("Insured", val([profile.insurance?.insuredFirst, profile.insurance?.insuredLast, profile.insurance?.insuredDob].filter(Boolean).join(" ")))}
          </div>
        ) : (
          <div className="su-card cd-grid">
            {field("First name", <input className="ls-in" value={fFirst} onChange={(e) => setFFirst(e.target.value)} />)}
            {field("Last name", <input className="ls-in" value={fLast} onChange={(e) => setFLast(e.target.value)} />)}
            <div className="su-hint" style={{ gridColumn: "1 / -1", margin: "-4px 0 2px" }}>Use the exact name the insurer has on file — a mismatch gets claims denied. This updates the name on new CMS-1500s and across the record.</div>
            {field("Date of birth", <DobInput value={dob} onChange={setDob} />, needEdit && !dob)}
            {field("Sex", <select className="ls-in" value={sex} onChange={(e) => setSex(e.target.value)}><option value="">-</option><option value="M">Male</option><option value="F">Female</option><option value="U">Unknown</option></select>, needEdit && !sex)}
            {field("Phone", <input className="ls-in" value={phone} onChange={(e) => setPhone(e.target.value)} />)}
            {field("Email", <input className="ls-in" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />)}
            <div style={{ gridColumn: "1 / -1", margin: "8px 0 -2px", fontWeight: 700, fontSize: "13.5px" }}>Parent / guardian <span style={{ fontWeight: 400, color: "var(--muted)" }}>· responsible for payment (for minors)</span></div>
            {field("Full name", <input className="ls-in" value={gName} onChange={(e) => setGName(e.target.value)} placeholder="Parent / guardian name" />)}
            {field("Relationship", <input className="ls-in" value={gRel} onChange={(e) => setGRel(e.target.value)} placeholder="Mother, Father, Guardian…" />)}
            {field("Email (for invoices)", <input className="ls-in" type="email" inputMode="email" value={gEmail} onChange={(e) => setGEmail(e.target.value)} placeholder="name@example.com" />)}
            {field("Phone", <input className="ls-in" value={gPhone} onChange={(e) => setGPhone(e.target.value)} />)}
            {field("Usual insurer", <select className="ls-in" value={ins} onChange={(e) => setIns(e.target.value)}><option value="">Self-pay</option>{insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>)}
            {field("Member / ID no.", <input className="ls-in" value={memberId} onChange={(e) => setMemberId(e.target.value)} />, needEdit && !memberId)}
            {field("Group no.", <input className="ls-in" value={groupNo} onChange={(e) => setGroupNo(e.target.value)} placeholder="box 11" />)}
            {field("Insurance plan name", <input className="ls-in" value={planName} onChange={(e) => setPlanName(e.target.value)} placeholder="box 11c" />)}
            {field("Relationship to insured", <select className="ls-in" value={relationship} onChange={(e) => setRelationship(e.target.value as typeof relationship)}><option value="self">Self</option><option value="spouse">Spouse</option><option value="child">Child</option><option value="other">Other</option></select>)}
            {relationship !== "self" && <>
              {field("Insured first name", <input className="ls-in" value={insuredFirst} onChange={(e) => setInsuredFirst(e.target.value)} />)}
              {field("Insured last name", <input className="ls-in" value={insuredLast} onChange={(e) => setInsuredLast(e.target.value)} />)}
              {field("Insured date of birth", <DobInput value={insuredDob} onChange={setInsuredDob} />)}
            </>}

            {/* Address — collapsed by default; most records don't need it open. */}
            <div className="cd-collapse" style={{ gridColumn: "1 / -1" }}>
              <button type="button" className="cd-collapse-h" onClick={() => setShowAddr((v) => !v)} aria-expanded={showAddr}>
                <span className={`cd-chev ${showAddr ? "open" : ""}`} aria-hidden="true">›</span>
                <span className="cd-collapse-t">Address</span>
                <span className="cd-collapse-hint">{showAddr ? "hide" : "optional · show"}</span>
              </button>
              {showAddr && (
                <div className="cd-collapse-body cd-grid">
                  {field("Address line 1", <input className="ls-in" value={line1} onChange={(e) => setLine1(e.target.value)} />)}
                  {field("Address line 2", <input className="ls-in" value={line2} onChange={(e) => setLine2(e.target.value)} />)}
                  {field("City", <input className="ls-in" value={city} onChange={(e) => setCity(e.target.value)} />)}
                  {field("District / region", <input className="ls-in" value={region} onChange={(e) => setRegion(e.target.value)} />)}
                  {field("Postal code", <input className="ls-in" value={postal} onChange={(e) => setPostal(e.target.value)} />)}
                  {field("Country", <input className="ls-in" value={country} onChange={(e) => setCountry(e.target.value)} />)}
                </div>
              )}
            </div>

            <div className="cd-collapse" style={{ gridColumn: "1 / -1" }}>
              <span className="su-hint">Referral is managed on the banner at the top of the record (Add / Update), so it&apos;s visible without opening this form.</span>
            </div>

            <div className="cd-save">
              <button className="ls-save" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save record"}</button>
              <button className="su-del" disabled={busy} onClick={() => { setEdit(false); setMsg(""); }}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {/* ---- Insurance (funds cap + deductible) ---- */}
      <div className="su-sec">
        <div className="su-sechead"><h2 className="su-sech">Insurance</h2>
          <span className="su-hint">The full insurance picture at a glance: plan, funds, deductible and every insured visit. Edit the funds and deductible below.</span></div>
        <div className="su-card" style={{ padding: 16, marginBottom: 12 }}>
          <InsuranceOverview
            insurerName={insurers.find((i) => i.id === insurerId)?.name ?? null}
            memberId={profile.insurance?.memberId}
            dobOnFile={!!profile.dob}
            sexOnFile={!!profile.sex}
            referralEnd={profile.referral?.endDate}
            referralDaysLeft={profile.referral?.endDate ? referralStatus(profile.referral.endDate, today).daysLeft : null}
            benefit={benefit}
            deductible={profile.deductible && (profile.deductible.amount || 0) > 0 ? deductibleSummary(profile) : null}
            visits={(profile.deductibleApplied ?? []).map((e) => {
              const a = e.sessionId ? activity.find((x) => x.id === e.sessionId) : undefined;
              return { id: e.id, date: a?.date ?? e.date, codeLabel: a?.codeLabel || e.note || "Manual adjustment", charge: a?.total ?? e.amount, toDeductible: e.amount, note: e.note };
            })}
          />
        </div>
        <div className="su-card" style={{ padding: 16 }}>
          <BenefitPanel
            clientId={id}
            benefit={benefit}
            today={today}
            canEdit={currentUserRole === "owner" || currentUserRole === "biller" || currentUserRole === "admin"}
          />
          <div className="cd-insdiv" />
          <DeductiblePanel
            clientId={id}
            deductible={profile.deductible ?? null}
            applied={profile.deductibleApplied ?? []}
            summary={deductibleSummary(profile)}
            sessions={activity.map((a) => ({ id: a.id, date: a.date, total: a.total }))}
            today={today}
            canEdit={currentUserRole === "owner" || currentUserRole === "biller" || currentUserRole === "admin"}
          />
        </div>
      </div>

      {/* ---- Diagnoses ---- */}
      <div className="su-sec" id="diagnosis">
        <div className="su-sechead"><h2 className="su-sech">Diagnoses</h2>
          <span className="su-hint">ICD-10 diagnoses (CMS-1500 box 21). Anyone on the record can edit; changes are logged.</span></div>
        <div className="su-card" style={{ padding: 16 }}>
          <Icd10Section clientId={id} initial={profile.diagnosis ?? []} initialLog={profile.diagnosisLog ?? []} />
        </div>
      </div>

      {/* ---- Documents ---- */}
      <div className="su-sec">
        <div className="su-sechead"><h2 className="su-sech">Documents</h2>
          <span className="su-hint">The intake form (linked from the intake system), the referral letter, and anything else for this client.</span></div>

        {intakeForms.length > 0 && (
          <div className="su-card" style={{ padding: 16, marginBottom: 12 }}>
            <div className="cd-fl" style={{ marginBottom: 8 }}>From the intake system</div>
            <div className="cd-doclist">
              {intakeForms.map((f) => (
                <div className="cd-doc" key={f.token}>
                  <span className="cd-dockind intake">intake</span>
                  {currentUserId === f.clinicianId
                    ? <Link href={`/submissions/${f.token}`} className="cd-docname">{f.formLabel}</Link>
                    : <span className="cd-docname" style={{ color: "var(--ink,#1c2330)" }}>{f.formLabel}</span>}
                  <span className="su-hint">{f.clinicianName} · {f.status}{currentUserId !== f.clinicianId ? " · clinician only" : ""}</span>
                  <span className="cd-docdate">{(f.createdAt || "").slice(0, 10)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="su-card" style={{ padding: 16 }}>
          {docs.length === 0 ? (
            <p className="su-hint" style={{ margin: "0 0 12px" }}>No documents yet.</p>
          ) : (
            <div className="cd-doclist">
              {docs.map((d) => {
                const href = d.stored ? `/api/billing/clients/${id}/documents/${d.id}` : d.url;
                return (
                  <div className="cd-doc" key={d.id}>
                    <span className={`cd-dockind ${d.kind}`}>{d.kind}</span>
                    {href
                      ? <a href={href} target="_blank" rel="noopener noreferrer" className="cd-docname">{d.stored ? "⬇ " : ""}{d.name}</a>
                      : <span className="cd-docname">{d.name}</span>}
                    {d.stored && <span className="cd-docmeta">file{d.size ? ` · ${fmtSize(d.size)}` : ""}</span>}
                    <span className="cd-docdate">{d.addedAt}</span>
                    {canEdit && <button className="cd-xbtn" title="Remove document" disabled={busy} onClick={() => removeDocument(d)}>×</button>}
                  </div>
                );
              })}
            </div>
          )}
          {canEdit && (
            !showDocAdd ? (
              <button className="su-add" style={{ marginTop: docs.length ? 12 : 0 }} onClick={() => setShowDocAdd(true)}>+ Add a document</button>
            ) : (
              <div className="cd-docadd-group">
                <div className="cd-docadd">
                  <select className="ls-in" value={ndKind} onChange={(e) => setNdKind(e.target.value)}>
                    <option value="referral">Referral</option>
                    <option value="intake">Intake form</option>
                    <option value="other">Other</option>
                  </select>
                  <input className="ls-in" placeholder="Name (optional)" value={ndName} onChange={(e) => setNdName(e.target.value)} />
                </div>
                <div className="cd-docadd">
                  <label className="cd-filepick">
                    <input type="file" style={{ display: "none" }} disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                    <span>{file ? `📄 ${file.name}` : "Choose a file…"}</span>
                  </label>
                  <button className="su-add" disabled={busy || !file} onClick={uploadFile}>{busy ? "Uploading…" : "Upload file"}</button>
                </div>
                <div className="cd-docadd">
                  <input className="ls-in" placeholder="…or paste a link (URL)" value={ndUrl} onChange={(e) => setNdUrl(e.target.value)} />
                  <button className="su-add" disabled={busy || !ndName.trim()} onClick={addDocument}>Add link</button>
                  <button className="su-del sm" onClick={() => { setShowDocAdd(false); setFile(null); setNdUrl(""); setNdName(""); }}>Cancel</button>
                </div>
                <p className="su-hint" style={{ margin: "6px 2px 0" }}>Files up to 4&nbsp;MB (PDF, image, Word) are stored encrypted here; larger files add as a link.</p>
              </div>
            )
          )}
        </div>
      </div>

      {/* ---- Shared notes (all roles) ---- */}
      <div className="su-sec">
        <div className="su-sechead"><h2 className="su-sech">Team notes</h2>
          <span className="su-hint">Admin and billing notes the whole team can see (clinicians, biller, owner, admin): benefits, authorisations, insurer calls. <b>Not for clinical or sensitive info.</b> That goes in Session notes below, seen only by this client&apos;s clinicians.</span></div>
        <div className="su-card" style={{ padding: 16 }}>
          {notes.length === 0 ? (
            <p className="su-hint" style={{ margin: "0 0 12px" }}>No team notes yet.</p>
          ) : (
            <div className="cd-notelist">
              {[...notes].reverse().map((n) => (
                <div className="cd-note" key={n.id}>
                  <div className="cd-noterow">
                    <span className="cd-noteauthor">{n.authorName}</span>
                    <span className={`cd-noterole ${n.role}`}>{n.role}</span>
                    <span className="cd-notedate">{noteWhen(n.addedAt)}</span>
                    {(n.authorId === currentUserId || canModerate) && (
                      <button className="cd-xbtn" title="Delete note" disabled={busy} onClick={() => removeNote(n.id)}>×</button>
                    )}
                  </div>
                  <div className="cd-notetext">{n.text}</div>
                </div>
              ))}
            </div>
          )}
          <div className="cd-noteadd">
            <textarea ref={noteRef} className="ls-in" rows={2} placeholder="Add a team note (admin/billing, not clinical)…" value={noteText} onChange={(e) => setNoteText(e.target.value)} />
            <EmojiPicker targetRef={noteRef} onInsert={setNoteText} />
            <button className="su-add" disabled={busy || !noteText.trim()} onClick={addNote}>{busy ? "Saving…" : "Add note"}</button>
          </div>
        </div>
      </div>

      {/* ---- Activity ---- */}
      <div className="su-sec">
        <div className="su-sechead">
          <h2 className="su-sech">Appointments &amp; charges{activity.length > 0 && <span className="su-tag">{money(activityTotal)} total</span>}{benefit && <span className={`cd-funds ${benefit.remaining <= 0 ? "out" : ""}`}>Insurance funds: {money(Math.max(0, benefit.remaining))} of {money(benefit.amount)} left · {benefit.year}</span>}</h2>
          <span className="su-hint">Every date of service for this client. Tick insured visits to build a CMS-1500, or self-pay visits for an invoice.</span>
        </div>

        {sel.size > 0 && (
          <>
          <div className="cd-selbar">
            <span>{sel.size} entr{sel.size === 1 ? "y" : "ies"} selected · {money(activity.filter((a) => sel.has(a.id)).reduce((t, a) => t + a.total, 0))}</span>
            <div style={{ flex: 1 }} />
            {selInsuredIds.length > 0 && <button className="bl-cta" onClick={generateSelectedClaims}>CMS-1500 ({selInsuredIds.length})</button>}
            {selSelfIds.length > 0 && <button className="bl-cta" onClick={generateSelectedInvoice}>Invoice ({selSelfIds.length})</button>}
            {canManageCharges && <button className="su-add" onClick={() => setBulkOpen((o) => !o)}>Change selected…</button>}
            <button className="su-del" onClick={() => { setSel(new Set()); setBulkOpen(false); }}>Clear</button>
          </div>
          {bulkOpen && canManageCharges && (
            <div className="cd-addform" style={{ marginBottom: 12 }}>
              <div className="cd-addrow">
                <label>Set status<select className="ls-in" value={bulkStage} onChange={(e) => setBulkStage(e.target.value as typeof bulkStage)}>
                  <option value="keep">Keep as is</option>
                  <option value="tobill">To bill</option>
                  <option value="awaiting">Awaiting payment</option>
                  <option value="paid">Collected</option>
                </select></label>
                <label>Set insurer<select className="ls-in" value={bulkInsurer} onChange={(e) => setBulkInsurer(e.target.value)}>
                  <option value="keep">Keep as is</option>
                  <option value="self">Self-pay</option>
                  {insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select></label>
                <label>Set date of service<input type="date" className="ls-in" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} /></label>
              </div>
              <p className="su-hint" style={{ margin: "2px 2px 8px" }}>Applies the changes you pick to all {sel.size} selected charge{sel.size === 1 ? "" : "s"}. &ldquo;Keep as is&rdquo; (or a blank date) leaves that field untouched. Setting a date moves every selected charge to that same day.</p>
              <div className="cd-addbtns">
                <button className="ls-save" disabled={busy} onClick={applyBulk}>{busy ? "Applying…" : `Apply to ${sel.size}`}</button>
                <button className="su-del" disabled={busy} onClick={() => setBulkOpen(false)}>Cancel</button>
              </div>
            </div>
          )}
          </>
        )}

        {canManageCharges && (
          <div style={{ marginBottom: 10 }}>
            {!showAdd ? (
              <button className="su-add" onClick={() => setShowAdd(true)}>+ Add a charge (date of service)</button>
            ) : (
              <div className="cd-addform">
                <div className="cd-addrow">
                  <label>Date of service<input type="date" className="ls-in" value={acDate} onChange={(e) => pickAcDate(e.target.value)} /></label>
                  {clinicians.length > 1 && <label>Clinician<select className="ls-in" value={acClin} onChange={(e) => setAcClin(e.target.value)}>{clinicians.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
                  <label>Insurer<select className="ls-in" value={acInsurer} onChange={(e) => setAcInsurer(e.target.value)}><option value="">Self-pay</option>{insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
                  <label>Amount<input type="number" step="0.01" min="0" className="ls-in" placeholder="0.00" value={acAmount} onChange={(e) => setAcAmount(e.target.value)} /></label>
                  <label>Stage<select className="ls-in" value={acStage} onChange={(e) => setAcStage(e.target.value as typeof acStage)}><option value="tobill">To bill</option><option value="awaiting">Awaiting payment</option><option value="paid">Collected</option></select></label>
                  {acStage === "paid" && <label>Collected date<input type="date" className="ls-in" value={acPaidDate} max={today} onChange={(e) => setAcPaidDate(e.target.value)} title="When the payment came in. Books it to the right month." /></label>}
                </div>
                {cptCodes.length > 0 && (
                  <div className="cd-editcodes">
                    <span className="cd-lab">Service codes <span className="opt">sets the amount and builds the CMS-1500</span></span>
                    <div className="cd-codechips">
                      {acCodes.length === 0 && <span className="cd-nocodes">No codes yet</span>}
                      {collapseUnits(acCodes).map(({ code, units }) => (
                        <span className="cd-codechip" key={code} title={cptLabel(code)}>
                          {code}
                          <span className="cd-qty">
                            <button type="button" className="qb" aria-label={`Fewer units of ${code}`} onClick={() => bumpAcCode(code, -1)} disabled={units <= 1}>−</button>
                            <span className="qn">×{units}</span>
                            <button type="button" className="qb" aria-label={`More units of ${code}`} onClick={() => bumpAcCode(code, 1)}>+</button>
                          </span>
                          <button type="button" className="cx" aria-label={`Remove ${code}`} onClick={() => toggleAcCode(code, false)}>×</button>
                        </span>
                      ))}
                    </div>
                    <select className="ls-in" value="" onChange={(e) => { if (e.target.value) toggleAcCode(e.target.value, true); }}>
                      <option value="">+ Add a code…</option>
                      {cptCodes.filter((c) => !acCodes.includes(c.code)).map((c) => (
                        <option key={c.code} value={c.code}>{c.code} · {c.description} ({money(c.fee)})</option>
                      ))}
                    </select>
                  </div>
                )}
                {benefit && benefit.remaining <= 0 && (
                  benefit.runOut === "fullyCovered"
                    ? <p className="cd-refwarn" style={{ background: "#e5f3ec", color: "#1c6a6e" }}>✓ Benefit used up for {benefit.year} — {benefit.insurerName} now covers this charge 100% (no co-pay).</p>
                    : benefit.runOut === "clientPays"
                    ? <p className="cd-refwarn">Benefit used up for {benefit.year} — the client pays 100% of this charge.</p>
                    : <p className="cd-refwarn">⚠ {first}&apos;s insurance funds for {benefit.year} are used up ({money(Math.max(0, benefit.remaining))} of {money(benefit.amount)} left). This charge will exceed their available funds.</p>
                )}
                {acInsurer && chargeAfterReferral(acDate, profile.referral?.endDate) && (
                  <p className="cd-refwarn">⚠ This date is after the referral ends ({profile.referral?.endDate}). It won&apos;t be paid.</p>
                )}
                {acInsurer && !profile.insurance?.memberId && (
                  <div className="cd-refwarn" style={{ background: "#fff6e5", color: "#8a5a00" }}>
                    <div>No <b>Member ID</b> on file for {first}. Please add for billing purposes. (You can still save without it).</div>
                    {canEdit && (
                      <div style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <input className="ls-in" placeholder="Member / ID no." value={acMemberId} onChange={(e) => setAcMemberId(e.target.value)} style={{ maxWidth: 220 }} />
                        <button type="button" className="ls-save" disabled={busy || !acMemberId.trim()} onClick={saveMemberIdFromDos}>Save ID</button>
                      </div>
                    )}
                  </div>
                )}
                {acDateWarn && (
                  <div className="ls-doswarn">
                    <div className="ls-doswarn-h">⚠️ Check the date of service</div>
                    <p className="ls-doswarn-b">
                      {acDateWarn.future
                        ? <>The date <b>{longDateOf(acDate)}</b> is in the <b>future</b>, so the session can&apos;t have happened yet. Fix it above if that&apos;s not right.</>
                        : <>The date <b>{longDateOf(acDate)}</b> is in <b>{monthNameOf(acDate)}</b>, not the current month (<b>{monthNameOf(today)}</b>). Fix it above if that&apos;s not right.</>}
                    </p>
                    <div className="ls-doswarn-acts">
                      <button type="button" className="ls-save" onClick={() => { setAcDateOk(acDate); setAcDateWarn(null); }}>Yes, that&apos;s correct</button>
                    </div>
                  </div>
                )}
                <div className="cd-addbtns">
                  <button className="ls-save" disabled={busy} onClick={addChargeNow}>{busy ? "Adding…" : "Add charge"}</button>
                  <button className="su-del" disabled={busy} onClick={() => { setShowAdd(false); setMsg(""); }}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="su-card">
          {activity.length === 0 ? (
            <div className="bq-empty" style={{ padding: 24 }}><div className="big">No charges yet</div><div className="small">Add a date of service above, or they&apos;ll appear here once logged.</div></div>
          ) : (
            <Foldable unit="charges">
            <div className="su-tblwrap">
              <table className="su-tbl" style={{ minWidth: 700 }}>
                <thead><tr>
                  <th style={{ width: 30 }}><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all billable entries" /></th>
                  <th>Date</th><th>Clinician</th><th>Service</th><th>Insurer</th><th className="num">Fee</th><th>Status</th>
                  {canManageCharges && <th></th>}
                </tr></thead>
                <tbody>
                  {activity.map((a) => {
                    const claimable = a.stage !== "self";
                    return (
                      <Fragment key={a.id}>
                      <tr id={`ch-${a.id}`} className={`${sel.has(a.id) ? "cd-selrow" : ""}${editCharge === a.id ? " cd-editing" : ""}`}>
                        <td><input type="checkbox" checked={sel.has(a.id)} onChange={() => toggleSel(a.id)} title={isInvoicePayer(a.insurerId) ? "Bills by invoice to the payer" : claimable ? "Insured, goes on a CMS-1500" : "Self-pay, goes on an invoice"} aria-label={`Select ${a.date}`} /></td>
                        <td className="nm">{a.date}</td>
                        <td className="su-hint">{a.clinician}</td>
                        <td>{codeSummary(a.codes) || "-"}{a.codeLabel && <span className="su-hint"> · {a.codeLabel}</span>}</td>
                        <td>{a.insurer}</td>
                        <td className="num">{money(a.total)}</td>
                        <td>
                          <span className={`cd-stage ${STAGE[a.stage].cls}`}>{STAGE[a.stage].label}{a.stage === "paid" && a.paidDate ? ` ${a.paidDate}` : ""}</span>
                          {a.insurerId && chargeAfterReferral(a.date, profile.referral?.endDate) && <span className="cd-afterref" title="Date of service is after the referral end date. It won't be paid.">⚠ after referral</span>}
                          <DosNote note={billNotes[a.id] ?? a.billNote ?? ""} canEdit={canEditNote} onSave={(v) => saveBillNote(a.id, v)} />
                          {(() => {
                            // What the client owes on this specific visit: the full fee
                            // for a self-pay visit, or just the outstanding co-pay for an
                            // insured one. When there's something owed, offer a one-visit
                            // invoice PDF (that page can also email it to the client).
                            // Invoice-style payer (e.g. Poinciana): this visit bills by
                            // invoice, so always offer a direct one-visit payer invoice.
                            if (isInvoicePayer(a.insurerId)) {
                              return <a className="cd-invlink" href={`/billing/clients/${id}/invoice?type=payer&payer=${a.insurerId}&sessions=${a.id}`} title="Invoice this visit to the payer">Invoice</a>;
                            }
                            const owedCopay = Math.max(0, (a.copayDue || 0) - (a.copay || 0));
                            if (a.insurerId && owedCopay <= 0) return null;
                            const href = a.insurerId
                              ? `/billing/clients/${id}/invoice?type=copay&sessions=${a.id}`
                              : `/billing/clients/${id}/invoice?sessions=${a.id}`;
                            return <a className="cd-invlink" href={href} title={a.insurerId ? "Invoice the outstanding co-pay for this visit" : "Invoice this self-pay visit"}>Invoice</a>;
                          })()}
                        </td>
                        {canManageCharges && (
                          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                            {delCharge === a.id ? (
                              <>
                                <button className="cd-danger sm" disabled={busy} onClick={() => deleteChargeNow(a.id)}>Delete</button>
                                <button className="su-del sm" disabled={busy} onClick={() => setDelCharge(null)}>Cancel</button>
                              </>
                            ) : editCharge === a.id ? (
                              <button className="su-del sm" disabled={busy} onClick={() => setEditCharge(null)}>Close</button>
                            ) : (
                              <>
                                <button className="cd-editbtn" title="Edit this charge" onClick={() => startEditCharge(a)}>✎</button>
                                <button className="cd-xbtn" title="Delete this charge" onClick={() => setDelCharge(a.id)}>×</button>
                              </>
                            )}
                          </td>
                        )}
                      </tr>
                      {editCharge === a.id && (
                        <tr className="cd-editrow">
                          <td colSpan={canManageCharges ? 8 : 7}>
                            <div className="cd-editform">
                              <label>Date<input type="date" className="ls-in" value={ecDate} onChange={(e) => setEcDate(e.target.value)} /></label>
                              <label>Fee<input type="number" step="0.01" min="0" className="ls-in" value={ecTotal} onChange={(e) => setEcTotal(e.target.value)} /></label>
                              {cptCodes.length > 0 && (
                                <div className="cd-editcodes">
                                  <span className="cd-lab">Service codes <span className="opt">changing these re-suggests the fee</span></span>
                                  <div className="cd-codechips">
                                    {ecCodes.length === 0 && <span className="cd-nocodes">No codes yet</span>}
                                    {collapseUnits(ecCodes).map(({ code, units }) => (
                                      <span className="cd-codechip" key={code} title={cptLabel(code)}>
                                        {code}
                                        <span className="cd-qty">
                                          <button type="button" className="qb" aria-label={`Fewer units of ${code}`} onClick={() => bumpEcCode(code, -1)} disabled={units <= 1}>−</button>
                                          <span className="qn">×{units}</span>
                                          <button type="button" className="qb" aria-label={`More units of ${code}`} onClick={() => bumpEcCode(code, 1)}>+</button>
                                        </span>
                                        <button type="button" className="cx" aria-label={`Remove ${code}`} onClick={() => toggleEcCode(code, false)}>×</button>
                                      </span>
                                    ))}
                                  </div>
                                  <select className="ls-in" value="" onChange={(e) => { if (e.target.value) toggleEcCode(e.target.value, true); }}>
                                    <option value="">+ Add a code…</option>
                                    {cptCodes.filter((c) => !ecCodes.includes(c.code)).map((c) => (
                                      <option key={c.code} value={c.code}>{c.code} · {c.description} ({money(c.fee)})</option>
                                    ))}
                                  </select>
                                </div>
                              )}
                              <label>Insurer<select className="ls-in" value={ecInsurer} onChange={(e) => setEcInsurer(e.target.value)}><option value="">Self-pay</option>{insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
                              {!ecInsurer && <>
                                <label>Was it paid?<select className="ls-in" value={ecSelfPay} onChange={(e) => { const v = e.target.value as typeof ecSelfPay; setEcSelfPay(v); if (v === "paid" && !ecPaid) setEcPaid(today); }}><option value="paid">Paid in full</option><option value="owing">Owing</option><option value="waived">Waived</option><option value="probono">Pro bono</option></select></label>
                                {ecSelfPay === "owing" && <label>Collected so far<input type="number" step="0.01" min="0" className="ls-in" value={ecCopay} onChange={(e) => setEcCopay(e.target.value)} /></label>}
                                {ecSelfPay !== "waived" && ecSelfPay !== "probono" && <label>Paid date <span className="opt">when collected</span><input type="date" className="ls-in" value={ecPaid} max={today} onChange={(e) => setEcPaid(e.target.value)} title="When the self-pay money was collected. Set independently of the date of service." /></label>}
                              </>}
                              {ecInsurer && <>
                                <label>Co-pay due<input type="number" step="0.01" min="0" className="ls-in" value={ecDue} onChange={(e) => setEcDue(e.target.value)} /></label>
                                <label>Co-pay collected<input type="number" step="0.01" min="0" className="ls-in" value={ecCopay} onChange={(e) => setEcCopay(e.target.value)} disabled={ecCopayWaived} /></label>
                                <label className="cd-copaywaive"><input type="checkbox" checked={ecCopayWaived} onChange={(e) => { setEcCopayWaived(e.target.checked); if (e.target.checked) setEcCopay("0"); }} /> Co-pay waived <span className="opt">written off, not chased</span></label>
                                <label>Status<select className="ls-in" value={ecStage} onChange={(e) => { const v = e.target.value as typeof ecStage; setEcStage(v); if (v === "paid" && !ecPaid) setEcPaid(today); }}><option value="tobill">To bill</option><option value="awaiting">Awaiting payment</option><option value="paid">Collected</option><option value="writeoff">Contractual write-off</option><option value="writedown">Write down</option></select></label>
                                {ecStage !== "tobill" && <label>Billed date<input type="date" className="ls-in" value={ecBilled} max={today} onChange={(e) => setEcBilled(e.target.value)} title="When this claim was submitted to the insurer. Back-date to the real date if needed." /></label>}
                                {ecStage === "paid" && <label>Paid date<input type="date" className="ls-in" value={ecPaid} max={today} onChange={(e) => setEcPaid(e.target.value)} title="When the insurer settled. Drives the payout month." /></label>}
                                {(ecStage === "writeoff" || ecStage === "writedown") && <>
                                  <label>Amount is<select className="ls-in" value={ecAdjMode} onChange={(e) => setEcAdjMode(e.target.value as typeof ecAdjMode)}><option value="adjusted">{ecStage === "writeoff" ? "Written off" : "Written down"}</option><option value="collected">Collected</option></select></label>
                                  <label>{ecAdjMode === "adjusted" ? (ecStage === "writeoff" ? "Written off" : "Written down") : "Collected"}<input type="number" step="0.01" min="0" className="ls-in" value={ecAdjAmt} onChange={(e) => setEcAdjAmt(e.target.value)} placeholder="0.00" /></label>
                                  <label>Settled date<input type="date" className="ls-in" value={ecPaid} max={today} onChange={(e) => setEcPaid(e.target.value)} title="When this claim was settled. Drives the month it lands in." /></label>
                                  <div className="cd-adjnote">Of {money(ecBilledInsurance)} billed: collected <b>{money(ecInsuranceCollected())}</b>, {ecStage === "writeoff" ? "written off" : "written down"} <b>{money(round2(ecBilledInsurance - ecInsuranceCollected()))}</b>. Only the collected part pays out; the rest tracks in its own bucket, not with waived co-pays.</div>
                                </>}
                              </>}
                              <div className="cd-editactions">
                                <button className="ls-save sm" disabled={busy} onClick={() => saveEditCharge(a.id)}>{busy ? "Saving…" : "Save change"}</button>
                                <button className="su-del sm" disabled={busy} onClick={() => setEditCharge(null)}>Cancel</button>
                                {msg && <span className="ls-err" style={{ marginLeft: 6 }}>{msg}</span>}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr><td colSpan={5} className="num" style={{ fontWeight: 700 }}>Total</td><td className="num" style={{ fontWeight: 700 }}>{money(activityTotal)}</td><td colSpan={canManageCharges ? 2 : 1}></td></tr>
                </tfoot>
              </table>
            </div>
            </Foldable>
          )}
        </div>
      </div>

      {/* ---- Emails sent (collapsible) ---- */}
      <div className="su-sec">
        <div className="su-sechead cd-foldhead" role="button" tabIndex={0} aria-expanded={showEmails} onClick={() => setShowEmails((o) => !o)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShowEmails((o) => !o); } }}>
          <h2 className="su-sech">Emails sent{sentEmails.length > 0 && <span className="su-tag">{sentEmails.length}</span>}</h2>
          <span className="cd-foldchev">{showEmails ? "Hide ▾" : "Show ▸"}</span>
        </div>
        {showEmails && (<>
        <p className="su-hint" style={{ margin: "0 0 8px" }}>Every email the system has sent this client, most recent first.</p>
        {sentEmails.length === 0 ? (
          <p className="cd-emails-empty">Nothing emailed yet. Every email the system sends this client (bookings, reminders, invoices and more) is recorded here.</p>
        ) : (
          <ul className="cd-emails">
            {sentEmails.map((e) => (
              <li key={e.id} className={e.ok ? "" : "failed"}>
                <span className={`cd-em-badge ${e.ok ? "ok" : "bad"}`}>{e.ok ? "Sent" : "Failed"}</span>
                <span className="cd-em-main">
                  <span className="cd-em-subj"><span style={{ display: "inline-block", fontSize: 10.5, fontWeight: 700, letterSpacing: ".03em", textTransform: "uppercase", color: "var(--muted, #7f8d90)", background: "var(--chip-bg, #eef2f1)", borderRadius: 5, padding: "1px 6px", marginRight: 7, verticalAlign: "middle" }}>{emailKindLabel(e.kind)}</span>{e.subject}</span>
                  <span className="cd-em-meta">to {e.to}{e.payer ? ` · ${e.payer}` : ""}{e.invoiceNo ? ` · invoice ${e.invoiceNo}` : ""}{e.amount != null ? ` · ${money(e.amount)}` : ""}</span>
                  {!e.ok && e.reason && <span className="cd-em-reason">{e.reason}</span>}
                </span>
                <span className="cd-em-when">{fmtWhen(e.at)}<span className="cd-em-by">{e.byName}</span></span>
              </li>
            ))}
          </ul>
        )}
        </>)}
      </div>

      {/* ---- Record history (audit trail of every change) — collapsible ---- */}
      <div className="su-sec">
        <div className="su-sechead cd-foldhead" role="button" tabIndex={0} aria-expanded={showHistory} onClick={() => setShowHistory((o) => !o)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShowHistory((o) => !o); } }}>
          <h2 className="su-sech">Record history{history.length > 0 && <span className="su-tag">{history.length}</span>}</h2>
          <span className="cd-foldchev">{showHistory ? "Hide ▾" : "Show ▸"}</span>
        </div>
        {showHistory && (<>
        <p className="su-hint" style={{ margin: "0 0 8px" }}>Every change to this client&apos;s record and charges — who and when. Views aren&apos;t listed.</p>
        {history.length === 0 ? (
          <p className="cd-emails-empty">No changes recorded yet. Edits to the record, charges, referral, notes and documents show here.</p>
        ) : (
          <ul className="cd-hist">
            {history.map((h) => (
              <li key={h.id}>
                <span className={`cd-hist-act ${h.action}`}>{h.action === "delete" ? "Removed" : h.action === "create" ? "Added" : h.action === "notes" ? "Note" : h.action === "status" ? "Status" : "Edit"}</span>
                <span className="cd-hist-main">{h.detail}</span>
                <span className="cd-hist-when">{fmtWhen(h.at)}<span className="cd-em-by">{h.byName}</span></span>
              </li>
            ))}
          </ul>
        )}
        </>)}
      </div>
    </div>
  );
}
