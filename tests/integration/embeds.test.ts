import { beforeAll, describe, expect, it } from "vitest";

import { createLiveStaff, ensureDirector, type Fixture } from "@/tests/integration/helpers";

/**
 * PostgREST embedded-relation and hint contract checks across every loader module.
 *
 * Explicit `!fkey` and `!inner` hints type-check cleanly even when a new migration adds a second
 * foreign key or renames a relationship, and then fail at runtime with PGRST201 or PGRST200. Every
 * check below issues only `.select(...).limit(1)` reads, so the file has zero shared-state
 * dependencies and can run independently in any order.
 */

let director: Fixture;
let manager: Fixture;
let cashier: Fixture;
let salesRep: Fixture;

beforeAll(async () => {
  director = await ensureDirector();
  [manager, cashier, salesRep] = await Promise.all([
    createLiveStaff(director, "manager"),
    createLiveStaff(director, "cashier"),
    createLiveStaff(director, "sales_rep"),
  ]);
});

describe("PostgREST embedded relations across screen loaders", () => {
  it("resolves catalogue embeds", async () => {
    const { error } = await director.read
      .from("product_prices")
      .select("id, product_id, price_tzs, previous_price_tzs, reason, effective_at, profiles!inner(full_name)")
      .limit(1);
    expect(error, error?.message).toBeNull();
  });

  it("resolves every inventory embed", async () => {
    const ledger = await director.read
      .from("inventory_ledger")
      .select(`
        id, product_id, location_code, quantity_delta, movement_kind, source_type, source_id,
        occurred_at,
        actor:profiles!inventory_ledger_actor_id_fkey(full_name),
        approver:profiles!inventory_ledger_approved_by_fkey(full_name)
      `)
      .limit(1);
    expect(ledger.error, ledger.error?.message).toBeNull();

    const receipts = await director.read
      .from("stock_receipts")
      .select(`
        id, supplier_id, location_code, delivery_note_ref, delivery_date, entered_role, entered_at,
        suppliers!inner(name),
        profiles!stock_receipts_entered_by_fkey(full_name)
      `)
      .limit(1);
    expect(receipts.error, receipts.error?.message).toBeNull();

    const transfers = await director.read
      .from("stock_transfers")
      .select(`
        id, from_location, to_location, note, entered_at,
        profiles!stock_transfers_entered_by_fkey(full_name)
      `)
      .limit(1);
    expect(transfers.error, transfers.error?.message).toBeNull();

    const adjustments = await director.read
      .from("stock_adjustments")
      .select(`
        id, product_id, location_code, quantity_delta, reason, entered_at,
        profiles!stock_adjustments_entered_by_fkey(full_name)
      `)
      .limit(1);
    expect(adjustments.error, adjustments.error?.message).toBeNull();

    const approvals = await director.read
      .from("approval_requests")
      .select(`
        entity_id, status, approved_at, approved_role,
        profiles!approval_requests_approved_by_fkey(full_name)
      `)
      .limit(1);
    expect(approvals.error, approvals.error?.message).toBeNull();

    const decisions = await director.read
      .from("approval_decisions")
      .select(`
        request_id, outcome, note, decided_at, decided_role,
        approval_requests!inner(entity_id, entity_type),
        profiles!approval_decisions_decided_by_fkey(full_name)
      `)
      .eq("approval_requests.entity_type", "stock_receipt")
      .limit(1);
    expect(decisions.error, decisions.error?.message).toBeNull();
  });

  it("resolves every production embed", async () => {
    const recipe = await director.read
      .from("production_recipe_inputs")
      .select("product_id, standard_quantity, sort_order, products!inner(id, name, unit_code)")
      .limit(1);
    expect(recipe.error, recipe.error?.message).toBeNull();

    const yields = await director.read
      .from("production_yield_ranges")
      .select("product_id, min_per_batch, max_per_batch, products!inner(id, name, unit_code)")
      .limit(1);
    expect(yields.error, yields.error?.message).toBeNull();

    const batches = await director.read
      .from("production_batches")
      .select(`
        id, batch_no, location_code, status, moulded_at, yield_note,
        entered_role, entered_at, decided_role, decided_at, decision_reason,
        entered:profiles!production_batches_entered_by_fkey(full_name),
        decided:profiles!production_batches_decided_by_fkey(full_name)
      `)
      .limit(1);
    expect(batches.error, batches.error?.message).toBeNull();

    const inputs = await director.read
      .from("production_batch_inputs")
      .select("batch_id, product_id, standard_quantity, actual_quantity, variance_quantity, products!inner(id, name, unit_code)")
      .limit(1);
    expect(inputs.error, inputs.error?.message).toBeNull();

    const lots = await director.read
      .from("production_lots")
      .select(`
        id, batch_id, product_id, quantity_moulded, rejected_at_moulding,
        moulding_reject_reason, curing_started_at, inspected_at, accepted_quantity,
        rejected_at_inspection, inspection_reject_reason,
        products!inner(id, name, unit_code)
      `)
      .limit(1);
    expect(lots.error, lots.error?.message).toBeNull();
  });

  it("resolves every sales embed", async () => {
    const orders = await salesRep.read
      .from("orders")
      .select("id, order_no, status, is_cash_sale, created_at, customers!inner(name)")
      .limit(1);
    expect(orders.error, orders.error?.message).toBeNull();

    const detail = await salesRep.read
      .from("orders")
      .select(`
        id, order_no, customer_id, status, is_cash_sale, discount_percent, discount_reason,
        created_role, created_at, cancel_reason,
        customers!inner(name),
        profiles!orders_created_by_fkey(full_name),
        invoices(id)
      `)
      .limit(1);
    expect(detail.error, detail.error?.message).toBeNull();

    const discounts = await salesRep.read
      .from("approval_requests")
      .select(`
        id, requested_percent, required_role, status, request_seq,
        requester:profiles!approval_requests_requested_by_fkey(full_name),
        approver:profiles!approval_requests_approved_by_fkey(full_name)
      `)
      .eq("entity_type", "order")
      .limit(1);
    expect(discounts.error, discounts.error?.message).toBeNull();
  });

  it("resolves every settlement and dispatch embed and view", async () => {
    const invoices = await cashier.read
      .from("invoices")
      .select(`
        id, invoice_no, order_id, customer_id, business_date, cancelled_at,
        settlement_approved_at,
        orders!inner(order_no, is_cash_sale),
        customers!inner(name)
      `)
      .limit(1);
    expect(invoices.error, invoices.error?.message).toBeNull();

    const payments = await cashier.read
      .from("payments")
      .select(`
        id, invoice_id, amount_tzs, method, reverses_id, business_date, received_at,
        profiles!payments_received_by_fkey(full_name)
      `)
      .limit(1);
    expect(payments.error, payments.error?.message).toBeNull();

    const credits = await cashier.read
      .from("credit_authorisations")
      .select(`
        id, invoice_id, amount_tzs, reason,
        profiles!credit_authorisations_requested_by_fkey(full_name)
      `)
      .limit(1);
    expect(credits.error, credits.error?.message).toBeNull();

    const dispatches = await cashier.read
      .from("dispatches")
      .select(`
        id, invoice_id, dispatch_note_no, source_location, status, assigned_at, released_at,
        invoices!inner(invoice_no, orders!inner(customers!inner(name))),
        storekeepers!inner(full_name),
        profiles!dispatches_assigned_by_fkey(full_name)
      `)
      .limit(1);
    expect(dispatches.error, dispatches.error?.message).toBeNull();

    const unreleased = await manager.read
      .from("paid_but_unreleased")
      .select("allocation_id, invoice_id, invoice_no, customer_name, product_id, outstanding_quantity, days_waiting")
      .limit(1);
    expect(unreleased.error, unreleased.error?.message).toBeNull();

    const walkIns = await cashier.read
      .from("cash_sales_awaiting_payment")
      .select("order_id, order_no, customer_name, total_tzs")
      .limit(1);
    expect(walkIns.error, walkIns.error?.message).toBeNull();

    const storekeepers = await cashier.read
      .from("storekeepers")
      .select("id, storekeeper_code, full_name")
      .limit(1);
    expect(storekeepers.error, storekeepers.error?.message).toBeNull();

    const assignableInvoices = await cashier.read
      .from("assignable_dispatch_invoices")
      .select("invoice_id, invoice_no, customer_name, days_waiting")
      .limit(1);
    expect(assignableInvoices.error, assignableInvoices.error?.message).toBeNull();

    const assignableLines = await cashier.read
      .from("assignable_dispatch_lines")
      .select("allocation_id, invoice_id, product_id, assignable_quantity")
      .limit(1);
    expect(assignableLines.error, assignableLines.error?.message).toBeNull();

    const settlements = await cashier.read
      .from("invoice_settlement")
      .select("invoice_id, total_tzs, amount_paid_tzs, approved_credit_tzs, outstanding_tzs, status, releasable")
      .limit(1);
    expect(settlements.error, settlements.error?.message).toBeNull();
  });

  it("resolves report delivery and imprest disbursement embeds", async () => {
    const deliveries = await director.read
      .from("report_deliveries")
      .select("snapshot_id, recipient_id, recipient_role, profiles!inner(full_name)")
      .limit(1);
    expect(deliveries.error, deliveries.error?.message).toBeNull();

    const imprestSelect = `
      id, disbursement_no, status, version, amount_tzs, approved_tzs:imprest_disbursement_approved_tzs,
      category, purpose, proposed_by, proposed_at,
      approved_by, approved_at, rejected_by, rejected_at, rejection_reason, withdrawn_at,
      withdrawal_reason, cancelled_by, cancelled_at, cancellation_reason,
      imprest_disbursement_handouts(recipient, handed_out_at),
      imprest_settlements(id, cycle, approved_tzs, used_tzs, returned_tzs, unaccounted_tzs,
                          unaccounted_explanation, line_count, no_receipt_lines, settled_at),
      imprest_approval_raises(id, raise_no, status, amount_tzs, reason, requested_by, requested_at,
                              decided_by, decided_at, refusal_reason, handed_out_at, recipient),
      imprest_verifications(settlement_id, verified_by, verified_at),
      imprest_postings(id, kind, entry, amount_tzs, reversal_id, corrects_posting_id,
                       needs_director_decision, posted_at, accountability_decisions(decided_at)),
      imprest_posting_reversals(id, posting_id, status, version, original_tzs, correct_tzs, reason,
                                requested_by, requested_role, requested_at, decided_by, decided_at,
                                rejection_reason),
      imprest_settlement_returns(settlement_id, reason, returned_by, returned_at)
    `;

    for (const reader of [director, manager]) {
      const { error } = await reader.read.from("imprest_disbursements").select(imprestSelect).limit(1);
      expect(error, `${reader.role}: ${error?.message}`).toBeNull();
    }
  });
});
