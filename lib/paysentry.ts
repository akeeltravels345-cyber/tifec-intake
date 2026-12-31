// PaySentry (formerly Cayman Gateway) payment adapter.
//
// PaySentry is the gateway Bank of Butterfield certifies for Cayman KYD
// settlement. Their API docs are private, so this adapter was written against
// their official open-source WooCommerce plugin (apiv3 "three-step" redirect
// flow), which is the authoritative contract.
//
// Flow (hosted / PCI SAQ A - card data never touches our servers):
//   1. POST /three-step { sale: {...} }  -> { transaction-id, consumer-url }
//   2. Redirect the payer's browser to consumer-url (PaySentry's hosted page).
//   3. PaySentry POSTs a signed notification to our notificationUrl, and
//      redirects the browser back to our returnUrl.
//   4. We verify the notification signature and/or call /transaction-info to
//      confirm the result-code, then record the payment.
//
// All secrets live in env vars only (never the DB config / Setup UI), so a
// leak of the practice config store never exposes gateway credentials.

import crypto from "crypto";

const LIVE_API = "https://api.caymangateway.com/apiv3";
const TEST_API = "https://apidev.caymangateway.com/apiv3";

export type PaysentryConfig = {
  apiKey: string;
  apiUsername?: string;
  apiPassword?: string;
  notificationSecret?: string;
  merchantId?: string;
  testMode: boolean;
};

// Read gateway credentials from the environment. Returns null when the gateway
// is not configured yet (no API key) so callers can degrade gracefully.
export function getPaysentryConfig(): PaysentryConfig | null {
  const apiKey = (process.env.PAYSENTRY_API_KEY ?? "").trim();
  if (!apiKey) return null;
  return {
    apiKey,
    apiUsername: (process.env.PAYSENTRY_API_USERNAME ?? "").trim() || undefined,
    apiPassword: (process.env.PAYSENTRY_API_PASSWORD ?? "").trim() || undefined,
    notificationSecret: (process.env.PAYSENTRY_NOTIFICATION_SECRET ?? "").trim() || undefined,
    merchantId: (process.env.PAYSENTRY_MERCHANT_ID ?? "").trim() || undefined,
    // Defaults to TEST unless explicitly set live, so we never hit the live
    // gateway by accident during setup.
    testMode: (process.env.PAYSENTRY_LIVE ?? "").trim() !== "1",
  };
}

export function paysentryConfigured(): boolean {
  return getPaysentryConfig() !== null;
}

function baseUrl(cfg: PaysentryConfig): string {
  return cfg.testMode ? TEST_API : LIVE_API;
}

