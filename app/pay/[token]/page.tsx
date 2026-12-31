import { getClient } from "@/lib/clients";
import { listSessions, getPracticeConfig } from "@/lib/billing";
import { selfPayOutstanding, uncollectedCopay } from "@/lib/billingCalc";
import { paysentryConfigured } from "@/lib/paysentry";
import { readPayLinkToken } from "@/lib/payLinkAuth";
import ForceLightTheme from "@/components/ForceLightTheme";
import PayNowClient from "@/components/PayNowClient";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Pay your balance · The Institute for Essential Care",
  description: "Securely pay your outstanding balance with The Institute for Essential Care.",
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// PUBLIC — a client opens their signed pay link here, sees what they owe, and
// pays by card on PaySentry's hosted page (card details never touch our site).
export default async function PayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const parsed = readPayLinkToken(token);

  const shell = (children: React.ReactNode) => (
    <>
      <ForceLightTheme />
      <main style={{ minHeight: "100vh", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "48px 18px", background: "#F6F2EA" }}>
        <div style={{ width: "100%", maxWidth: 440, background: "#fff", border: "1px solid #ECE6DA", borderRadius: 18, boxShadow: "0 12px 40px rgba(0,0,0,0.07)", overflow: "hidden" }}>
          <div style={{ height: 5, background: "linear-gradient(90deg,#2F7E86,#4F5B9A,#B88A3E)" }} />
          <div style={{ padding: "30px 32px 34px" }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".16em", textTransform: "uppercase", color: "#8A7A5E" }}>The Institute for Essential Care</div>
            {children}
          </div>
        </div>
      </main>
    </>
  );

  if (!parsed) {
    return shell(
      <>
        <h1 style={{ fontFamily: "Georgia, serif", fontWeight: 500, fontSize: 24, margin: "12px 0 8px", color: "#2A2A2A" }}>This link has expired</h1>
        <p style={{ fontSize: 14.5, lineHeight: 1.6, color: "#5a5a5a", margin: 0 }}>For your security, payment links expire. Please contact the practice for a new link to settle your balance.</p>
      </>,
    );
  }

  const cfg = await getPracticeConfig();
  const client = await getClient(parsed.clientId);
  if (!client) {
    return shell(
      <>
        <h1 style={{ fontFamily: "Georgia, serif", fontWeight: 500, fontSize: 24, margin: "12px 0 8px", color: "#2A2A2A" }}>We couldn't find your record</h1>
        <p style={{ fontSize: 14.5, lineHeight: 1.6, color: "#5a5a5a", margin: 0 }}>Please contact the practice so we can help you settle your balance.</p>
      </>,
    );
  }

  const sessions = await listSessions({ clientId: client.id });
  const total = r2(sessions.reduce((t, s) => t + uncollectedCopay(s) + selfPayOutstanding(s), 0));
  const currency: "KYD" | "USD" = cfg.payments?.currency === "USD" ? "USD" : "KYD";
  const available = !!cfg.payments?.enabled && paysentryConfigured();

  return shell(
    <PayNowClient
      token={token}
      firstName={client.first}
      amount={total}
      currency={currency}
      available={available}
    />,
  );
}
