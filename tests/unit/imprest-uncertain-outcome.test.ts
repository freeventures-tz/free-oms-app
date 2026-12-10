import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import sw from "@/messages/sw.json";

/**
 * Review F1 on PR #49: an imprest command whose response is lost was reported as "nothing was
 * changed", while the request, approval or receipt may already have committed.
 *
 * postgrest-js does not throw when the connection drops. It RETURNS an error with `code: ""` and
 * status 0, and a gateway that answers with a page rather than PostgREST returns one with no code
 * at all. Only an error that carries a code is an answer from PostgREST or PostgreSQL, and only
 * then did the call's transaction roll back.
 *
 * Kept table-driven across every command adapter (imprest, till, accountability, and admin accounts)
 * so any copy of the mapper regressing fails unit checks immediately.
 */

const rpc = vi.fn();
const serviceRpc = vi.fn();
const updateUserById = vi.fn();

vi.mock("@/lib/supabase/api", () => ({
  userApi: async () => ({ rpc }),
  serviceApi: () => ({ rpc: serviceRpc }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { updateUserById } } }),
}));

const { confirmReceived, requestFunding } = await import("@/lib/imprest/commands");
const { enterTillCount } = await import("@/lib/till/commands");
const { recordDecision } = await import("@/lib/accountability/decisions");
const { applyPhoneChangeAtAuth, resetUserPassword } = await import("@/lib/admin/accounts");

const KEY = "0b7b0a55-0000-4000-8000-000000000001";
const FUNDING = "0b7b0a55-0000-4000-8000-000000000002";
const HANDOVER = "0b7b0a55-0000-4000-8000-000000000003";
const USER = "0b7b0a55-0000-4000-8000-000000000004";
const COMMAND = "0b7b0a55-0000-4000-8000-000000000005";

const lostResponse = {
  data: null,
  error: { message: "TypeError: fetch failed", details: "", hint: "", code: "" },
  status: 0,
};

const tillInput = {
  businessDate: "2026-10-08",
  previousCountId: null,
  counted: {
    cash: 10000,
    mixx_by_yas: 0,
    halopesa: 0,
    mwanga_hakika_transfer: 0,
    crdb_transfer: 0,
    cheque: 0,
  },
  note: null,
  lateReason: null,
  idempotencyKey: KEY,
};

const decisionInput = {
  subjectType: "imprest_unexplained_loss" as const,
  subjectId: FUNDING,
  decision: "Verified shortage with custodian.",
  nobodyIdentified: true,
  responsibleStaff: [],
  idempotencyKey: KEY,
};

describe("an imprest command that reached no verdict", () => {
  beforeEach(() => rpc.mockReset());

  it("is reported as unconfirmed when the connection dropped", async () => {
    rpc.mockResolvedValueOnce(lostResponse);
    const result = await requestFunding({ amount: 50000, reason: "Yard float", idempotencyKey: KEY });
    expect(result).toEqual({ ok: false, reason: "unconfirmed" });
  });

  it("is reported as unconfirmed when a gateway answered instead of PostgREST", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "<html>502</html>" }, status: 502 });
    const result = await confirmReceived({
      fundingId: FUNDING,
      expectedVersion: 3,
      handoverId: HANDOVER,
      idempotencyKey: KEY,
    });
    expect(result).toEqual({ ok: false, reason: "unconfirmed" });
  });

  it("replays on a retry with the same key, which is what the retry sends", async () => {
    rpc.mockResolvedValueOnce(lostResponse);
    rpc.mockResolvedValueOnce({ data: { ok: true, reason: "replayed" }, error: null, status: 200 });
    const input = { amount: 50000, reason: "Yard float", idempotencyKey: KEY };

    expect(await requestFunding(input)).toEqual({ ok: false, reason: "unconfirmed" });
    expect(await requestFunding(input)).toEqual({ ok: true, reason: "replayed" });
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  });
});

