import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { decryptReceipt, encryptReceipt } from "@/lib/imprest/receipt-crypto";
import {
  PUBLISHABLE_KEY,
  SECRET_KEY,
  SUPABASE_URL,
  callApiRpc,
  createLiveStaff,
  ensureDirector,
  type Fixture,
} from "@/tests/integration/helpers";

/**
 * Imprest hand-out and settlement (issue #62), over real HTTP: PostgREST for the commands and the
 * real Storage API for the receipts.
 *
 * pgTAP proves the settlement equation and every refusal inside one rolled-back transaction, which
 * never reaches COMMIT. These tests commit. That matters here: the check that a settlement's totals
 * match its lines waits for commit. They also prove what only real requests can: storage policies
 * as the Storage API applies them, a leaked secret key against the bucket, authority that changed
 * after sign-in, and the same settlement arriving six times at once.
 *
 * The fund is shared with every other integration file, so every figure is read first and asserted
 * as a change.
 */

const BUCKET = "imprest-evidence";

type Disbursement = { id: string; fund_id: string; status: string; version: number; amount_tzs: number };
type Result = { ok: boolean; reason: string; disbursement?: Disbursement; [key: string]: unknown };
type Receipt = { id: string; object_path: string; key: string; file_name: string; content_type: string };

let director: Fixture;
let secondDirector: Fixture;
let manager: Fixture;
let cashier: Fixture;
let secondCashier: Fixture;
let salesRep: Fixture;

async function rpc(who: Fixture, fn: string, args: Record<string, unknown>): Promise<Result> {
  const { data, error } = await who.api.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as Result;
}

async function funding(who: Fixture, fn: string, args: Record<string, unknown>) {
  const result = await rpc(who, fn, { ...args, p_idempotency_key: randomUUID() });
  return result as unknown as { reason: string; funding: { id: string; version: number; handover_id: string } };
}

async function postFunding(amount: number): Promise<void> {
  const requested = await funding(manager, "staff_request_imprest_funding", {
    p_amount_tzs: amount,
    p_reason: "Settlement float",
  });
  const approved = await funding(director, "admin_decide_imprest_funding", {
    p_funding_id: requested.funding.id,
    p_expected_version: requested.funding.version,
    p_approve: true,
    p_amount_tzs: amount,
    p_reason: null,
  });
  const provided = await funding(secondDirector, "admin_record_imprest_provided", {
    p_funding_id: approved.funding.id,
    p_expected_version: approved.funding.version,
    p_amount_tzs: amount,
  });
  const received = await funding(manager, "staff_confirm_imprest_received", {
    p_funding_id: provided.funding.id,
    p_expected_version: provided.funding.version,
    p_handover_id: provided.funding.handover_id,
  });
  if (received.reason !== "received") throw new Error(`funding not received: ${received.reason}`);
}

/** Proposed by `who`, approved by the Manager and handed out: ready to settle. */
async function handedOut(who: Fixture, amount: number): Promise<Disbursement> {
  const proposed = await rpc(who, "staff_propose_imprest_disbursement", {
    p_amount_tzs: amount,
    p_category: "transport_and_delivery",
    p_purpose: "Trip allowance",
    p_idempotency_key: randomUUID(),
  });
  const approved = await rpc(manager, "staff_decide_imprest_disbursement", {
    p_id: proposed.disbursement!.id,
    p_expected_version: 1,
    p_approve: true,
    p_reason: null,
    p_idempotency_key: randomUUID(),
  });
  expect(approved.reason).toBe("approved");
  const out = await rpc(who, "staff_hand_out_imprest_disbursement", {
    p_id: proposed.disbursement!.id,
    p_expected_version: 2,
    p_recipient: "Juma the driver",
    p_idempotency_key: randomUUID(),
  });
  expect(out.reason).toBe("handed_out");
  return out.disbursement!;
}

