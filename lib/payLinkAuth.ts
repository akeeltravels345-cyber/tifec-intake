// Signed "Pay now" links. A staff member sends a client a link to settle what
// they owe online. The token is a stateless HMAC of the client id + an expiry,
// so nothing is stored and it can't be forged. It IS a bearer link: anyone with
// the URL can see that client's outstanding balance and pay it, so it's emailed
// only to the client's own address and expires. Mirrors lib/portalAuth.ts.
import crypto from "crypto";

const secret = () => process.env.SESSION_SECRET || process.env.CALENDAR_FEED_SECRET || "";
const TTL_MS = 14 * 24 * 3600 * 1000; // pay links last 14 days; re-send is one click

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret() || "x").update(`paylink:${payload}`).digest("base64url").slice(0, 32);
}

export function payLinkToken(clientId: string, now = Date.now()): string {
  const payload = Buffer.from(`${clientId.trim()}\n${now + TTL_MS}`).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readPayLinkToken(token: string): { clientId: string } | null {
  const [payload, sig] = String(token || "").split(".");
  if (!payload || !sig) return null;
  const expected = sign(payload);
  try { if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null; } catch { return null; }
  const [clientId, expiryStr] = Buffer.from(payload, "base64url").toString("utf8").split("\n");
  const expiry = Number(expiryStr);
  if (!clientId || !Number.isFinite(expiry) || Date.now() > expiry) return null;
  return { clientId };
}
