import { describe, expect, it } from "vitest";
import { verifyReceipt } from "../../agent/src/receipt/receipt.js";
import { makeFixtures } from "../src/fixtures.js";
import { assembleMessages } from "../src/mirror.js";
import { verifyEntries } from "../src/verify.js";

describe("dev fixtures", async () => {
  const fx = await makeFixtures(1_796_000_000_000);
  const { entries, incomplete } = assembleMessages(fx.messages);

  it("decode through the mirror path into every receipt, some of them chunked", () => {
    expect(incomplete).toEqual([]);
    expect(entries).toHaveLength(fx.signed.length);
    expect(entries.every((e) => e.receipt && !e.error)).toBe(true);
    expect(entries.some((e) => e.chunks > 1)).toBe(true);
  });

  it("are all valid as signed", () => {
    expect(fx.signed.every((r) => verifyReceipt(r).ok)).toBe(true);
  });

  it("fail Verify only on the receipt edited after signing", () => {
    const report = verifyEntries(entries, fx.agentAccount);
    const failing = [...report.checks.values()].filter((c) => !c.ok);
    expect(failing.map((c) => c.sequence)).toEqual([fx.tamperedSequence]);
    expect(failing[0]!.receipt.problems).toContain("content_sha256 does not match the record");
    expect(report.chain.ok).toBe(true);
    expect(report.signers).toHaveLength(1);
    expect(report.ok).toBe(false);
  });
});

describe("verifyEntries", async () => {
  const fx = await makeFixtures(1_796_000_000_000);
  const { entries } = assembleMessages(fx.messages);
  const clean = entries.filter((e) => e.sequence !== fx.tamperedSequence);

  it("flags the receipt after a deleted one as a broken link", () => {
    const report = verifyEntries(clean, fx.agentAccount);
    expect(report.chain.ok).toBe(false);
    const broken = [...report.checks.values()].filter((c) => c.link === "broken");
    expect(broken).toHaveLength(1);
  });

  it("passes when the topic is intact and untampered", async () => {
    const intact = assembleMessages(
      (await makeFixtures(1_796_000_000_000)).messages,
    ).entries.slice(0, 2);
    const report = verifyEntries(intact, fx.agentAccount);
    expect(report.ok).toBe(true);
    expect([...report.checks.values()].map((c) => c.link)).toEqual(["first", "ok"]);
  });

  it("flags a message paid by an account that is not the agent", () => {
    const report = verifyEntries(entries.slice(0, 1), "0.0.9999");
    expect(report.checks.values().next().value!.payerIsAgent).toBe(false);
    expect(report.ok).toBe(false);
  });

  it("ignores non-receipt messages for the chain", () => {
    const spam = { ...entries[0]!, sequence: 999, receipt: null, error: "message is not JSON" };
    const report = verifyEntries([...entries.slice(0, 2), spam], null);
    expect(report.checks.size).toBe(2);
    expect(report.chain.ok).toBe(true);
  });
});

describe("fixture infoPurchase", () => {
  it("uses the agent's shape: decision, reason, costTinybar, source", async () => {
    const fx = await makeFixtures(1_796_000_000_000);
    const purchases = fx.signed.map((r) => r.record.decision.infoPurchase).filter(Boolean);
    expect(purchases.length).toBeGreaterThan(0);
    for (const p of purchases) {
      expect(Object.keys(p!).sort()).toEqual(["costTinybar", "decision", "reason", "source"]);
      expect(["buy", "skip"]).toContain(p!.decision);
    }
  });
});