async function post(
  cfg: PaysentryConfig,
  endpoint: string,
  payload: Record<string, unknown>,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const url = `${baseUrl(cfg)}/${endpoint.replace(/^\/+/, "")}`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (cfg.apiUsername && cfg.apiPassword) {
    headers.Authorization =
      "Basic " + Buffer.from(`${cfg.apiUsername}:${cfg.apiPassword}`).toString("base64");
  }
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

export type CreateSaleInput = {
  amount: number; // decimal KYD/USD, 2dp (NOT cents)
  currency: "KYD" | "USD";
  email: string;
  firstName: string;
  lastName: string;
  notificationUrl: string; // our signed webhook (includes a per-payment uuid)
  returnUrl: string; // where PaySentry sends the browser after payment
  address?: { street1?: string; city?: string; state?: string; zip?: string; country?: string };
  // When set, creates a recurring subscription charged every N days instead of
  // a one-off sale.
  frequencyInDays?: number;
};

export type CreateSaleResult = { transactionId: string; consumerUrl: string };

// Create a hosted payment and get the URL to redirect the payer's browser to.
export async function createSale(
  cfg: PaysentryConfig,
  input: CreateSaleInput,
): Promise<CreateSaleResult | { error: string }> {
  const sale: Record<string, unknown> = {
    "api-key": cfg.apiKey,
    notificationUrl: input.notificationUrl,
    amount: Math.round((input.amount + Number.EPSILON) * 100) / 100,
    currency: input.currency,
    email: input.email,
    firstName: input.firstName,
    lastName: input.lastName,
    street1: input.address?.street1 ?? "",
    city: input.address?.city ?? "",
    state: input.address?.state ?? "",
    zip: input.address?.zip ?? "",
    country: input.address?.country ?? "KY",
    returnUrl: input.returnUrl,
  };

  let payload: Record<string, unknown>;
  if (input.frequencyInDays && input.frequencyInDays > 0) {
    sale.frequencyindays = input.frequencyInDays;
    payload = { subscribe: sale };
  } else {
    payload = { sale };
  }

  const { status, data } = await post(cfg, "three-step", payload);
  const transactionId = typeof data["transaction-id"] === "string" ? (data["transaction-id"] as string) : "";
  const consumerUrl = typeof data["consumer-url"] === "string" ? (data["consumer-url"] as string) : "";
  if (!transactionId || !consumerUrl) {
    return { error: `PaySentry did not return a payment URL (status ${status}).` };
  }
  return { transactionId, consumerUrl };
}

export type TransactionInfo = {
  actionType: string;
  amount: number;
  currency: string;
  maskedPAN: string;
  resultCode: string;
  resultText: string;
  transactionId: string;
  subscriptionId: string;
  customerGUID: string;
  approved: boolean;
};

// Poll the gateway for the authoritative result of a transaction. Used as a
// fallback when a notification hasn't arrived (e.g. on the return page).
export async function getTransactionInfo(
  cfg: PaysentryConfig,
  transactionId: string,
): Promise<TransactionInfo | null> {
  const { data } = await post(cfg, "transaction-info", {
    "api-key": cfg.apiKey,
    "transaction-id": transactionId,
  });
  const t = data.transaction as Record<string, unknown> | undefined;
  if (!t) return null;
  const resultCode = String(t["result-code"] ?? "");
  return {
    actionType: String(t["action-type"] ?? ""),
    amount: Number(t.amount ?? 0),
    currency: String(t.currency ?? ""),
    maskedPAN: String(t.maskedPAN ?? ""),
    resultCode,
    resultText: String(t["result-text"] ?? ""),
    transactionId,
    subscriptionId: String(t.subscriptionId ?? ""),
    customerGUID: String(t.customerGUID ?? ""),
    approved: isApprovedResultCode(resultCode),
  };
}

// The gateway reports success as result-code '00' (checkout) or '00 APPROVED'
// (renewals). Anything else is a decline/failure.
export function isApprovedResultCode(code: string): boolean {
  return ["00", "00 APPROVED"].includes(String(code).trim());
}

export type NotificationPayload = {
  actionType: string;
  amount: number;
  currency: string;
  maskedPAN: string;
  resultCode: string;
  resultText: string;
  transactionId: string;
  subscriptionId: string;
  approved: boolean;
};

// Verify the signature on an incoming PaySentry notification. Mirrors the
// plugin's verifyCGNotification(): X-CG-Signature = HMAC-SHA256(secret,
// `${timestamp}.${rawBody}`), timestamp within a 5-minute window; X-CG-Merchant
// = HMAC-SHA256(secret, merchantId) when a merchant id is configured.
//
// `rawBody` MUST be the exact bytes received - never re-serialized JSON.
export function verifyNotification(
  cfg: PaysentryConfig,
  rawBody: string,
  headers: { timestamp?: string | null; signature?: string | null; merchant?: string | null },
): boolean {
  const secret = cfg.notificationSecret;
  if (!secret) return false;
  const { timestamp, signature, merchant } = headers;
  if (!timestamp || !signature || !merchant) return false;

  const ageMs = Date.now() - Number(timestamp);
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > 5 * 60 * 1000) return false;

  const expectedSig = crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  if (!timingSafeEqual(expectedSig, signature)) return false;

  if (cfg.merchantId) {
    const expectedMerchant = crypto.createHmac("sha256", secret).update(String(cfg.merchantId)).digest("hex");
    if (!timingSafeEqual(expectedMerchant, merchant)) return false;
  }
  return true;
}

function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// Parse the JSON body of a notification into a normalized shape. Handles both
// direct sales and the subscription-style `transactionResponse` envelope.
export function parseNotification(body: Record<string, unknown>): NotificationPayload {
  let actionType = String(body["action-type"] ?? "");
  let resultCode = String(body["result-code"] ?? "");
  let resultText = String(body["result-text"] ?? "");
  let transactionId = String(body["transaction-id"] ?? "");
  let maskedPAN = String(body.maskedPAN ?? "");

  const tr = body.transactionResponse as Record<string, unknown> | undefined;
  if (!actionType && tr) {
    actionType = "subscribe";
    resultCode = String(tr.responseCode ?? "");
    resultText = String(tr.responseReasonText ?? "");
    transactionId = String(tr.clientRefId ?? "");
    maskedPAN = String(tr.maskedPAN ?? "");
  }

  return {
    actionType,
    amount: Number(body.amount ?? 0),
    currency: String(body.currency ?? ""),
    maskedPAN,
    resultCode,
    resultText,
    transactionId,
    subscriptionId: String(body.subscriptionId ?? ""),
    approved: isApprovedResultCode(resultCode),
  };
}
