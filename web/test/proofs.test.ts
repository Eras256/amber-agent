import { describe, expect, it } from "vitest";
import { FIXED_PROOFS, mirrorTxId, modelSwapProofs, runProof } from "../src/proofs.js";
import type { Entry } from "../src/mirror.js";

describe("mirrorTxId", () => {
  it("turns a transaction id into the mirror node path form", () => {
    expect(mirrorTxId("0.0.11718367@1796538934.599520978")).toBe("0.0.11718367-1796538934-599520978");
  });
});

describe("fixed proofs", () => {
  const topic = FIXED_PROOFS.find((p) => p.mirror.endsWith("/topics/0.0.11718389"))!;
  it("confirms a topic with no admin key and the agent's submit key", () => {
    expect(topic.check({ admin_key: null, submit_key: { key: "035782e498417031f345" } })).toBeTruthy();
  });
  it("rejects a topic that has an admin key", () => {
    expect(topic.check({ admin_key: { key: "aa" }, submit_key: { key: "035782e4" } })).toBeNull();
  });
  it("needs SUCCESS on a transaction proof", () => {
    const swap = FIXED_PROOFS.find((p) => p.receipts?.includes(17))!;
    expect(swap.check({ transactions: [{ name: "CONTRACTCALL", result: "SUCCESS" }] })).toBe("CONTRACTCALL, SUCCESS");
    expect(swap.check({ transactions: [{ name: "CONTRACTCALL", result: "CONTRACT_REVERT_EXECUTED" }] })).toBeNull();
  });
  it("checks the x402 payment went to the seller", () => {
    const pay = FIXED_PROOFS.find((p) => p.receipts?.includes(37))!;
    const ok = { transactions: [{ name: "CRYPTOTRANSFER", result: "SUCCESS", transfers: [{ account: "0.0.11716440", amount: 1000000 }] }] };
    expect(pay.check(ok)).toBeTruthy();
    expect(pay.check({ transactions: [{ name: "CRYPTOTRANSFER", result: "SUCCESS", transfers: [] }] })).toBeNull();
  });
  it("returns null when the fetch fails", async () => {
    const failing = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await runProof(FIXED_PROOFS[0]!, failing)).toBeNull();
  });
});

describe("modelSwapProofs", () => {
  const entry = (sequence: number, outcome: string, labels: string[], tx?: string): Entry =>
    ({
      sequence,
      receipt: { record: { labels, decision: { outcome }, execution: tx ? { transactionId: tx } : undefined } },
    }) as unknown as Entry;

  it("builds one proof per executed model swap, linked to its ALLOWED and SIGNED receipts", () => {
    const proofs = modelSwapProofs(
      [
        entry(17, "ALLOWED", ["scripted"]),
        entry(19, "SIGNED", ["scripted"], "0.0.1@1.1"),
        entry(56, "ALLOWED", ["model:claude-opus-5-5"]),
        entry(59, "SIGNED", ["model:claude-opus-5-5"], "0.0.11718367@1796538934.599520978"),
      ],
      "testnet",
    );
    expect(proofs).toHaveLength(1);
    expect(proofs[0]!.receipts).toEqual([56, 59]);
    expect(proofs[0]!.mirror).toBe("https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796538934-599520978");
  });
});

describe("modelSwapProofs in vault mode", () => {
  const entry = (sequence: number, outcome: string, execution?: Record<string, string>): Entry =>
    ({ sequence, receipt: { record: { labels: ["model:claude-opus-5-5"], decision: { outcome }, execution } } }) as unknown as Entry;
  it("links a scheduled execution to its WAIT and asks the mirror node for the scheduled transaction", () => {
    const proofs = modelSwapProofs(
      [
        entry(74, "ALLOWED"),
        entry(122, "WAIT", { scheduleId: "0.0.11759639" }),
        entry(125, "SIGNED", { scheduleId: "0.0.11759639", transactionId: "0.0.11718367-1796547076-838977415", consensusTimestamp: "1796547236.027072105" }),
      ],
      "testnet",
    );
    expect(proofs).toHaveLength(1);
    expect(proofs[0]!.receipts).toEqual([122, 125]);
    expect(proofs[0]!.mirror).toBe("https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796547076-838977415?scheduled=true");
    expect(proofs[0]!.check({ transactions: [{ name: "CONTRACTCALL", result: "SUCCESS", scheduled: true }] })).toBeTruthy();
    expect(proofs[0]!.check({ transactions: [{ name: "SCHEDULECREATE", result: "SUCCESS" }] })).toBeNull();
  });
});
