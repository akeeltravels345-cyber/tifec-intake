// =============================================================================
// Coordinate layout for the HSA 3-page Outpatient Mental Health / Chemical
// Dependency Authorization form. GOVERNMENT form: the print is a pixel-exact
// overlay on the ORIGINAL blank PDF (public/forms/hsa-authorization.pdf), which
// we cleaned of a prior copy's red pen annotations. Only typed data + X ticks
// are stamped on top, at the coordinates below (measured with pymupdf, top-left
// origin, US Letter 612x792).
//
// The form is driven entirely by this data: the PDF engine (authFormPdf.ts)
// iterates CHECKS/FIELDS and stamps them; the on-screen editor renders the same
// sections so the clinician can edit every box and line. Add/adjust a field by
// editing the coordinate here - no engine change needed.
// =============================================================================

export interface CheckDef {
  id: string;
  label: string;
  page: number; // 0-based
  x: number;    // ☐ glyph top-left (pt from top-left)
  y: number;
}
export interface FieldDef {
  id: string;
  label: string;
  page: number;
  x: number;    // start of the answer line
  y: number;    // line top (baseline is y + ~8)
  w: number;    // usable width (for truncation)
  size?: number;
  multiline?: number; // number of stacked lines (y step 10.3) for big text areas
}
export interface SectionDef {
  title: string;
  note?: string;
  checks?: CheckDef[];
  fields?: FieldDef[];
  radio?: string; // if set, the checks in this section are mutually exclusive in the editor
}

// Three baked-in default ticks survived from the template's content stream
// (Treatment Objectives = Mental Health, discharge recommended = No, medication
// compliance = N/A). We keep them as editable DEFAULTS: they show unless the
// clinician clears them, in which case the engine paints a small white patch
// over just the tick (keeping the box outline). These are their box glyph boxes.
export const BAKED_DEFAULT_TICKS: Record<string, { page: number; x: number; y: number }> = {
  objMentalHealth: { page: 1, x: 34.4, y: 254.1 },
  dischargeNo: { page: 1, x: 550.6, y: 494.7 },
  complianceNA: { page: 1, x: 391.2, y: 555.3 },
};

