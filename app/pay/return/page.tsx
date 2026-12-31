import { getPayment } from "@/lib/payments";
import ForceLightTheme from "@/components/ForceLightTheme";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payment · The Institute for Essential Care" };

const H = "Georgia, 'Times New Roman', serif";

// PUBLIC — PaySentry redirects the payer's browser here after the hosted page.
// The webhook (/api/pay/notify) does the real settling; this page just reflects
// the outcome and reassures the client. It may show "processing" briefly if the
// webhook hasn't arrived yet.
export default async function PayReturnPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  const payment = ref ? await getPayment(ref) : null;

  let heading = "Thank you";
  let body = "Your payment is being processed. You'll receive a confirmation shortly, and your balance will be updated.";
  if (payment?.status === "paid") {
    heading = "Payment received";
    body = `Thank you. We've received your payment of ${payment.currency} ${(payment.appliedAmount ?? payment.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} and your balance has been updated.`;
  } else if (payment?.status === "failed") {
    heading = "Payment not completed";
    body = "Your payment didn't go through, so nothing was charged. Please try again from your payment link, or contact the practice.";
  }

  return (
    <>
      <ForceLightTheme />
      <main style={{ minHeight: "100vh", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "48px 18px", background: "#F6F2EA" }}>
        <div style={{ width: "100%", maxWidth: 440, background: "#fff", border: "1px solid #ECE6DA", borderRadius: 18, boxShadow: "0 12px 40px rgba(0,0,0,0.07)", overflow: "hidden" }}>
          <div style={{ height: 5, background: "linear-gradient(90deg,#2F7E86,#4F5B9A,#B88A3E)" }} />
          <div style={{ padding: "30px 32px 34px" }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".16em", textTransform: "uppercase", color: "#8A7A5E" }}>The Institute for Essential Care</div>
            <h1 style={{ fontFamily: H, fontWeight: 500, fontSize: 25, margin: "12px 0 8px", color: "#2A2A2A" }}>{heading}</h1>
            <p style={{ fontSize: 14.5, lineHeight: 1.6, color: "#5a5a5a", margin: 0 }}>{body}</p>
          </div>
        </div>
      </main>
    </>
  );
}
