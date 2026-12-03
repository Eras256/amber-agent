import { Wallet } from "ethers";
import { describe, expect, it } from "vitest";
import {
  APPROVAL_PREFIX,
  buildReceipt,
  type DecisionRecord,
  policyHash,
  sha256Hex,
  verifyApproval,
  verifyChain,
  verifyReceipt,
} from "../src/receipt/receipt.js";

const wallet = Wallet.createRandom();

describe("verifyApproval", () => {
  it("accepts an approval signed by its approver for that WAIT, and rejects the rest", async () => {
    const approver = Wallet.createRandom();
    const wait = "a".repeat(64);
    const base = {
      decision: { outcome: "ALLOWED" as const },
      intent: {
        amount: "1", asset: "HBAR", contextHash: "c".repeat(64), decimals: 8, from: wallet.address,
        method: "swapExactETHForTokens", network: "eip155:296", nonce: "1", payloadHash: "p".repeat(64),
        resource: "0.0.1183558", to: "0.0.19264",
      },
    };
    const signature = await approver.signMessage(APPROVAL_PREFIX + wait);
    const ok = { ...base, approval: { by: approver.address, at: "2026-12-03T00:00:00Z", signature, wait } };
    expect(verifyApproval(ok)).toEqual({ ok: true, problems: [] });
    expect(verifyApproval({ ...ok, approval: { ...ok.approval, by: wallet.address } }).problems).toContain(
      "approval was not signed by approval.by",
    );
    expect(verifyApproval({ ...ok, approval: { ...ok.approval, wait: "b".repeat(64) } }).ok).toBe(false);
    expect(verifyApproval(base)).toEqual({ ok: true, problems: [] });
    const { wait: _drop, ...noWait } = ok.approval;
    expect(verifyApproval({ ...base, approval: noWait }).problems).toEqual(["approval.wait is missing or not a receipt hash"]);
  });
});

function record(over: Partial<DecisionRecord["decision"]> = {}, prev?: string): DecisionRecord {
  return {
    decision: { outcome: "DENY", policyVersion: "rules-v1+ext.1", reason: "to not in allowlist", ...over },
    intent: {
      amount: "100000000",
      asset: "HBAR",
      contextHash: "c".repeat(64),
      decimals: 8,
      from: wallet.address,
      method: "swapExactETHForTokens",
      network: "eip155:296",
      nonce: "1",
      payloadHash: "p".repeat(64),
      resource: "0.0.19264",
      to: "0.0.19264",
    },
    labels: ["test"],
    ...(prev ? { prev } : {}),
  };
}

describe("sha256Hex", () => {
  it("matches the standard test vector (FIPS 180-2, 'abc')", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("decision receipts", () => {
  it("builds a receipt that verifies", async () => {
    const doc = await buildReceipt(record(), wallet);
    expect(doc.version).toBe("amber-decision-v1");
    expect(doc.agent.statement).toBe(`amber-audit-v1:${doc.content_sha256}`);
    expect(verifyReceipt(doc)).toEqual({ ok: true, problems: [] });
  });

  it("detects an edited record", async () => {
    const doc = await buildReceipt(record(), wallet);
    doc.record.decision.outcome = "ALLOWED";
    const v = verifyReceipt(doc);
    expect(v.ok).toBe(false);
    expect(v.problems).toContain("content_sha256 does not match the record");
  });

  it("detects a signature from another key", async () => {
    const doc = await buildReceipt(record(), wallet);
    doc.agent.signature = await Wallet.createRandom().signMessage(doc.agent.statement);
    expect(verifyReceipt(doc).problems).toContain("signature was not made by agent.key");
  });

  it("refuses to sign when the signer is not the payer", async () => {
    await expect(buildReceipt(record(), Wallet.createRandom())).rejects.toThrow(/must be the payer/);
  });

  it("chains receipts and detects a missing link", async () => {
    const a = await buildReceipt(record(), wallet);
    const b = await buildReceipt(record({ outcome: "WAIT" }, a.content_sha256), wallet);
    const c = await buildReceipt(record({ outcome: "ALLOWED" }, b.content_sha256), wallet);
    expect(verifyChain([a, b, c]).ok).toBe(true);
    expect(verifyChain([a, c]).problems).toEqual(["receipt 1 does not point at receipt 0"]);
  });

  it("policyHash ignores key order but changes with any limit", () => {
    const h1 = policyHash({ maxAmount: "25", approvalAbove: "10" });
    expect(policyHash({ approvalAbove: "10", maxAmount: "25" })).toBe(h1);
    expect(policyHash({ approvalAbove: "11", maxAmount: "25" })).not.toBe(h1);
  });
});
