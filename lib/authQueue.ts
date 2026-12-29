// =============================================================================
// Authorizations work queue (owner/admin). Surfaces clients who need an insurer
// authorization because their referral is expiring or has expired — but ONLY for
// insurers flagged `requiresReferral` in Setup, so we never over-flag self-pay or
// non-referral payers. Pure read: it joins the client store, the insurer list and
// the authorization records; it writes nothing.
// =============================================================================
import { listAllClients, listClients } from "./clients";
import { listInsurers } from "./billing";
import { listAuthorizations } from "./authorizations";
import { referralStatus } from "./referral";
import { caymanToday } from "./caymanTime";

export interface ReferralNeedRow {
  clientId: string;
  name: string;              // "Last, First"
  insurerName: string;
  endDate?: string;          // referral valid-until (YYYY-MM-DD)
  state: "expiring" | "expired";
  daysLeft: number | null;   // negative when past
  hasAuth: boolean;          // an authorization record already exists
  authId?: string;           // the most recent one, to open it
  authStatus?: string;
}

/** Clients whose referral-requiring insurer authorization is expiring (within 30
 *  days) or expired. Most-overdue first. Pass a clinicianId to scope to just that
 *  clinician's own clients (owners/billers call it with none to see everyone). */
export async function listReferralNeeds(clinicianId?: string): Promise<ReferralNeedRow[]> {
  const [clients, insurers] = await Promise.all([
    clinicianId ? listClients(clinicianId) : listAllClients(),
    listInsurers(),
  ]);
  const needsRef = new Map(insurers.map((i) => [i.id, i]));
  const today = caymanToday();

  const rows: ReferralNeedRow[] = [];
  for (const c of clients) {
    const ins = c.insurerId ? needsRef.get(c.insurerId) : undefined;
    if (!ins?.requiresReferral) continue;
    const { state, daysLeft } = referralStatus(c.profile.referral?.endDate, today);
    if (state !== "expiring" && state !== "expired") continue;

    const auths = await listAuthorizations(c.id);
    const latest = auths[0]; // listAuthorizations returns most-recent first
    rows.push({
      clientId: c.id,
      name: `${c.last}, ${c.first}`.replace(/^,\s*|,\s*$/g, "").trim(),
      insurerName: ins.name,
      endDate: c.profile.referral?.endDate,
      state,
      daysLeft,
      hasAuth: auths.length > 0,
      authId: latest?.id,
      authStatus: latest?.status,
    });
  }

  // Expired first (most negative daysLeft), then soonest-expiring.
  rows.sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0));
  return rows;
}
