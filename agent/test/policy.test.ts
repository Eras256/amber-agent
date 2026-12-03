import { describe, expect, it } from "vitest";
import { buildPolicy, evaluate, type PolicyState, usdToTinybar } from "../src/policy/policy.js";
import { policyHash } from "../src/receipt/receipt.js";

const IDS = {
  router: "0.0.19264",
  swapOut: ["0.0.1183558"],
  x402FeePayers: ["0.0.7162784"],
  dataSellers: ["0.0.11716440"],
};
const RATE = 0.05; // USD per HBAR: 1 USD = 20 HBAR = 2,000,000,000 tinybar
const testnet = buildPolicy("testnet", RATE, IDS);
const mainnet = buildPolicy("mainnet", RATE, IDS);
const fresh: PolicyState = { spentTinybar: "0", x402SpentTinybar: "0", lastSwapAtMs: null };
const NOW = 1_800_000_000_000;
const usd = (x: number) => usdToTinybar(x, RATE);
const swap = (amountUsd: number, over: object = {}) => ({
  kind: "swap" as const,
  tokenOut: "0.0.1183558",
  payTo: "0.0.19264",
  amountTinybar: usd(amountUsd),
  ...over,
});

describe("usdToTinybar", () => {
  it("converts exactly and rounds down", () => {
    expect(usdToTinybar(1, 0.05)).toBe("2000000000");
    expect(usdToTinybar(0.05, 0.05)).toBe("100000000");
    expect(usdToTinybar(1, 0.03)).toBe("3333333333");
  });
});

describe("policy: the three demo cases on testnet", () => {
  it("small swap -> ALLOWED", () => {
    expect(evaluate(swap(0.05), fresh, testnet, NOW)).toMatchObject({ outcome: "ALLOWED", rule: "swap" });
  });
  it("larger swap -> WAIT for a human", () => {
    expect(evaluate(swap(0.15), fresh, testnet, NOW)).toMatchObject({ outcome: "WAIT", rule: "approvalAbove" });
  });
  it("destination outside the allowlist -> DENY", () => {
    expect(evaluate(swap(0.05, { payTo: "0.0.666" }), fresh, testnet, NOW)).toMatchObject({
      outcome: "DENY",
      rule: "allowPayTo",
    });
  });
});

describe("policy: hard limits", () => {
  it("denies tokens not in the allowlist", () => {
    expect(evaluate(swap(0.05, { tokenOut: "0.0.999" }), fresh, testnet, NOW).rule).toBe("allowSwapOut");
  });
  it("denies above the hard cap", () => {
    expect(evaluate(swap(0.3), fresh, testnet, NOW)).toMatchObject({ outcome: "DENY", rule: "maxAmount" });
  });
  it("denies when the run would pass the total spend cap", () => {
    const spent = { ...fresh, spentTinybar: usd(0.98) };
    expect(evaluate(swap(0.05), spent, testnet, NOW)).toMatchObject({ outcome: "DENY", rule: "totalSpendCap" });
  });
  it("rate-limits swaps", () => {
    const recent = { ...fresh, lastSwapAtMs: NOW - 30_000 };
    expect(evaluate(swap(0.05), recent, testnet, NOW)).toMatchObject({ outcome: "DENY", rule: "rateLimit" });
    const later = { ...fresh, lastSwapAtMs: NOW - 121_000 };
    expect(evaluate(swap(0.05), later, testnet, NOW).outcome).toBe("ALLOWED");
  });
  it("denies zero amounts and malformed numbers", () => {
    expect(evaluate(swap(0, { amountTinybar: "0" }), fresh, testnet, NOW).rule).toBe("amount");
    expect(() => evaluate(swap(0, { amountTinybar: "1.5" }), fresh, testnet, NOW)).toThrow(/digits/);
  });
});

describe("policy: mainnet", () => {
  it("makes every swap wait for a human (approvalAbove = 0)", () => {
    expect(mainnet.approvalAboveTinybar).toBe("0");
    expect(evaluate(swap(0.05), fresh, mainnet, NOW)).toMatchObject({ outcome: "WAIT", rule: "approvalAbove" });
  });
  it("still denies above the hard cap", () => {
    expect(evaluate(swap(0.3), fresh, mainnet, NOW).outcome).toBe("DENY");
  });
});

describe("policy: x402 data purchases have their own caps", () => {
  const buy = (amountUsd: number, feePayer = "0.0.7162784", payTo = "0.0.11716440") => ({
    kind: "x402" as const,
    feePayer,
    payTo,
    amountTinybar: usd(amountUsd),
    resource: "/price",
  });
  it("allows a cheap purchase from an allowed facilitator and seller", () => {
    expect(evaluate(buy(0.001), fresh, testnet, NOW)).toMatchObject({ outcome: "ALLOWED", rule: "x402" });
  });
  it("denies an unknown facilitator", () => {
    expect(evaluate(buy(0.001, "0.0.1"), fresh, testnet, NOW).rule).toBe("allowFeePayers");
  });
  it("denies a 402 that quotes a payee other than the allowed seller", () => {
    expect(evaluate(buy(0.001, "0.0.7162784", "0.0.666"), fresh, testnet, NOW)).toMatchObject({
      outcome: "DENY",
      rule: "allowDataSellers",
    });
  });
  it("denies above the per-call cap", () => {
    expect(evaluate(buy(0.02), fresh, testnet, NOW).rule).toBe("x402PerCallCap");
  });
  it("denies when total data spend would pass its cap", () => {
    const spent = { ...fresh, x402SpentTinybar: usd(0.195) };
    expect(evaluate(buy(0.01), spent, testnet, NOW).rule).toBe("x402TotalCap");
  });
});

describe("policyHash binds the verdict to the exact limits", () => {
  it("every verdict carries the hash of the config it used", () => {
    const v = evaluate(swap(0.05), fresh, testnet, NOW);
    expect(v.policyHash).toBe(policyHash(testnet));
    expect(v.policyVersion).toBe("rules-v1+ext.1");
  });
  it("changes when any limit or the exchange rate changes", () => {
    expect(policyHash(buildPolicy("testnet", 0.051, IDS))).not.toBe(policyHash(testnet));
    expect(policyHash(mainnet)).not.toBe(policyHash(testnet));
  });
});
