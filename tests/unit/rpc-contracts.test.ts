// @vitest-environment node
import { describe, expect, it } from "vitest";

import { checkContracts, extractRpcCalls, parsePgProcRows } from "@/scripts/check-rpc-contracts.mjs";

describe("RPC contract extraction", () => {
  it("extracts every RPC call site in lib/ and app/ without unresolved wrappers or spreads", () => {
    const { calls, unresolved } = extractRpcCalls(process.cwd());
    expect(unresolved).toEqual([]);
    expect(calls.length).toBeGreaterThan(70);

    const byFn = new Map<string, string[][]>();
    for (const call of calls) {
      const list = byFn.get(call.fn) ?? [];
      list.push(call.argKeys);
      byFn.set(call.fn, list);
    }

    expect(byFn.get("staff_request_imprest_funding")).toContainEqual([
      "p_amount_tzs",
      "p_reason",
      "p_idempotency_key",
    ]);
    expect(byFn.get("admin_add_supplier")).toContainEqual(["p_name", "p_idempotency_key"]);
    expect(byFn.get("staff_create_order")).toContainEqual([
      "p_customer_id",
      "p_lines",
      "p_idempotency_key",
    ]);
    expect(byFn.get("staff_record_payment")).toContainEqual([
      "p_invoice_id",
      "p_method",
      "p_amount_tzs",
      "p_idempotency_key",
    ]);
    expect(byFn.get("staff_enter_till_count")).toContainEqual([
      "p_business_date",
      "p_previous_count_id",
      "p_counted",
      "p_note",
      "p_late_reason",
      "p_idempotency_key",
    ]);
    expect(byFn.get("staff_till_days")).toContainEqual([
      "p_limit",
      "p_offset",
      "p_open_only",
      "p_state",
    ]);
    expect(byFn.get("staff_imprest_open_count_days")).toContainEqual(["p_limit", "p_offset"]);
    expect(byFn.get("staff_imprest_fund_state")).toContainEqual([]);
    expect(byFn.get("staff_imprest_spending_position")).toContainEqual([]);
    expect(byFn.get("admin_record_accountability_decision")).toContainEqual([
      "p_subject_type",
      "p_subject_id",
      "p_decision",
      "p_nobody_identified",
      "p_responsible_staff",
      "p_idempotency_key",
    ]);
  });

  it("refuses missing functions, unknown parameter names, and missing required parameters", () => {
    const signatures = parsePgProcRows([
      {
        proname: "staff_example",
        arg_names: ["p_id", "p_expected_version", "p_note"],
        pronargs: 3,
        pronargdefaults: 1,
        arg_modes: [],
      },
    ]);

    expect(
      checkContracts([{ file: "lib/x.ts", line: 10, fn: "staff_missing", argKeys: [] }], signatures),
    ).toEqual(["lib/x.ts:10: api.staff_missing does not exist in schema api"]);

    expect(
      checkContracts(
        [
          {
            file: "lib/x.ts",
            line: 20,
            fn: "staff_example",
            argKeys: ["p_id", "p_wrong_version"],
          },
        ],
        signatures,
      )[0],
    ).toContain("does not match (p_id, p_expected_version, p_note?)");

    expect(
      checkContracts(
        [{ file: "lib/x.ts", line: 30, fn: "staff_example", argKeys: ["p_id"] }],
        signatures,
      )[0],
    ).toContain("does not match (p_id, p_expected_version, p_note?)");
  });

  it("permits omitted defaulted parameters, zero-arg functions, OUT modes, and overloads", () => {
    const signatures = parsePgProcRows([
      {
        proname: "staff_imprest_counts",
        arg_names: ["p_limit", "p_offset", "p_business_date", "id", "total"],
        pronargs: 3,
        pronargdefaults: 1,
        arg_modes: ["i", "i", "i", "t", "t"],
      },
      {
        proname: "staff_imprest_fund_state",
        arg_names: [],
        pronargs: 0,
        pronargdefaults: 0,
        arg_modes: [],
      },
    ]);

    const errors = checkContracts(
      [
        { file: "lib/a.ts", line: 1, fn: "staff_imprest_counts", argKeys: ["p_limit", "p_offset"] },
        {
          file: "lib/a.ts",
          line: 2,
          fn: "staff_imprest_counts",
          argKeys: ["p_limit", "p_offset", "p_business_date"],
        },
        { file: "lib/b.ts", line: 3, fn: "staff_imprest_fund_state", argKeys: [] },
      ],
      signatures,
    );
    expect(errors).toEqual([]);
  });
});
