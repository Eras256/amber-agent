import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Wallet } from "ethers";
import { describe, expect, it } from "vitest";
import { scheduleStatus, type ScheduleStatus } from "../src/exec/schedule.js";
import { approvalMessage, processPending, writeApproval } from "../src/loop/approvals.js";
import { emptyState } from "../src/loop/state.js";
import { tick, type TickDeps } from "../src/loop/tick.js";
import { buildPolicy, usdToTinybar } from "../src/policy/policy.js";
import { ScriptedProposer } from "../src/proposer/proposer.js";
import { type DecisionReceipt, verifyApproval, verifyChain, verifyReceipt } from "../src/receipt/receipt.js";

describe("scheduleStatus (mirror node)", () => {
  const mirror = "https://m";
  it("is pending until executed, then returns the scheduled transaction's result", async () => {
    expect(await scheduleStatus(mirror, "0.0.9", 1_000, async () => ({ executed_timestamp: null, expiration_time: "2000.0" }))).toEqual({
      state: "pending",
    });
    const fetchJson = async (u: string) =>
      u.includes("/schedules/")
        ? { executed_timestamp: "1500.000000001" }
        : { transactions: [{ transaction_id: "0.0.5-1-2", result: "SUCCESS", charged_tx_fee: 1234, consensus_timestamp: "1500.000000001" }] };
    expect(await scheduleStatus(mirror, "0.0.9", 1_000, fetchJson)).toEqual({
      state: "executed",
      transactionId: "0.0.5-1-2",
      consensusTimestamp: "1500.000000001",
      result: "SUCCESS",
      feeTinybar: "1234",
    });
  });
  it("reports expired and deleted schedules", async () => {
    expect(await scheduleStatus(mirror, "0.0.9", 3_000_000, async () => ({ expiration_time: "2000.0" }))).toEqual({ state: "expired" });
    expect(await scheduleStatus(mirror, "0.0.9", 1, async () => ({ deleted: true }))).toEqual({ state: "deleted" });
  });
});