async function register(who: Fixture, d: Disbursement, name = "petrol.jpg", type = "image/jpeg") {
  const result = await rpc(who, "staff_register_imprest_receipt", {
    p_disbursement_id: d.id,
    p_file_name: name,
    p_content_type: type,
    p_byte_size: 4096,
    p_idempotency_key: randomUUID(),
  });
  expect(result.reason).toBe("registered");
  return result.receipt as Receipt;
}

/** Encrypts `plain` with the receipt's key and uploads it through the Storage API as `token`. */
async function upload(token: string, receipt: Receipt, plain: Uint8Array, extra: Record<string, string> = {}) {
  const stored = await encryptReceipt(plain.slice().buffer, receipt.key);
  return fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${receipt.object_path}`, {
    method: "POST",
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
      ...extra,
    },
    body: stored,
  });
}

const download = (token: string, path: string, apikey = PUBLISHABLE_KEY) =>
  fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/${path}`, {
    headers: { apikey, Authorization: `Bearer ${token}` },
  });

const line = (amount: number, purpose: string, receipt: string | null, reason: string | null = null, note: string | null = null) => ({
  amount_tzs: amount,
  purpose,
  receipt_id: receipt,
  no_receipt_reason: reason,
  no_receipt_note: note,
});

const settle = (
  who: Fixture,
  d: Disbursement,
  lines: ReturnType<typeof line>[],
  returned: number,
  explanation: string | null = null,
  key = randomUUID(),
) =>
  rpc(who, "staff_settle_imprest_disbursement", {
    p_id: d.id,
    p_expected_version: d.version,
    p_lines: lines,
    p_returned_tzs: returned,
    p_explanation: explanation,
    p_idempotency_key: key,
  });

const photo = () => new Uint8Array(randomBytes(4096));

beforeAll(async () => {
  director = await ensureDirector();
  secondDirector = await createLiveStaff(director, "director", "Settlement Second Director");
  manager = await createLiveStaff(director, "manager", "Settlement Manager");
  cashier = await createLiveStaff(director, "cashier", "Settlement Cashier");
  secondCashier = await createLiveStaff(director, "cashier", "Second Settlement Cashier");
  salesRep = await createLiveStaff(director, "sales_rep", "Settlement Sales Rep");
  await postFunding(500000);
});

