// =============================================================================
// Online payment records (ADDITIVE). One row per PaySentry hosted-payment
// attempt. A record is created PENDING when a client opens a pay link and
// starts a payment; the PaySentry webhook flips it to paid/failed and we apply
// the money to the client's owed visits (via lib/billing applyClientPayment).
//
//   • Production: Neon Postgres, billing_payments (self-creating).
//   • Local dev:  data/payments.local.json
//
// The record holds only opaque ids + amounts (no patient names), but the detail
// blob is AES-encrypted at rest for consistency with the other billing stores.
// Columns kept in the clear are the ones we look up by: id, uuid (the webhook
// path token), transaction_id (PaySentry's id), client_id, status, timestamps.
// =============================================================================
import fs from "fs";
import path from "path";
import nodeCrypto from "crypto";
import { encrypt, decrypt, randomId } from "./crypto";

const usePostgres = !!process.env.DATABASE_URL;
async function pg() {
  const { neon } = await import("@neondatabase/serverless");
  return neon(process.env.DATABASE_URL as string);
}
const dir = (f: string) => path.join(process.cwd(), "data", f);
const FILE = "payments.local.json";
function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(dir(file), "utf8")) as T; } catch { return fallback; }
}
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(dir(file)), { recursive: true });
  fs.writeFileSync(dir(file), JSON.stringify(data, null, 2));
}

export type PaymentStatus = "pending" | "paid" | "failed";

export interface PaymentRecord {
  id: string;
  uuid: string;              // PaySentry notification-URL path token (one per payment)
  status: PaymentStatus;
  clientId: string;
  sessionIds: string[];      // the owed visits this payment settles, oldest-first
  clinicianIds: string[];    // clinicians to notify when it settles
  amount: number;            // amount requested (KYD/USD), 2dp
  currency: "KYD" | "USD";
  transactionId?: string;    // PaySentry transaction id (set after /three-step)
  maskedPAN?: string;        // e.g. 411111XXXXXX1111 (last-4), from the result
  appliedAmount?: number;    // what actually landed on the visits
  resultText?: string;       // gateway message on failure
  createdAt: string;         // ISO
  paidAt?: string;           // ISO, set when paid/failed
}

let ensured = false;
async function ensureTable() {
  if (!usePostgres || ensured) return;
  const sql = await pg();
  await sql`CREATE TABLE IF NOT EXISTS billing_payments (
    id text PRIMARY KEY,
    uuid text NOT NULL,
    status text NOT NULL,
    transaction_id text,
    client_id text NOT NULL,
    data_enc text NOT NULL,
    created_at timestamptz NOT NULL,
    paid_at timestamptz
  )`;
  await sql`CREATE INDEX IF NOT EXISTS billing_payments_uuid ON billing_payments (uuid)`;
  await sql`CREATE INDEX IF NOT EXISTS billing_payments_txid ON billing_payments (transaction_id)`;
  await sql`CREATE INDEX IF NOT EXISTS billing_payments_client ON billing_payments (client_id)`;
  ensured = true;
}

// Everything that isn't a queryable column lives in the encrypted blob.
interface PayBlob {
  sessionIds: string[];
  clinicianIds: string[];
  amount: number;
  currency: "KYD" | "USD";
  maskedPAN?: string;
  appliedAmount?: number;
  resultText?: string;
}
function rowToRecord(r: Record<string, unknown>): PaymentRecord {
  const blob = JSON.parse(decrypt(String(r.data_enc))) as PayBlob;
  return {
    id: String(r.id),
    uuid: String(r.uuid),
    status: String(r.status) as PaymentStatus,
    clientId: String(r.client_id),
    transactionId: r.transaction_id ? String(r.transaction_id) : undefined,
    sessionIds: blob.sessionIds ?? [],
    clinicianIds: blob.clinicianIds ?? [],
    amount: Number(blob.amount ?? 0),
    currency: (blob.currency === "USD" ? "USD" : "KYD"),
    maskedPAN: blob.maskedPAN,
    appliedAmount: blob.appliedAmount,
    resultText: blob.resultText,
    createdAt: new Date(String(r.created_at)).toISOString(),
    paidAt: r.paid_at ? new Date(String(r.paid_at)).toISOString() : undefined,
  };
}
function blobOf(p: PaymentRecord): PayBlob {
  return {
    sessionIds: p.sessionIds, clinicianIds: p.clinicianIds, amount: p.amount, currency: p.currency,
    maskedPAN: p.maskedPAN, appliedAmount: p.appliedAmount, resultText: p.resultText,
  };
}

