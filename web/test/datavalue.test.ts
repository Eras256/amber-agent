import { describe, expect, it } from "vitest";
import { dataStats, dataView, ruleVerdict } from "../src/datavalue.js";
import type { Entry } from "../src/mirror.js";

const volatileDown = { trend: "down", strength: 1, vol: 0.01, regime: "volatile", priceUsd: 0.05, samples: 16, sampledAt: "x" };
const calmUp = { trend: "up", strength: 0.9, vol: 0.001, regime: "calm", priceUsd: 0.05, samples: 16, sampledAt: "x" };

function entry(seq: number, decision: Record<string, unknown>): Entry {
  return {
    sequence: seq,
    consensusTimestamp: `${seq}.0`,
    payer: "0.0.1",
    transactionId: null,
    chunks: 1,
    text: null,
    error: null,
    receipt: { record: { decision } } as never,
  };
}

const skip = (forecast: object) =>
  ({ outcome: "HOLD", forecast, infoPurchase: { decision: "skip", decidedBy: "model", reason: "Would not change a hold.", whatWouldChangeMyMind: "A big gap.", costTinybar: "0", source: "none" }, dataChangedDecision: null });
const buy = (changed: boolean | null, cost = "1000000") =>
  ({ outcome: "HOLD", forecast: calmUp, infoPurchase: { decision: "buy", decidedBy: "model", reason: "Could flip it.", costTinybar: cost, source: "oracle" }, dataChangedDecision: changed });

describe("datavalue", () => {
  it("recomputes the old volatility rule from the receipt's forecast", () => {
    expect(ruleVerdict(volatileDown)).toBe("buy");
    expect(ruleVerdict(calmUp)).toBe("skip");
    expect(ruleVerdict({ ...calmUp, strength: 0.3 })).toBe("buy");
    expect(ruleVerdict(undefined)).toBeNull();
    expect(ruleVerdict({ trend: "up" })).toBeNull();
  });

  it("reads only receipts where the model decided the purchase", () => {
    expect(dataView(entry(1, { outcome: "HOLD", infoPurchase: { decision: "buy", decidedBy: "volatility rule", costTinybar: "0" } }).receipt!)).toBeNull();
    expect(dataView(entry(2, { outcome: "DENY" }).receipt!)).toBeNull();
    expect(dataView(entry(3, skip(volatileDown)).receipt!)).toMatchObject({ choice: "skipped", rule: "buy", changed: null, why: "Would not change a hold." });
    expect(dataView(entry(4, buy(true)).receipt!)).toMatchObject({ choice: "bought", changed: true, costTinybar: "1000000" });
    expect(dataView(entry(5, { ...buy(null, "0"), infoPurchase: { decision: "buy", decidedBy: "model", costTinybar: "0", refused: "allowDataSellers: x" } }).receipt!)).toMatchObject({ choice: "not bought" });
  });

  it("counts purchases, changes, skips the rule would have paid for, and the spend", () => {
    const s = dataStats([
      entry(1, skip(volatileDown)),
      entry(2, skip(calmUp)),
      entry(3, buy(true)),
      entry(4, buy(false)),
      entry(5, buy(null)),
      entry(6, { outcome: "HOLD", infoPurchase: { decision: "buy", decidedBy: "volatility rule", costTinybar: "999" } }),
      { ...entry(7, {}), receipt: null },
    ]);
    expect(s).toEqual({ decided: 5, bought: 3, changed: 1, unchanged: 1, skipped: 2, skippedWhereRuleBuys: 1, notBought: 0, spentTinybar: "3000000" });
  });
});

describe("datavalue counting", () => {
  it("counts a SIGNED execution once, with the ALLOWED decision it executes", () => {
    const allowed = { ...skip(volatileDown), outcome: "ALLOWED" };
    const signed = { ...skip(volatileDown), outcome: "SIGNED" };
    const s = dataStats([entry(56, allowed), entry(59, signed)]);
    expect(s.decided).toBe(1);
    expect(s.skipped).toBe(1);
  });
});