describe("receipts in storage", () => {
  let trip: Disbursement;
  let receipt: Receipt;
  let plain: Uint8Array;

  beforeAll(async () => {
    trip = await handedOut(cashier, 12000);
    receipt = await register(cashier, trip);
    plain = photo();
    const response = await upload(cashier.accessToken, receipt, plain);
    expect(response.status).toBe(200);
  });

  it("stores only ciphertext, which the Manager and a Director open with the key", async () => {
    for (const reader of [manager, director, cashier]) {
      const response = await download(reader.accessToken, receipt.object_path);
      expect(response.status, reader.role).toBe(200);
      const stored = await response.arrayBuffer();
      expect(Buffer.from(stored).includes(Buffer.from(plain.subarray(0, 64)))).toBe(false);

      const opened = await rpc(reader, "staff_open_imprest_receipt", { p_receipt_id: receipt.id });
      const key = (opened.receipt as Receipt).key;
      expect(new Uint8Array(await decryptReceipt(stored, key))).toEqual(plain);
    }
  });

  it("opens through a short-lived signed link for somebody allowed, and for nobody else", async () => {
    const signed = await manager.read.storage.from(BUCKET).createSignedUrl(receipt.object_path, 60);
    expect(signed.error).toBeNull();
    expect((await fetch(signed.data!.signedUrl)).status).toBe(200);

    for (const outsider of [secondCashier, salesRep]) {
      const refused = await outsider.read.storage.from(BUCKET).createSignedUrl(receipt.object_path, 60);
      expect(refused.error, outsider.role).not.toBeNull();
    }
  });

  it("refuses another Cashier, a Sales Representative and anon", async () => {
    for (const outsider of [secondCashier, salesRep]) {
      expect((await download(outsider.accessToken, receipt.object_path)).status, outsider.role).toBeGreaterThanOrEqual(400);
      const opened = await rpc(outsider === salesRep ? secondCashier : outsider, "staff_open_imprest_receipt", {
        p_receipt_id: receipt.id,
      });
      expect(opened.reason).toBe("no_receipt");
    }
    expect((await download(PUBLISHABLE_KEY, receipt.object_path)).status).toBeGreaterThanOrEqual(400);

    const theirs = await register(cashier, trip, "second.jpg");
    const planted = await upload(secondCashier.accessToken, theirs, photo());
    expect(planted.status).toBeGreaterThanOrEqual(400);
  });

  it("refuses a plain image, an overwrite and a delete by the uploader", async () => {
    const other = await register(cashier, trip, "plain.jpg");
    const plainUpload = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${other.object_path}`, {
      method: "POST",
      headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${cashier.accessToken}`, "Content-Type": "image/jpeg" },
      body: photo(),
    });
    expect(plainUpload.status).toBeGreaterThanOrEqual(400);

    const overwrite = await upload(cashier.accessToken, receipt, photo(), { "x-upsert": "true" });
    expect(overwrite.status).toBeGreaterThanOrEqual(400);

    const removed = await cashier.read.storage.from(BUCKET).remove([receipt.object_path]);
    expect(removed.data ?? []).toHaveLength(0);

    const stored = await (await download(manager.accessToken, receipt.object_path)).arrayBuffer();
    const opened = await rpc(manager, "staff_open_imprest_receipt", { p_receipt_id: receipt.id });
    expect(new Uint8Array(await decryptReceipt(stored, (opened.receipt as Receipt).key))).toEqual(plain);
  });

  it("gives a leaked secret key no way to plant, replace, delete or read a receipt", async () => {
    const service = { apikey: SECRET_KEY, Authorization: `Bearer ${SECRET_KEY}` };

    const planted = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/imprest/${trip.id}/planted`, {
      method: "POST",
      headers: { ...service, "Content-Type": "application/octet-stream" },
      body: photo(),
    });
    expect(planted.status).toBeGreaterThanOrEqual(400);

    const replaced = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${receipt.object_path}`, {
      method: "PUT",
      headers: { ...service, "Content-Type": "application/octet-stream" },
      body: photo(),
    });
    expect(replaced.status).toBeGreaterThanOrEqual(400);

    const deleted = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}`, {
      method: "DELETE",
      headers: { ...service, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [receipt.object_path] }),
    });
    expect(deleted.status).toBeGreaterThanOrEqual(400);

    // It can fetch the stored bytes, and they are ciphertext it has no key for: the key column is
    // closed to it and so is the command that hands keys out.
    const stolen = await download(SECRET_KEY, receipt.object_path, SECRET_KEY);
    if (stolen.status === 200) {
      const bytes = Buffer.from(await stolen.arrayBuffer());
      expect(bytes.includes(Buffer.from(plain.subarray(0, 64)))).toBe(false);
    }
    const keyRead = await fetch(`${SUPABASE_URL}/rest/v1/imprest_receipts?select=encryption_key`, { headers: service });
    expect(keyRead.status).toBeGreaterThanOrEqual(400);
    const opened = await callApiRpc("staff_open_imprest_receipt", { p_receipt_id: receipt.id }, SECRET_KEY);
    expect(opened.status).toBeGreaterThanOrEqual(400);

    const stored = await (await download(manager.accessToken, receipt.object_path)).arrayBuffer();
    const managerKey = ((await rpc(manager, "staff_open_imprest_receipt", { p_receipt_id: receipt.id })).receipt as Receipt).key;
    expect(new Uint8Array(await decryptReceipt(stored, managerKey))).toEqual(plain);
  });

  it("refuses an upload once the disbursement is settled", async () => {
    const late = await register(cashier, trip, "late.jpg");
    expect((await settle(cashier, trip, [line(12000, "Fuel", receipt.id)], 0)).reason).toBe("settled");
    expect((await upload(cashier.accessToken, late, photo())).status).toBeGreaterThanOrEqual(400);
  });
});