export async function createPayment(
  input: Omit<PaymentRecord, "id" | "uuid" | "status" | "createdAt"> & { uuid?: string },
): Promise<PaymentRecord> {
  const rec: PaymentRecord = {
    ...input,
    id: randomId(),
    uuid: input.uuid ?? nodeCrypto.randomUUID(),
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    await sql`INSERT INTO billing_payments (id, uuid, status, transaction_id, client_id, data_enc, created_at)
      VALUES (${rec.id}, ${rec.uuid}, ${rec.status}, ${rec.transactionId ?? null}, ${rec.clientId}, ${encrypt(JSON.stringify(blobOf(rec)))}, ${rec.createdAt})`;
    return rec;
  }
  const all = readJson<PaymentRecord[]>(FILE, []);
  all.push(rec);
  writeJson(FILE, all);
  return rec;
}

export async function getPayment(id: string): Promise<PaymentRecord | null> {
  if (!id) return null;
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const rows = (await sql`SELECT * FROM billing_payments WHERE id = ${id} LIMIT 1`) as Record<string, unknown>[];
    return rows[0] ? rowToRecord(rows[0]) : null;
  }
  return readJson<PaymentRecord[]>(FILE, []).find((p) => p.id === id) ?? null;
}

export async function getPaymentByUuid(uuid: string): Promise<PaymentRecord | null> {
  if (!uuid) return null;
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const rows = (await sql`SELECT * FROM billing_payments WHERE uuid = ${uuid} LIMIT 1`) as Record<string, unknown>[];
    return rows[0] ? rowToRecord(rows[0]) : null;
  }
  return readJson<PaymentRecord[]>(FILE, []).find((p) => p.uuid === uuid) ?? null;
}

export async function listPaymentsByClient(clientId: string): Promise<PaymentRecord[]> {
  if (!clientId) return [];
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    const rows = (await sql`SELECT * FROM billing_payments WHERE client_id = ${clientId} ORDER BY created_at DESC`) as Record<string, unknown>[];
    return rows.map(rowToRecord);
  }
  return readJson<PaymentRecord[]>(FILE, [])
    .filter((p) => p.clientId === clientId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Patch a payment (e.g. attach the transaction id after creating the sale, or
 *  flip status to paid/failed). Returns the updated record, or null if gone. */
export async function updatePayment(id: string, patch: Partial<PaymentRecord>): Promise<PaymentRecord | null> {
  const current = await getPayment(id);
  if (!current) return null;
  const next: PaymentRecord = { ...current, ...patch };
  if (patch.status && patch.status !== "pending" && !next.paidAt) next.paidAt = new Date().toISOString();
  if (usePostgres) {
    await ensureTable();
    const sql = await pg();
    await sql`UPDATE billing_payments
      SET status = ${next.status}, transaction_id = ${next.transactionId ?? null}, paid_at = ${next.paidAt ?? null}, data_enc = ${encrypt(JSON.stringify(blobOf(next)))}
      WHERE id = ${id}`;
    return next;
  }
  const all = readJson<PaymentRecord[]>(FILE, []);
  const i = all.findIndex((p) => p.id === id);
  if (i < 0) return null;
  all[i] = next;
  writeJson(FILE, all);
  return next;
}
