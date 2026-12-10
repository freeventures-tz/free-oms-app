import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createLiveStaff,
  ensureDirector,
  mouldedJustNow,
  type Fixture,
} from "@/tests/integration/helpers";

/**
 * One stock-availability rule, over real HTTP and under genuine concurrency (issue #7).
 *
 * pgTAP 014 proves the rule inside the database; these two races verify the committed cross-command
 * lock ordering over PostgREST (`Promise.all` across independent sessions) and confirm that both
 * requests reached PostgreSQL cleanly without serialisation errors or deadlocks.
 */

let director: Fixture;
let manager: Fixture;
let salesRep: Fixture;

let cementId: string;
let customerId: string;

const YARD = "yard";

beforeAll(async () => {
  director = await ensureDirector();
  manager = await createLiveStaff(director, "manager");
  salesRep = await createLiveStaff(director, "sales_rep");

  const { data: product, error } = await director.read
    .from("products")
    .select("id")
    .eq("name", "Dangote Cement 42R")
    .maybeSingle();
  expect(error, "looking up the seeded cement").toBeNull();
  expect(product, "product.md §6 seeds Dangote Cement 42R").not.toBeNull();
  cementId = (product as { id: string }).id;

  const { data: priced } = await director.api.rpc("admin_set_product_price", {
    p_product_id: cementId,
    p_price_tzs: 20000,
    p_reason: "stock invariant fixture",
    p_idempotency_key: randomUUID(),
  });
  expect(priced?.ok || priced?.reason === "price_unchanged", JSON.stringify(priced)).toBeTruthy();

  const { data: customer } = await salesRep.api.rpc("staff_add_customer", {
    p_name: `Invariant Customer ${randomUUID().slice(0, 8)}`,
    p_idempotency_key: randomUUID(),
  });
  expect(customer?.ok, JSON.stringify(customer)).toBe(true);
  customerId = (customer.customer as { id: string }).id;
});

type Availability = {
  physical: number;
  reserved: number;
  committed: number;
  promised: number;
  available: number;
};

async function availability(): Promise<Availability> {
  const { data, error } = await director.read
    .from("product_availability")
    .select("physical_quantity, reserved_quantity, committed_quantity, available_quantity")
    .eq("product_id", cementId)
    .maybeSingle();

  expect(error, error?.message).toBeNull();
  expect(data, "every product appears in product_availability").not.toBeNull();

  const row = data as Record<string, number>;
  return {
    physical: Number(row.physical_quantity),
    reserved: Number(row.reserved_quantity),
    committed: Number(row.committed_quantity),
    promised: Number(row.reserved_quantity) + Number(row.committed_quantity),
    available: Number(row.available_quantity),
  };
}

async function draftOrder(quantity: number): Promise<string> {
  const { data } = await salesRep.api.rpc("staff_create_order", {
    p_customer_id: customerId,
    p_lines: [{ product_id: cementId, quantity }],
    p_idempotency_key: randomUUID(),
  });
  expect(data?.ok, JSON.stringify(data)).toBe(true);
  return (data.order as { id: string }).id;
}

let cachedRecipe: string[] | null = null;
async function recipeInputs(cementQuantity: number) {
  if (!cachedRecipe) {
    const { data } = await director.read.from("production_recipe_inputs").select("product_id");
    cachedRecipe = (data as { product_id: string }[]).map((row) => row.product_id);
    expect(cachedRecipe.length, "the reference recipe must have inputs").toBeGreaterThan(0);
    expect(cachedRecipe).toContain(cementId);
  }

  return cachedRecipe.map((productId) => ({
    product_id: productId,
    actual_quantity: productId === cementId ? cementQuantity : 0,
  }));
}

let cachedBrick: string | null = null;
async function brickId(): Promise<string> {
  if (cachedBrick) return cachedBrick;
  const { data } = await director.read
    .from("products")
    .select("id")
    .eq("name", 'Tofali 6"')
    .maybeSingle();
  cachedBrick = (data as { id: string }).id;
  return cachedBrick;
}

async function draftBatch(quantity: number, location = YARD): Promise<string> {
  const { data } = await manager.api.rpc("staff_enter_production_batch", {
    p_location_code: location,
    p_moulded_at: mouldedJustNow(),
    p_inputs: await recipeInputs(quantity),
    p_outputs: [{ product_id: await brickId(), quantity_moulded: 22 }],
    p_yield_note: null,
    p_idempotency_key: randomUUID(),
  });
  expect(data?.ok, JSON.stringify(data)).toBe(true);
  return (data.batch as { id: string }).id;
}