describe("vault mode: the network enforces the approval", () => {
  const RATE = 0.05;
  const agent = Wallet.createRandom();
  const human = Wallet.createRandom();
  function setup() {
    const policy = buildPolicy("testnet", RATE, {
      router: "0.0.19264",
      swapOut: ["0.0.1183558"],
      x402FeePayers: ["0.0.7162784"],
      approvers: [human.address],
      everySwapWaits: true,
    });
    const published: DecisionReceipt[] = [];
    let status: ScheduleStatus = { state: "pending" };
    let t = 1_800_000_000_000;
    const scheduled: string[] = [];
    const deps: TickDeps = {
      network: "testnet",
      caip2: "eip155:296",
      policy,
      router: "0.0.19264",
      proposer: new ScriptedProposer([
        { action: "swap", tokenOut: "0.0.1183558", amountTinybar: usdToTinybar(0.05, RATE), rationale: "small swap" },
      ]),
      signer: agent,
      labels: ["test"],
      getPrice: async () => 0.05,
      getBalanceTinybar: async () => "0",
      priceSource: "test",
      executor: {
        plan: async (a) => ({ payloadHash: "5".repeat(64), plan: a }),
        execute: async () => {
          throw new Error("must not execute directly in vault mode");
        },
        schedule: async () => {
          scheduled.push("0.0.777");
          return { scheduleId: "0.0.777", transactionId: "0.0.1@1.1", feeTinybar: "100" };
        },
      },
      scheduleStatus: async () => status,
      publish: async (doc) => {
        published.push(doc);
        return { sequenceNumber: published.length, consensusTimestamp: `${published.length}.0` };
      },
      now: () => (t += 60_000),
    };
    return { deps, state: emptyState("testnet"), published, scheduled, setStatus: (s: ScheduleStatus) => (status = s), dir: mkdtempSync(join(tmpdir(), "amber-vault-")) };
  }
  async function warmToWait(s: ReturnType<typeof setup>) {
    for (let k = 0; k < 5; k++) await tick(s.state, s.deps);
    const wait = s.published.at(-1)!;
    expect(wait.record.decision.outcome).toBe("WAIT");
    return wait;
  }

  it("every swap WAITs, and the exact swap is scheduled before the WAIT receipt is published", async () => {
    const s = setup();
    const wait = await warmToWait(s);
    expect(s.scheduled).toEqual(["0.0.777"]);
    expect(wait.record.execution).toEqual({ scheduleId: "0.0.777" });
    expect(wait.record.intent.payloadHash).toBe("5".repeat(64));
    expect(s.state.pending[0]).toMatchObject({ scheduleId: "0.0.777" });
  });

  it("while the approver has not signed on-chain, an approval file alone executes nothing", async () => {
    const s = setup();
    const wait = await warmToWait(s);
    writeApproval(s.dir, { by: human.address, at: "x", signature: await human.signMessage(approvalMessage(wait.content_sha256)), wait: wait.content_sha256 });
    expect(await processPending(s.state, s.deps, s.dir)).toEqual([]);
    expect(s.state.pending).toHaveLength(1);
  });

  it("once the network ran the schedule, SIGNED carries the schedule, the transaction and the approval", async () => {
    const s = setup();
    const wait = await warmToWait(s);
    writeApproval(s.dir, {
      by: human.address,
      at: "x",
      signature: await human.signMessage(approvalMessage(wait.content_sha256)),
      wait: wait.content_sha256,
      scheduleSignTx: "0.0.42@2.2",
    });
    s.setStatus({ state: "executed", transactionId: "0.0.1-3-3", consensusTimestamp: "3.3", result: "SUCCESS", feeTinybar: "2000" });
    const [r] = await processPending(s.state, s.deps, s.dir);
    expect(r).toMatchObject({ outcome: "SIGNED" });
    const signed = s.published.at(-1)!;
    expect(signed.record.execution).toEqual({ scheduleId: "0.0.777", transactionId: "0.0.1-3-3", consensusTimestamp: "3.3" });
    expect(signed.record.approval).toMatchObject({ scheduleSignTx: "0.0.42@2.2", wait: wait.content_sha256 });
    expect(verifyApproval(signed.record, wait).ok).toBe(true);
    expect(signed.record.decision.reason).toMatch(/^executed by the network after the approver's ScheduleSign/);
    for (const d of s.published) expect(verifyReceipt(d).ok).toBe(true);
    expect(verifyChain(s.published).ok).toBe(true);
    expect(s.state.pending).toHaveLength(0);
    expect(s.state.spentTinybar).not.toBe("0");
  });

  it("an expired schedule is EXPIRED: the network never ran the swap", async () => {
    const s = setup();
    await warmToWait(s);
    s.setStatus({ state: "expired" });
    const [r] = await processPending(s.state, s.deps, s.dir);
    expect(r).toMatchObject({ outcome: "EXPIRED" });
    expect(r!.reason).toMatch(/never ran the swap/);
    expect(s.state.spentTinybar).toBe("100"); // the ScheduleCreate fee was still paid
  });

  it("counts the ScheduleCreate fee in the run spend as soon as the WAIT is scheduled", async () => {
    const s = setup();
    await warmToWait(s);
    expect(s.state.spentTinybar).toBe("100");
  });

  it("a schedule that ran but failed on-chain is ENGINE_ERROR and counts its fee, not the amount", async () => {
    const s = setup();
    await warmToWait(s);
    s.setStatus({ state: "executed", transactionId: "0.0.1-4-4", consensusTimestamp: "4.4", result: "CONTRACT_REVERT_EXECUTED", feeTinybar: "9" });
    const [r] = await processPending(s.state, s.deps, s.dir);
    expect(r).toMatchObject({ outcome: "ENGINE_ERROR" });
    expect(s.state.spentTinybar).toBe("109");
    expect(s.state.lastSwapAtMs).toBeNull();
  });

  it("the fees push the run toward its cap, so the policy stops new swaps before the budget is gone", async () => {
    const s = setup();
    s.deps.policy = { ...s.deps.policy, totalSpendCapTinybar: usdToTinybar(0.06, RATE) };
    // first WAIT: 0.05 USD swap fits; its schedule fee (100 tinybar) is counted
    await warmToWait(s);
    s.state.spentTinybar = (BigInt(s.state.spentTinybar) + BigInt(usdToTinybar(0.02, RATE))).toString();
    const next = await tick(s.state, s.deps);
    expect(next).toMatchObject({ outcome: "DENY", reason: expect.stringMatching(/^totalSpendCap/) });
  });
});
