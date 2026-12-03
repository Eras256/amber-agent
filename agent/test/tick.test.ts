import { Wallet } from "ethers";
import { describe, expect, it } from "vitest";
import { tick, type TickDeps } from "../src/loop/tick.js";
import { emptyState, type LoopState } from "../src/loop/state.js";
import { buildPolicy, usdToTinybar } from "../src/policy/policy.js";
import { ScriptedProposer, type Proposer } from "../src/proposer/proposer.js";
import { type DecisionReceipt, policyHash, verifyChain, verifyReceipt } from "../src/receipt/receipt.js";

const RATE = 0.05;
const IDS = { router: "0.0.19264", swapOut: ["0.0.1183558"], x402FeePayers: ["0.0.7162784"] };
const policy = buildPolicy("testnet", RATE, IDS);
const usd = (x: number) => usdToTinybar(x, RATE);
const signer = Wallet.createRandom();
const swap = (amountUsd: number, tokenOut = "0.0.1183558") => ({
  action: "swap",
  tokenOut,
  amountTinybar: usd(amountUsd),
  rationale: "test proposal",
});

function setup(proposer: Proposer, prices: number[] = Array(10).fill(0.05)) {
  const published: DecisionReceipt[] = [];
  let t = 1_800_000_000_000;
  let i = 0;
  const deps: TickDeps = {
    network: "testnet",
    caip2: "eip155:296",
    policy,
    router: IDS.router,
    proposer,
    signer,
    labels: ["test"],
    getPrice: async () => prices[i++ % prices.length]!,
    getBalanceTinybar: async () => "900000000",
    priceSource: "test",
    publish: async (doc) => {
      published.push(doc);
      return { sequenceNumber: published.length, consensusTimestamp: `${1000 + published.length}.0` };
    },
    now: () => (t += 180_000),
  };
  const state: LoopState = emptyState("testnet");
  return { deps, state, published };
}

async function warm(state: LoopState, deps: TickDeps) {
  for (let k = 0; k < 4; k++) expect((await tick(state, deps)).status).toBe("warming_up");
}

describe("tick", () => {
  it("waits for enough price samples before deciding", async () => {
    const { deps, state, published } = setup(new ScriptedProposer([swap(0.05)]));
    await warm(state, deps);
    expect(published).toHaveLength(0);
  });

  it("publishes ALLOWED, WAIT, DENY, HOLD and MALFORMED receipts, chained", async () => {
    const proposer = new ScriptedProposer([
      swap(0.05),
      swap(0.15),
      swap(0.05, "0.0.999"),
      { action: "hold", tokenOut: null, amountTinybar: "0", rationale: "weak signal" },
      { action: "swap", tokenOut: "0.0.1183558", amountTinybar: "lots", rationale: "x" },
    ]);
    const { deps, state, published } = setup(proposer);
    await warm(state, deps);
    const outcomes = [];
    for (let k = 0; k < 5; k++) {
      const r = await tick(state, deps);
      if (r.status === "published") outcomes.push(r.outcome);
    }
    expect(outcomes).toEqual(["ALLOWED", "WAIT", "DENY", "HOLD", "MALFORMED"]);
    for (const doc of published) expect(verifyReceipt(doc)).toEqual({ ok: true, problems: [] });
    expect(verifyChain(published).ok).toBe(true);
    expect(published[0]!.record.prev).toBeUndefined();
    expect(state.prev).toBe(published[4]!.content_sha256);
  });

  it("records the forecast, the proposal, the infoPurchase shape and one policyHash", async () => {
    const { deps, state, published } = setup(new ScriptedProposer([swap(0.05), swap(0.05)]));
    await warm(state, deps);
    await tick(state, deps);
    await tick(state, deps);
    const d = published[0]!.record.decision;
    expect(d.forecast).toMatchObject({ trend: "flat", source: "test" });
    expect(d.proposal).toMatchObject({ action: "swap", model: "scripted" });
    expect(d.infoPurchase).toEqual({
      decision: "buy",
      reason: expect.stringMatching(/ambiguous/),
      costTinybar: "0",
      source: "not purchased yet: x402 client not wired",
    });
    expect(published.map((p) => p.record.decision.policyHash)).toEqual([policyHash(policy), policyHash(policy)]);
    expect(published[0]!.record.intent).toMatchObject({ to: "0.0.19264", resource: "0.0.1183558", method: "swapExactETHForTokens" });
    expect(published[0]!.record.labels).toEqual(["test"]);
  });

  it("turns a crashing proposer into a MALFORMED receipt", async () => {
    const crashing: Proposer = { name: "boom", propose: async () => { throw new Error("kaput"); } };
    const { deps, state, published } = setup(crashing);
    await warm(state, deps);
    const r = await tick(state, deps);
    expect(r).toMatchObject({ status: "published", outcome: "MALFORMED" });
    expect(published[0]!.record.decision.reason).toMatch(/kaput/);
  });

  it("turns a policy error into an ENGINE_ERROR receipt", async () => {
    const { deps, state } = setup(new ScriptedProposer([swap(0.05)]));
    deps.policy = { ...policy, maxAmountTinybar: "not-a-number" };
    await warm(state, deps);
    const r = await tick(state, deps);
    expect(r).toMatchObject({ status: "published", outcome: "ENGINE_ERROR" });
  });

  it("reports an unavailable price without publishing", async () => {
    const { deps, state, published } = setup(new ScriptedProposer([swap(0.05)]));
    deps.getPrice = async () => { throw new Error("API down"); };
    expect(await tick(state, deps)).toEqual({ status: "price_unavailable", error: "API down" });
    expect(published).toHaveLength(0);
  });
});
