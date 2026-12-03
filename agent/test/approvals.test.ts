import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Wallet } from "ethers";
import { describe, expect, it } from "vitest";
import { approvalMessage, processPending, writeApproval } from "../src/loop/approvals.js";
import { emptyState } from "../src/loop/state.js";
import { tick, type TickDeps } from "../src/loop/tick.js";
import { buildPolicy, usdToTinybar } from "../src/policy/policy.js";
import { ScriptedProposer } from "../src/proposer/proposer.js";
import { type DecisionReceipt, verifyApproval, verifyChain, verifyReceipt } from "../src/receipt/receipt.js";

const RATE = 0.05;
const agent = Wallet.createRandom();
const human = Wallet.createRandom();
const usd = (x: number) => usdToTinybar(x, RATE);
const bigSwap = { action: "swap", tokenOut: "0.0.1183558", amountTinybar: usd(0.15), rationale: "larger swap" };

function setup(approvers = [human.address]) {
  const policy = buildPolicy("testnet", RATE, {
    router: "0.0.19264",
    swapOut: ["0.0.1183558"],
    x402FeePayers: ["0.0.7162784"],
    approvers,
  });
  const published: DecisionReceipt[] = [];
  let t = 1_800_000_000_000;
  const deps: TickDeps = {
    network: "testnet",
    caip2: "eip155:296",
    policy,
    router: "0.0.19264",
    proposer: new ScriptedProposer([bigSwap]),
    signer: agent,
    labels: ["test"],
    getPrice: async () => 0.05,
    getBalanceTinybar: async () => "900000000",
    priceSource: "test",
    executor: {
      plan: async (a) => ({ payloadHash: "d".repeat(64), plan: a }),
      execute: async () => ({ transactionId: "0.0.1@9.9", consensusTimestamp: "9.9", feeTinybar: "1000", status: "SUCCESS" }),
    },
    publish: async (doc) => {
      published.push(doc);
      return { sequenceNumber: published.length, consensusTimestamp: `${published.length}.0` };
    },
    now: () => t,
  };
  const advance = (ms: number) => (t += ms);
  const state = emptyState("testnet");
  const dir = mkdtempSync(join(tmpdir(), "amber-approvals-"));
  return { deps, state, published, advance, dir, policy };
}

async function makeWait(s: ReturnType<typeof setup>) {
  for (let k = 0; k < 5; k++) {
    s.advance(60_000);
    await tick(s.state, s.deps);
  }
  const wait = s.published.at(-1)!;
  expect(wait.record.decision.outcome).toBe("WAIT");
  return wait;
}

const sign = async (w: Wallet, waitHash: string, by = w.address) => ({
  by,
  at: "2026-12-03T00:00:00Z",
  signature: await w.signMessage(approvalMessage(waitHash)),
  wait: waitHash,
});

describe("WAIT approval (off-chain, signed)", () => {
  it("WAIT receipts carry the approver list and stay pending", async () => {
    const s = setup();
    const wait = await makeWait(s);
    expect(wait.record.decision.approvers).toEqual([human.address.toLowerCase()]);
    expect(s.state.pending).toHaveLength(1);
    expect(await processPending(s.state, s.deps, s.dir)).toEqual([]);
  });

  it("an allowed human approval executes the exact swap: ALLOWED then SIGNED, both carrying the approval", async () => {
    const s = setup();
    const wait = await makeWait(s);
    writeApproval(s.dir, await sign(human, wait.content_sha256));
    const [r] = await processPending(s.state, s.deps, s.dir);
    expect(r).toMatchObject({ outcome: "SIGNED" });
    const [allowed, signed] = s.published.slice(-2);
    expect(allowed!.record.decision.outcome).toBe("ALLOWED");
    expect(allowed!.record.decision.reason).toMatch(/^approved/);
    expect(signed!.record.approval?.wait).toBe(wait.content_sha256);
    expect(verifyApproval(signed!.record, wait)).toEqual({ ok: true, problems: [] });
    expect(signed!.record.intent.amount).toBe(wait.record.intent.amount);
    for (const d of s.published) expect(verifyReceipt(d).ok).toBe(true);
    expect(verifyChain(s.published).ok).toBe(true);
    expect(s.state.pending).toHaveLength(0);
    expect(s.state.spentTinybar).not.toBe("0");
  });

  it("an approval signed by the agent itself is DENIED and nothing executes", async () => {
    const s = setup([human.address, agent.address]); // even if the agent sneaks into the list
    const wait = await makeWait(s);
    writeApproval(s.dir, await sign(agent, wait.content_sha256));
    const [r] = await processPending(s.state, s.deps, s.dir);
    expect(r).toMatchObject({ outcome: "DENY" });
    expect(r!.reason).toMatch(/the agent cannot approve its own WAIT/);
    expect(s.state.spentTinybar).toBe("0");
  });

  it("an approval by someone not in the list, or a forged signature, is DENIED", async () => {
    const s = setup();
    const wait = await makeWait(s);
    writeApproval(s.dir, await sign(Wallet.createRandom(), wait.content_sha256, human.address));
    const [r] = await processPending(s.state, s.deps, s.dir);
    expect(r).toMatchObject({ outcome: "DENY" });
    expect(r!.reason).toMatch(/not signed by approval.by/);
  });

  it("an approved swap is still checked against every other limit", async () => {
    const s = setup();
    const wait = await makeWait(s);
    s.state.spentTinybar = usd(0.9); // the run cap would now be passed
    writeApproval(s.dir, await sign(human, wait.content_sha256));
    const [r] = await processPending(s.state, s.deps, s.dir);
    expect(r).toMatchObject({ outcome: "DENY" });
    expect(r!.reason).toMatch(/approved, but totalSpendCap/);
  });

  it("an unapproved WAIT becomes EXPIRED after its window", async () => {
    const s = setup();
    await makeWait(s);
    s.advance(s.policy.waitExpiresMs + 1);
    const [r] = await processPending(s.state, s.deps, s.dir);
    expect(r).toMatchObject({ outcome: "EXPIRED" });
    expect(s.state.pending).toHaveLength(0);
    expect(verifyChain(s.published).ok).toBe(true);
  });
});