// ---- Page 1 ----------------------------------------------------------------
const PAGE1: SectionDef[] = [
  {
    title: "Request",
    fields: [
      { id: "mrn", label: "MRN", page: 0, x: 60, y: 49, w: 230 },
      { id: "durationOther", label: "Duration — other", page: 0, x: 548, y: 62.8, w: 55 },
    ],
    checks: [
      { id: "choiceReferral", label: "Referral Request", page: 0, x: 436, y: 50.8 },
      { id: "choiceAuthorization", label: "Authorization", page: 0, x: 519.4, y: 50.1 },
      { id: "durSessions", label: "Sessions", page: 0, x: 288, y: 62.8 },
      { id: "dur1month", label: "1 month", page: 0, x: 338.9, y: 62.8 },
      { id: "dur2months", label: "2 months", page: 0, x: 374.2, y: 62.8 },
      { id: "dur3months", label: "3 months", page: 0, x: 412.8, y: 62.8 },
      { id: "dur6months", label: "6 Months", page: 0, x: 451.4, y: 62.8 },
      { id: "dur1year", label: "1 year", page: 0, x: 490.1, y: 62.8 },
      { id: "durOther", label: "Other", page: 0, x: 520, y: 62.8 },
    ],
  },
  {
    title: "Patient",
    fields: [
      { id: "patientName", label: "Patient Name", page: 0, x: 165, y: 108, w: 150 },
      { id: "patientAddress", label: "Patient Address", page: 0, x: 165, y: 119, w: 150 },
      { id: "subscriberName", label: "Subscriber Name", page: 0, x: 165, y: 141, w: 150 },
      { id: "healthPlanName", label: "Health Plan Name", page: 0, x: 165, y: 152, w: 150 },
      { id: "healthPlanGroup", label: "Health Plan/Group Number", page: 0, x: 165, y: 163, w: 150 },
      { id: "memberId", label: "Member ID", page: 0, x: 165, y: 174, w: 150 },
      { id: "patientDob", label: "Patient DOB", page: 0, x: 165, y: 185, w: 150 },
    ],
    checks: [
      { id: "courtYes", label: "Court ordered — Yes", page: 0, x: 164, y: 196 },
      { id: "courtNo", label: "Court ordered — No", page: 0, x: 194, y: 196 },
    ],
  },
  {
    title: "Provider",
    fields: [
      { id: "providerName", label: "Provider Name", page: 0, x: 410, y: 108, w: 148 },
      { id: "degreeLicense", label: "Degree/License Type", page: 0, x: 410, y: 119, w: 148 },
      { id: "clinicName", label: "Clinic Name", page: 0, x: 410, y: 131, w: 148 },
      { id: "mailingAddress", label: "Mailing Address", page: 0, x: 410, y: 141, w: 148 },
      { id: "providerFax", label: "Fax", page: 0, x: 410, y: 152, w: 148 },
      { id: "hpcFacility", label: "HPC Facility #", page: 0, x: 410, y: 163, w: 148 },
      { id: "providerPhone", label: "Provider Phone", page: 0, x: 410, y: 174, w: 148 },
      { id: "providerFax2", label: "Provider Fax", page: 0, x: 410, y: 185, w: 148 },
      { id: "providerEmail", label: "Provider Email", page: 0, x: 410, y: 196, w: 148 },
    ],
  },
  {
    title: "Summary Report (auto-filled from the calendar; edit as needed)",
    fields: [
      { id: "sessionsAttended", label: "# sessions attended since last renewal", page: 0, x: 183, y: 228, w: 130 },
      { id: "sessionsMissed", label: "# sessions missed since last renewal", page: 0, x: 183, y: 238, w: 130 },
      { id: "reasonMissed", label: "Reason for missed sessions", page: 0, x: 183, y: 248, w: 130 },
      { id: "frequency", label: "Frequency of sessions & # of hours", page: 0, x: 183, y: 259, w: 130 },
      { id: "firstVisit", label: "Date 1st visit", page: 0, x: 183, y: 270, w: 130 },
      { id: "recentVisit", label: "Date of most recent visit", page: 0, x: 183, y: 281, w: 130 },
    ],
  },
  {
    title: "DSM-V Diagnosis",
    fields: [
      { id: "dxPrimary", label: "Primary", page: 0, x: 356, y: 238, w: 200 },
      { id: "dxSecondary", label: "Secondary", page: 0, x: 366, y: 248, w: 190 },
      { id: "dxProvisional", label: "Provisional or R/O", page: 0, x: 389, y: 259, w: 167 },
    ],
    checks: [
      { id: "roiSignedYes", label: "Release of information signed — Yes", page: 0, x: 439, y: 281 },
      { id: "roiSignedNo", label: "Release of information signed — No", page: 0, x: 465, y: 281 },
    ],
  },
  {
    title: "Mental Health — Prior Treatment / Outcome",
    fields: [
      { id: "mhOutpatient", label: "MH Outpatient (episodes)", page: 0, x: 178, y: 305, w: 20 },
      { id: "mhInpatient", label: "MH Inpatient", page: 0, x: 231, y: 305, w: 20 },
      { id: "mhPhp", label: "MH PHP", page: 0, x: 258, y: 305, w: 20 },
      { id: "mhIop", label: "MH IOP", page: 0, x: 289, y: 305, w: 20 },
      { id: "mhDhp", label: "MH DHP", page: 0, x: 322, y: 305, w: 20 },
      { id: "cdOutpatient", label: "CD Outpatient", page: 0, x: 179, y: 316, w: 20 },
      { id: "cdInpatient", label: "CD Inpatient", page: 0, x: 232, y: 316, w: 20 },
      { id: "cdPhp", label: "CD PHP", page: 0, x: 259, y: 316, w: 20 },
      { id: "cdIop", label: "CD IOP", page: 0, x: 290, y: 316, w: 20 },
      { id: "cdDhp", label: "CD DHP", page: 0, x: 323, y: 316, w: 20 },
      { id: "outcomeAma", label: "Outcome — AMA discharge", page: 0, x: 194, y: 326, w: 30 },
      { id: "outcomeStillUsing", label: "Completed Treatment / still using", page: 0, x: 330, y: 326, w: 30 },
      { id: "outcomeSober", label: "Completed Treatment / Sober", page: 0, x: 200, y: 337, w: 35 },
    ],
    checks: [
      { id: "cdSupportYes", label: "Active in CD Support Group — Yes", page: 0, x: 334, y: 337 },
      { id: "cdSupportNo", label: "Active in CD Support Group — No", page: 0, x: 360, y: 337 },
    ],
  },
  {
    title: "Current Symptoms — Mood",
    checks: [
      { id: "moodSad", label: "Sad", page: 0, x: 84, y: 372.6 },
      { id: "moodElated", label: "Elated", page: 0, x: 120.5, y: 372.6 },
      { id: "moodHopeless", label: "Hopeless", page: 0, x: 156.6, y: 372.6 },
      { id: "moodLowEnergy", label: "Low Energy", page: 0, x: 210.7, y: 372.6 },
      { id: "moodPoorConc", label: "Poor Concentration", page: 0, x: 264.7, y: 372.6 },
      { id: "moodAngry", label: "Angry", page: 0, x: 343.6, y: 372.6 },
      { id: "moodAppropriate", label: "Appropriate", page: 0, x: 378, y: 372.6 },
      { id: "moodNoProblem", label: "No Problem", page: 0, x: 431.3, y: 372.6 },
      { id: "moodOther", label: "Other", page: 0, x: 485.4, y: 372.6 },
    ],
    fields: [{ id: "moodOtherText", label: "Mood — other", page: 0, x: 500, y: 372.6, w: 60 }],
  },
  {
    title: "Current Symptoms — Anxiety",
    checks: [
      { id: "anxWorry", label: "Worry", page: 0, x: 84, y: 386 },
      { id: "anxPanic", label: "Panic", page: 0, x: 120.8, y: 386 },
      { id: "anxFearfulness", label: "Fearfulness", page: 0, x: 156.6, y: 386 },
      { id: "anxCompulsive", label: "Compulsive", page: 0, x: 210.2, y: 386 },
      { id: "anxNone", label: "None", page: 0, x: 266, y: 386 },
      { id: "anxOther", label: "Other", page: 0, x: 298.8, y: 386 },
    ],
    fields: [{ id: "anxOtherText", label: "Anxiety — other", page: 0, x: 325, y: 386, w: 120 }],
  },
  {
    title: "Current Symptoms — Thought",
    checks: [
      { id: "thtDelusions", label: "Delusions", page: 0, x: 84, y: 399.6 },
      { id: "thtHallucinations", label: "Hallucinations", page: 0, x: 137.6, y: 399.6 },
      { id: "thtDisorgSpeech", label: "Disorganized Speech", page: 0, x: 211.1, y: 399.6 },
      { id: "thtObsessive", label: "Obsessive", page: 0, x: 294.2, y: 399.6 },
      { id: "thtDistractible", label: "Distractible", page: 0, x: 345.8, y: 399.6 },
      { id: "thtNoProblems", label: "No Problems", page: 0, x: 399.5, y: 399.6 },
      { id: "thtOther", label: "Other", page: 0, x: 459.4, y: 399.6 },
    ],
    fields: [{ id: "thtOtherText", label: "Thought — other", page: 0, x: 486, y: 399.6, w: 74 }],
  },
  {
    title: "Current Symptoms — Behavior",
    checks: [
      { id: "behAggressive", label: "Aggressive", page: 0, x: 84, y: 413 },
      { id: "behTruant", label: "Truant", page: 0, x: 135.7, y: 413 },
      { id: "behRunaway", label: "Runaway", page: 0, x: 172.1, y: 413 },
      { id: "behDisorg", label: "Disorganized Behaviour", page: 0, x: 218, y: 413 },
      { id: "behCompulsive", label: "Compulsive", page: 0, x: 323.9, y: 413 },
      { id: "behHyperactive", label: "Hyperactive", page: 0, x: 402.1, y: 413 },
      { id: "behOther", label: "Other", page: 0, x: 458.3, y: 413 },
    ],
    fields: [{ id: "behOtherText", label: "Behavior — other", page: 0, x: 485, y: 413, w: 75 }],
  },
  {
    title: "Sleep / Appetite",
    fields: [
      { id: "sleepProblems", label: "Sleep Problems, describe", page: 0, x: 232, y: 427, w: 240 },
      { id: "appetiteProblems", label: "Appetite Problems, describe", page: 0, x: 625 - 141, y: 427, w: 0 }, // placeholder, fixed below
    ],
  },
  {
    title: "Psychosocial",
    checks: [
      { id: "psEconomic", label: "Economic Problems", page: 0, x: 34.4, y: 462.7 },
      { id: "psHousing", label: "Housing Problems", page: 0, x: 34.4, y: 476.1 },
      { id: "psOccupational", label: "Occupational", page: 0, x: 34.4, y: 489.5 },
      { id: "psOther", label: "Other Psychosocial Problems", page: 0, x: 34.4, y: 503 },
      { id: "psAccessHealth", label: "Problems accessing health services", page: 0, x: 34.4, y: 516.4 },
      { id: "psLegal", label: "Problems related to interactions with legal/criminal system", page: 0, x: 34.4, y: 540.9 },
      { id: "psSocialEnv", label: "Problems related to social environment", page: 0, x: 34.4, y: 566.3 },
    ],
    fields: [
      { id: "targetProblems", label: "Target Problems / Symptoms", page: 0, x: 158, y: 489, w: 108, multiline: 6 },
    ],
  },
  {
    title: "Risk — Suicidality",
    checks: [
      { id: "suiNone", label: "None", page: 0, x: 275.2, y: 476.1 },
      { id: "suiIdeation", label: "Ideation", page: 0, x: 275.2, y: 489.5 },
      { id: "suiPlan", label: "Plan", page: 0, x: 275.2, y: 503 },
      { id: "suiIntentWo", label: "Intent w/o means", page: 0, x: 275.2, y: 516.4 },
      { id: "suiIntentW", label: "Intent w/ means", page: 0, x: 275.2, y: 529.9 },
      { id: "suiIdeationPast", label: "Ideation in past year", page: 0, x: 275.2, y: 543.2 },
      { id: "suiAttemptPast", label: "Attempt in past year", page: 0, x: 275.2, y: 556.6 },
      { id: "suiFamilyHx", label: "Family/peer history of completed suicide", page: 0, x: 275.2, y: 570.1 },
      { id: "suiSafetyPlan", label: "Safety plan in place", page: 0, x: 275.2, y: 595.4 },
      { id: "suiDeclinedSafety", label: "Declined safety plan", page: 0, x: 275.2, y: 608.8 },
    ],
  },
  {
    title: "Risk — Homicidality / Other / Substance (verify placement before go-live)",
    checks: [
      { id: "homNone", label: "Homicidality — None", page: 0, x: 381.5, y: 476.1 },
      { id: "homIdeation", label: "Homicidality — Ideation", page: 0, x: 381.5, y: 489.5 },
      { id: "riskHxAbuse", label: "Hx physical and/or sexual abuse", page: 0, x: 383.5, y: 514.2 },
      { id: "riskAnorexia", label: "Anorexia", page: 0, x: 381.5, y: 539.5 },
      { id: "riskBulimia", label: "Bulimia", page: 0, x: 425.8, y: 539.5 },
      { id: "riskBingeEating", label: "Binge eating", page: 0, x: 381.5, y: 552.8 },
      { id: "riskChildElder", label: "Child/elder neglect", page: 0, x: 381.5, y: 566.3 },
      { id: "subAssessedYes", label: "Substance assessed — Yes", page: 0, x: 514.8, y: 488 },
      { id: "subAssessedNo", label: "Substance assessed — No", page: 0, x: 542.6, y: 488 },
      { id: "subProblemYes", label: "Substance problem — Yes", page: 0, x: 514.2, y: 500.7 },
      { id: "subProblemNo", label: "Substance problem — No", page: 0, x: 542.2, y: 500.7 },
      { id: "subCurrentAbuse", label: "Current abuse/dependence", page: 0, x: 480.7, y: 538.6 },
      { id: "subByFamily", label: "By family/significant other", page: 0, x: 482.8, y: 563.3 },
    ],
    fields: [{ id: "drugsOfChoice", label: "If yes, drugs of choice", page: 0, x: 480.7, y: 525, w: 78 }],
  },
  {
    title: "Allied Health — Services Provided",
    checks: [
      { id: "ahSlt", label: "Speech-Language Therapy", page: 0, x: 34.4, y: 645.1 },
      { id: "ahOt", label: "Occupational Therapy", page: 0, x: 34.4, y: 658.5 },
      { id: "ahAba", label: "ABA Therapy", page: 0, x: 34.4, y: 671.9 },
      { id: "ahPt", label: "Physical Therapy", page: 0, x: 34.4, y: 685.5 },
      { id: "ahOther", label: "Other", page: 0, x: 34.4, y: 697.1 },
    ],
    fields: [{ id: "ahOtherText", label: "Allied — other", page: 0, x: 70, y: 697.1, w: 130 }],
  },
  {
    title: "Allied Health — Primary Areas of Concern",
    checks: [
      { id: "acExecutive", label: "Executive Functions", page: 0, x: 178.4, y: 645.1 },
      { id: "acSocial", label: "Social", page: 0, x: 178.4, y: 658.5 },
      { id: "acAdaptive", label: "Adaptive / Life Skills", page: 0, x: 178.4, y: 671.9 },
      { id: "acPlay", label: "Play", page: 0, x: 178.4, y: 685.4 },
      { id: "acCognition", label: "Cognition", page: 0, x: 178.4, y: 698.8 },
      { id: "acSensory", label: "Sensory Processing", page: 0, x: 178.4, y: 712.3 },
      { id: "acVisuospatial", label: "Visuospatial", page: 0, x: 178.4, y: 725.7 },
      { id: "acTrauma", label: "Trauma / Relational", page: 0, x: 303.6, y: 645.1 },
      { id: "acEmotional", label: "Emotional Regulation", page: 0, x: 303.6, y: 658.5 },
      { id: "acPraxis", label: "Praxis", page: 0, x: 303.6, y: 671.9 },
      { id: "acMotor", label: "Motor (Specify)", page: 0, x: 303.6, y: 685.4 },
      { id: "acMotorOral", label: "Motor — Oral", page: 0, x: 319.9, y: 698.1 },
      { id: "acMotorOcular", label: "Motor — Ocular", page: 0, x: 345, y: 698.8 },
      { id: "acMotorGross", label: "Motor — Gross", page: 0, x: 379.9, y: 698.8 },
      { id: "acMotorFine", label: "Motor — Fine", page: 0, x: 412.7, y: 698.8 },
      { id: "acInterfering", label: "Interfering Behaviors (Specify)", page: 0, x: 303.6, y: 712.3 },
      { id: "acRestrictive", label: "Interfering — Restrictive", page: 0, x: 317.9, y: 725.7 },
      { id: "acDangerous", label: "Interfering — Dangerous", page: 0, x: 365.5, y: 725.7 },
      { id: "acLanguage", label: "Language & Communication", page: 0, x: 466.6, y: 645.1 },
      { id: "acPreverbal", label: "Preverbal", page: 0, x: 480.9, y: 658.5 },
      { id: "acReceptive", label: "Receptive", page: 0, x: 480.9, y: 671.9 },
      { id: "acExpressive", label: "Expressive", page: 0, x: 480.9, y: 685.4 },
      { id: "acArticulation", label: "Articulation/Phonology", page: 0, x: 480.9, y: 698.8 },
      { id: "acVoice", label: "Voice", page: 0, x: 480.9, y: 712.3 },
      { id: "acConcernOther", label: "Other", page: 0, x: 466.6, y: 725.7 },
    ],
    fields: [{ id: "acConcernOtherText", label: "Concern — other", page: 0, x: 500, y: 725.7, w: 60 }],
  },
];