async function draftAdjustment(delta: number): Promise<string> {
  const { data } = await manager.api.rpc("staff_enter_stock_adjustment", {
    p_product_id: cementId,
    p_location_code: YARD,
    p_quantity_delta: delta,
    p_reason: "stock invariant integration test",
    p_idempotency_key: randomUUID(),
  });
  expect(data?.ok, JSON.stringify(data)).toBe(true);
  return (data.adjustment as { id: string }).id;
}

async function confirmOrder(orderId: string) {
  return salesRep.api.rpc("staff_confirm_order", {
    p_order_id: orderId,
    p_idempotency_key: randomUUID(),
  });
}

async function approveBatch(batchId: string) {
  return manager.api.rpc("staff_approve_production_batch", {
    p_batch_id: batchId,
    p_idempotency_key: randomUUID(),
  });
}

async function approveAdjustment(adjustmentId: string) {
  return director.api.rpc("admin_approve_stock_adjustment", {
    p_adjustment_id: adjustmentId,
    p_idempotency_key: randomUUID(),
  });
}

async function ensureAvailable(minimum: number): Promise<void> {
  const current = await availability();
  if (current.available >= minimum) return;

  const id = await draftAdjustment(minimum - current.available);
  const { data } = await approveAdjustment(id);
  expect(data?.ok, JSON.stringify(data)).toBe(true);
}

function expectNoTransportFailure(results: { error: unknown; data?: unknown }[]): void {
  for (const result of results) {
    expect(result.error, `a command failed in transport: ${JSON.stringify(result.error)}`).toBeNull();
    const body = result.data;
    expect(
      body !== null && typeof body === "object" && !Array.isArray(body),
      `a command answered with ${body === null ? "null" : typeof body}: ${JSON.stringify(body)}`,
    ).toBe(true);
    expect(
      typeof (body as Record<string, unknown>).ok,
      `a command answered without a boolean ok: ${JSON.stringify(body)}`,
    ).toBe("boolean");
  }
}

const STOCK_REFUSALS = ["insufficient_stock", "insufficient_stock_at_location"];

async function cancelOrder(orderId: string) {
  const { data } = await salesRep.api.rpc("staff_cancel_order", {
    p_order_id: orderId,
    p_reason: "stock invariant test teardown",
    p_idempotency_key: randomUUID(),
  });
  expect(data?.ok, JSON.stringify(data)).toBe(true);
}

beforeEach(async () => {
  await ensureAvailable(120);
});

afterAll(async () => {
  await ensureAvailable(400);
});

describe("commands arriving at the same moment", () => {
  it("does not let a reservation and a batch both take the last of the stock", async () => {
    const before = await availability();
    expect(before.available).toBeGreaterThan(0);

    const orderId = await draftOrder(before.available);
    const batchId = await draftBatch(before.available);

    const [order, batch] = await Promise.all([confirmOrder(orderId), approveBatch(batchId)]);

    expectNoTransportFailure([order, batch]);

    const succeeded = [order, batch].filter((r) => r.data?.ok === true);
    const refused = [order, batch].filter((r) => r.data?.ok === false);

    expect(succeeded.length, "exactly one of the two may take the last of the stock").toBe(1);
    expect(refused.length).toBe(1);
    expect(STOCK_REFUSALS, JSON.stringify(refused[0].data)).toContain(refused[0].data.reason);

    const after = await availability();
    expect(after.available, "availability may reach zero; it may never pass it").toBeGreaterThanOrEqual(0);
    expect(after.available).toBe(0);

    if (batch.data?.ok === true) {
      expect(after.physical, "the batch consumed it").toBe(before.physical - before.available);
      expect(after.promised).toBe(before.promised);
    } else {
      expect(after.physical, "the reservation moved nothing").toBe(before.physical);
      expect(after.promised).toBe(before.promised + before.available);
    }

    if (order.data?.ok === true) await cancelOrder(orderId);
  });

  it("does not let a batch and a negative correction both take the last of the stock", async () => {
    const before = await availability();
    expect(before.available).toBeGreaterThan(0);

    const batchId = await draftBatch(before.available);
    const adjustmentId = await draftAdjustment(-before.available);

    const [batch, adjustment] = await Promise.all([
      approveBatch(batchId),
      approveAdjustment(adjustmentId),
    ]);

    expectNoTransportFailure([batch, adjustment]);

    const succeeded = [batch, adjustment].filter((r) => r.data?.ok === true);
    const refused = [batch, adjustment].filter((r) => r.data?.ok === false);

    expect(succeeded.length, "exactly one of the two may take the last of the stock").toBe(1);
    expect(refused.length).toBe(1);
    expect(STOCK_REFUSALS, JSON.stringify(refused[0].data)).toContain(refused[0].data.reason);

    const after = await availability();
    expect(after.available).toBe(0);
    expect(after.physical).toBe(before.physical - before.available);
    expect(after.promised).toBe(before.promised);
  });
});