describe("uncertain outcomes across every command adapter", () => {
  beforeEach(() => {
    rpc.mockReset();
    serviceRpc.mockReset();
    updateUserById.mockReset();
  });

  const rpcAdapters = [
    {
      name: "imprest requestFunding",
      run: () => requestFunding({ amount: 50000, reason: "Yard float", idempotencyKey: KEY }),
    },
    {
      name: "imprest confirmReceived",
      run: () =>
        confirmReceived({
          fundingId: FUNDING,
          expectedVersion: 3,
          handoverId: HANDOVER,
          idempotencyKey: KEY,
        }),
    },
    {
      name: "till enterTillCount",
      run: () => enterTillCount(tillInput),
    },
    {
      name: "accountability recordDecision",
      run: () => recordDecision(decisionInput),
    },
  ] as const;

  it.each(rpcAdapters)(
    "$name reports unconfirmed on empty/missing error code and generic on PostgREST codes",
    async ({ run }) => {
      rpc.mockResolvedValueOnce(lostResponse);
      expect(await run()).toEqual({ ok: false, reason: "unconfirmed" });

      rpc.mockResolvedValueOnce({ data: null, error: { message: "<html>502</html>" }, status: 502 });
      expect(await run()).toEqual({ ok: false, reason: "unconfirmed" });

      rpc.mockResolvedValueOnce({ data: null, error: { message: "refused", code: "23505" }, status: 400 });
      expect(await run()).toEqual({ ok: false, reason: "generic" });
    },
  );

  it.each([
    {
      name: "resetUserPassword",
      expectedReason: "reset_unconfirmed",
      run: () =>
        resetUserPassword(USER, KEY, {
          rpc: vi.fn().mockResolvedValue({ data: { ok: true, command: { id: COMMAND } }, error: null }),
        }),
    },
    {
      name: "applyPhoneChangeAtAuth",
      expectedReason: "phone_change_unconfirmed",
      run: () =>
        applyPhoneChangeAtAuth({
          id: COMMAND,
          target_user_id: USER,
          payload: { phone_e164: "+255712345678", previous_phone_e164: "+255712345677" },
        }),
    },
  ] as const)(
    "admin $name reports $expectedReason when Auth committed but completion confirmation fails",
    async ({ expectedReason, run }) => {
      serviceRpc
        .mockResolvedValueOnce({ data: { ok: true }, error: null })
        .mockResolvedValueOnce({ data: null, error: { message: "fetch failed", code: "" } });
      updateUserById.mockResolvedValueOnce({ error: null });
      expect(await run()).toEqual({ ok: false, reason: expectedReason });

      serviceRpc
        .mockResolvedValueOnce({ data: { ok: true }, error: null })
        .mockResolvedValueOnce({ data: { ok: false }, error: null });
      updateUserById.mockResolvedValueOnce({ error: null });
      expect(await run()).toEqual({ ok: false, reason: expectedReason });
    },
  );
});

describe("an imprest command the database refused", () => {
  beforeEach(() => rpc.mockReset());

  it("is still not permitted when the live role check raised", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "caller is not a live Director", details: "", hint: "", code: "42501" },
      status: 403,
    });
    const result = await requestFunding({ amount: 50000, reason: "Yard float", idempotencyKey: KEY });
    expect(result).toEqual({ ok: false, reason: "not_permitted" });
  });

  it("is generic, and truly changed nothing, when PostgreSQL or PostgREST answered with a code", async () => {
    for (const code of ["23505", "57014", "PGRST301"]) {
      rpc.mockResolvedValueOnce({ data: null, error: { message: "refused", code }, status: 400 });
      const result = await requestFunding({ amount: 50000, reason: "Yard float", idempotencyKey: KEY });
      expect(result, code).toEqual({ ok: false, reason: "generic" });
    }
  });
});

describe("the unconfirmed message", () => {
  const messages = { en, sw } as const;

  it.each(["en", "sw"] as const)("never claims nothing changed, and points at the same-key retry (%s)", (locale) => {
    const text = messages[locale].imprestErrors.unconfirmed;
    expect(text).toBeTruthy();
    expect(text).not.toBe(messages[locale].imprestErrors.generic);
    expect(text).toContain(messages[locale].common.retry);
    const noChange = locale === "en" ? /nothing was changed/i : /hakuna kilichobadilishwa/i;
    expect(text).not.toMatch(noChange);
  });
});