// ---- Page 2 ----------------------------------------------------------------
const PAGE2: SectionDef[] = [
  {
    title: "Goals (Expected Outcome & Prognosis)",
    checks: [
      { id: "goalNormal", label: "Return to normal functioning", page: 1, x: 34.4, y: 63.9 },
      { id: "goalRelieve", label: "Relieve acute symptoms, return to baseline functioning", page: 1, x: 34.4, y: 74.9 },
      { id: "goalImprove", label: "Expect improvement, anticipate less than normal functioning", page: 1, x: 275.2, y: 63.2 },
      { id: "goalMaintain", label: "Maintain current status/prevent deterioration", page: 1, x: 275.2, y: 74.9 },
    ],
  },
  {
    title: "Summary of Progress",
    fields: [
      { id: "summaryProgress", label: "Summary of progress", page: 1, x: 34.4, y: 106.7, w: 524, multiline: 11 },
      { id: "factorsImpacted", label: "Factors that may have impacted progress", page: 1, x: 174.4, y: 220.2, w: 384 },
    ],
  },
  {
    title: "Treatment Objectives",
    checks: [
      { id: "objMentalHealth", label: "Mental Health", page: 1, x: 34.4, y: 254.1 },
      { id: "objAlliedHealth", label: "Allied Health (Progress Report attached)", page: 1, x: 95.4, y: 254.1 },
    ],
    fields: [
      // 3 rows x 4 columns. Grid rules (pt): cols 28.8|208.8|411.4|496.8|582.8;
      // row baselines just above the rules at 288.7 / 299.5 / 310.3.
      { id: "obj1a", label: "Objective 1", page: 1, x: 32, y: 279, w: 172, size: 8 },
      { id: "obj1b", label: "Intervention 1", page: 1, x: 212, y: 279, w: 195, size: 8 },
      { id: "obj1c", label: "Progress 1", page: 1, x: 415, y: 279, w: 78, size: 8 },
      { id: "obj1d", label: "Resolution 1", page: 1, x: 500, y: 279, w: 80, size: 8 },
      { id: "obj2a", label: "Objective 2", page: 1, x: 32, y: 290, w: 172, size: 8 },
      { id: "obj2b", label: "Intervention 2", page: 1, x: 212, y: 290, w: 195, size: 8 },
      { id: "obj2c", label: "Progress 2", page: 1, x: 415, y: 290, w: 78, size: 8 },
      { id: "obj2d", label: "Resolution 2", page: 1, x: 500, y: 290, w: 80, size: 8 },
      { id: "obj3a", label: "Objective 3", page: 1, x: 32, y: 301, w: 172, size: 8 },
      { id: "obj3b", label: "Intervention 3", page: 1, x: 212, y: 301, w: 195, size: 8 },
      { id: "obj3c", label: "Progress 3", page: 1, x: 415, y: 301, w: 78, size: 8 },
      { id: "obj3d", label: "Resolution 3", page: 1, x: 500, y: 301, w: 80, size: 8 },
    ],
  },
  {
    title: "Treatment Delivery",
    fields: [{ id: "modality", label: "Modality", page: 1, x: 165, y: 328.9, w: 393 }],
    checks: [
      { id: "familyYes", label: "If child/adolescent, family involved — Yes", page: 1, x: 167.6, y: 350.1 },
      { id: "familyNo", label: "If child/adolescent, family involved — No", page: 1, x: 195.6, y: 350.1 },
    ],
  },
  {
    title: "Family involvement — Explain",
    fields: [{ id: "familyExplain", label: "Explain", page: 1, x: 380.5, y: 349.5, w: 178 }],
  },
  {
    title: "Treatment Hours Request",
    fields: [
      { id: "hoursDateFrom", label: "Dates from", page: 1, x: 79.6, y: 395.9, w: 95 },
      { id: "hoursDateTo", label: "Dates to", page: 1, x: 189, y: 395.9, w: 110 },
      // table rows: Description | CPT | Hours | Frequency. Grid rules (pt): cols
      // 28.9|127.7|198.6|241.1|319.3; row baselines above rules 436.8/451.1/465.4.
      { id: "hr1desc", label: "Description 1", page: 1, x: 32, y: 427.5, w: 92, size: 8 },
      { id: "hr1cpt", label: "CPT 1", page: 1, x: 131, y: 427.5, w: 64, size: 8 },
      { id: "hr1hrs", label: "Hours 1", page: 1, x: 202, y: 427.5, w: 37, size: 8 },
      { id: "hr1freq", label: "Frequency 1", page: 1, x: 245, y: 427.5, w: 72, size: 8 },
      { id: "hr2desc", label: "Description 2", page: 1, x: 32, y: 442, w: 92, size: 8 },
      { id: "hr2cpt", label: "CPT 2", page: 1, x: 131, y: 442, w: 64, size: 8 },
      { id: "hr2hrs", label: "Hours 2", page: 1, x: 202, y: 442, w: 37, size: 8 },
      { id: "hr2freq", label: "Frequency 2", page: 1, x: 245, y: 442, w: 72, size: 8 },
      { id: "hr3desc", label: "Description 3", page: 1, x: 32, y: 456.5, w: 92, size: 8 },
      { id: "hr3cpt", label: "CPT 3", page: 1, x: 131, y: 456.5, w: 64, size: 8 },
      { id: "hr3hrs", label: "Hours 3", page: 1, x: 202, y: 456.5, w: 37, size: 8 },
      { id: "hr3freq", label: "Frequency 3", page: 1, x: 245, y: 456.5, w: 72, size: 8 },
    ],
  },
  {
    title: "Discharge Criteria & Estimated # Sessions to Completion",
    fields: [{ id: "dischargeCriteria", label: "Discharge criteria", page: 1, x: 360.2, y: 395.9, w: 198, multiline: 7 }],
    checks: [
      { id: "dischargeYes", label: "Is discharge clinically recommended — Yes", page: 1, x: 522.6, y: 494.7 },
      { id: "dischargeNo", label: "Is discharge clinically recommended — No", page: 1, x: 550.6, y: 494.7 },
    ],
  },
  {
    title: "Medication",
    fields: [
      { id: "prescribingMd", label: "Prescribing M.D. Name", page: 1, x: 481.6, y: 522.7, w: 77 },
      { id: "medicationsList", label: "List all relevant current medications/dose", page: 1, x: 310, y: 534, w: 248 },
    ],
    checks: [
      { id: "medEvalYes", label: "Evaluated for psychiatric meds in last 12 months — Yes", page: 1, x: 271.2, y: 522.7 },
      { id: "medEvalNo", label: "Evaluated for psychiatric meds in last 12 months — No", page: 1, x: 299, y: 522.7 },
      { id: "medRefused", label: "Patient refused", page: 1, x: 325.7, y: 522.7 },
      { id: "complianceYes", label: "Compliant with psychotropic as prescribed — Yes", page: 1, x: 336.7, y: 554.6 },
      { id: "complianceNo", label: "Compliant with psychotropic as prescribed — No", page: 1, x: 366.6, y: 554.6 },
      { id: "complianceNA", label: "Compliant with psychotropic as prescribed — N/A", page: 1, x: 391.2, y: 555.3 },
    ],
  },
];

// MRN also prints at the top of pages 2 and 3 (same value).
export const MRN_ON_PAGES: { page: number; x: number; y: number }[] = [
  { page: 1, x: 60, y: 24.6 },
  { page: 2, x: 60, y: 24.6 },
];

export const AUTH_SECTIONS: SectionDef[] = [...PAGE1, ...PAGE2];

// Fix the appetite field width/x (right column, mirror of sleep).
const appetite = AUTH_SECTIONS.flatMap((s) => s.fields ?? []).find((f) => f.id === "appetiteProblems");
if (appetite) { appetite.x = 492; appetite.w = 66; }

export const ALL_CHECKS: CheckDef[] = AUTH_SECTIONS.flatMap((s) => s.checks ?? []);
export const ALL_FIELDS: FieldDef[] = AUTH_SECTIONS.flatMap((s) => s.fields ?? []);
