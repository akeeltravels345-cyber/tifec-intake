"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface CollectionsMonth {
  month: number;
  label: string;
  copay: number;
  selfPay: number;
  total: number;
  isFuture: boolean;
  isCurrent: boolean;
}
export interface CollectionsData {
  year: number;
  isCurrentYear: boolean;
  months: CollectionsMonth[];
  totals: { copay: number; selfPay: number; total: number };
  rolling12: number;
}

export default function CollectionsClient({ data }: { data: CollectionsData }) {
  const router = useRouter();
  const go = (y: number) => router.push(`/billing/collections?y=${y}`);

  const maxTotal = Math.max(1, ...data.months.map((m) => m.total));
  const muted = "var(--muted,#6b7e80)";

  return (
    <>
      <div className="bo-topbar">
        <div>
          <h1 className="bo-h1">Client collections</h1>
          <p className="bo-sub">Co-pays and self-pay collected across the whole practice, month by month · amounts in KYD</p>
        </div>
        <div className="bo-toolbar">
          <div className="bo-qa">
            <Link href="/billing/overview" className="bo-qab">Business overview</Link>
          </div>
          <div className="bo-month">
            <button className="bo-mbtn" onClick={() => go(data.year - 1)} aria-label="Previous year">‹</button>
            <button className="bo-mbtn on">{data.year}</button>
            <button className="bo-mbtn" onClick={() => go(data.year + 1)} aria-label="Next year" disabled={data.isCurrentYear} style={data.isCurrentYear ? { opacity: 0.4, cursor: "default" } : undefined}>›</button>
          </div>
        </div>
      </div>

      {/* Headline: rolling 12 months, plus the selected year's running total. */}
      <div className="bo-stripe">
        <div className="bo-stripe-bg" />
        <span className="bo-stripe-title">Co-pay + self-pay collected</span>
        <div className="bo-sseg"><span className="sk">Last 12 months</span><span className="sv">{money(data.rolling12)}</span></div>
        <div className="bo-sseg"><span className="sk">{data.year}{data.isCurrentYear ? " so far" : ""}</span><span className="sv">{money(data.totals.total)}</span></div>
        <div className="bo-sseg"><span className="sk">{data.year} co-pays</span><span className="sv">{money(data.totals.copay)}</span></div>
        <div className="bo-sseg"><span className="sk">{data.year} self-pay</span><span className="sv">{money(data.totals.selfPay)}</span></div>
      </div>

      <div className="bo-card" style={{ marginBottom: 22 }}>
        <div className="bo-secrow" style={{ margin: "0 0 10px" }}>
          <h3 className="bo-sech">{data.year} by month</h3>
          <span className="bo-hint">Insured co-pays + self-pay fees. Insurance payments are not counted here.</span>
        </div>

        <div role="table" style={{ width: "100%" }}>
          <div role="row" style={{ display: "grid", gridTemplateColumns: "64px 1fr 120px 120px 130px", alignItems: "center", gap: 12, padding: "0 2px 8px", borderBottom: "1px solid var(--line,#e7ecec)", fontSize: 11.5, fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", color: muted }}>
            <span>Month</span>
            <span>Collected</span>
            <span style={{ textAlign: "right" }}>Co-pay</span>
            <span style={{ textAlign: "right" }}>Self-pay</span>
            <span style={{ textAlign: "right" }}>Total</span>
          </div>

          {data.months.map((m) => (
            <div
              role="row"
              key={m.month}
              style={{
                display: "grid", gridTemplateColumns: "64px 1fr 120px 120px 130px", alignItems: "center", gap: 12,
                padding: "9px 2px", borderBottom: "1px solid var(--line,#eef2f2)",
                opacity: m.isFuture ? 0.5 : 1,
              }}
            >
              <span style={{ fontWeight: m.isCurrent ? 800 : 600, color: m.isCurrent ? "var(--brand,#2E3192)" : "inherit" }}>
                {m.label}
              </span>
              <div className="bo-ctrack" style={{ maxWidth: 420 }}>
                <i style={{ width: `${(m.total / maxTotal) * 100}%` }} />
              </div>
              <span style={{ textAlign: "right", color: m.copay > 0 ? "inherit" : muted }}>{money(m.copay)}</span>
              <span style={{ textAlign: "right", color: m.selfPay > 0 ? "inherit" : muted }}>{money(m.selfPay)}</span>
              <span style={{ textAlign: "right", fontWeight: 700, color: m.total > 0 ? "inherit" : muted }}>{money(m.total)}</span>
            </div>
          ))}

          <div role="row" style={{ display: "grid", gridTemplateColumns: "64px 1fr 120px 120px 130px", alignItems: "center", gap: 12, padding: "12px 2px 2px", fontWeight: 800 }}>
            <span>{data.year}</span>
            <span />
            <span style={{ textAlign: "right" }}>{money(data.totals.copay)}</span>
            <span style={{ textAlign: "right" }}>{money(data.totals.selfPay)}</span>
            <span style={{ textAlign: "right", color: "var(--brand,#2E3192)" }}>{money(data.totals.total)}</span>
          </div>
        </div>
      </div>
    </>
  );
}
