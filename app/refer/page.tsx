import { publicBookableClinicians } from "@/lib/clinicians";
import { getPracticeConfig } from "@/lib/billing";
import ReferralPortalForm from "@/components/ReferralPortalForm";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Refer a patient · The Institute for Essential Care",
  description: "Refer a patient to The Institute for Essential Care. Submit the patient's details and any supporting documents securely.",
};

// PUBLIC referral portal. An outside party (GP, clinic, agency) submits a new
// patient referral and attaches any supporting files. It lands in the practice's
// Authorizations queue as a pending referral for the owner to review. Renders
// light + chrome-off (theme-init.js), like the booking and intake flows.
export default async function ReferPage() {
  const [cfg, clinicians] = await Promise.all([getPracticeConfig(), Promise.resolve(publicBookableClinicians())]);
  return (
    <ReferralPortalForm
      practiceName={cfg.provider?.practiceName || "The Institute for Essential Care"}
      clinicians={clinicians.map((c) => ({ id: c.id, name: c.name, credentials: c.credentials }))}
    />
  );
}
