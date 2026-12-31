import Link from "next/link";
import IntakeForm, { type ClinicianLite } from "@/components/IntakeForm";
import ForceLightTheme from "@/components/ForceLightTheme";
import { CLINICIANS, DEMO_CLINICIAN_ID } from "@/lib/clinicians";
import { buildSections, clientLabel } from "@/lib/forms";
import { listInsurers } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function IntakePage({
  searchParams,
}: {
  searchParams: Promise<{ clinician?: string; form?: string; couple?: string; preview?: string }>;
}) {
  const params = await searchParams;
  // The practice's active insurers power the Insurer dropdown on the insurance
  // section, so a client picks a real insurer instead of typing a name. Best
  // effort: if it can't load, the field falls back to a free-text box.
  let insurerNames: string[] = [];
  try {
    insurerNames = (await listInsurers())
      .filter((i) => i.active && i.name.trim())
      .map((i) => i.name.trim());
  } catch {
    insurerNames = [];
  }
  // `intakeHidden` keeps an account out of the browsable clinician list, but a
  // direct link to it (e.g. the admin previewing their own form) must still work.
  // The demo/training account is never offered to the public here either.
  const clinicians: ClinicianLite[] = CLINICIANS.filter(
    (c) => c.id === params.clinician || (!c.intakeHidden && c.id !== DEMO_CLINICIAN_ID)
  ).map((c) => ({
    id: c.id,
    name: c.name,
    credentials: c.credentials,
    forms: c.forms.map((key) => ({
      key,
      label: clientLabel(key), // the client-facing form name
      sections: buildSections(key, c.extraSections, insurerNames),
    })),
  }));

  return (
    <div className="container container-form">
      <ForceLightTheme />
      {params.preview && (
        <div className="preview-bar no-print">
          <span>👁 Preview — this is how the form looks to clients.</span>
          <Link href="/dashboard">← Back to dashboard</Link>
        </div>
      )}
      <IntakeForm
        clinicians={clinicians}
        initialClinicianId={params.clinician}
        initialFormKey={params.couple ? "couples" : params.form}
        coupleId={params.couple}
      />
    </div>
  );
}
