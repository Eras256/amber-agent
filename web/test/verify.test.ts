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

describe("approvals", async () => {
  const { Wallet } = await import("ethers");
  const { APPROVAL_PREFIX, buildReceipt } = await import("../../agent/src/receipt/receipt.js");
  const { encode } = await import("../src/fixtures.js");
  const { approvalsByWait } = await import("../src/verify.js");
  const fx = await makeFixtures(1_796_000_000_000);
  const { entries } = assembleMessages(fx.messages);
  const report = verifyEntries(entries, fx.agentAccount);
  const approved = entries.find((e) => e.receipt?.record.approval)!;
  const wait = entries.find((e) => e.receipt?.record.decision.outcome === "WAIT")!;

  it("checks the approval signature and links it to its WAIT", () => {
    const c = report.checks.get(approved.sequence)!;
    expect(c.approval).toEqual({ verification: { ok: true, problems: [] }, waitSequence: wait.sequence });
    expect(c.ok).toBe(true);
    expect(approvalsByWait(entries).get(wait.receipt!.content_sha256)).toBe(approved.sequence);
  });

  it("leaves receipts without approval alone", () => {
    expect(report.checks.get(wait.sequence)!.approval).toBeNull();
  });

  // A two-receipt topic: a WAIT (or DENY), then an approval receipt, both signed by a fresh agent key,
  // so the hash, signature and chain pass and only the approval can be wrong.
  async function withApproval(
    change: (a: Record<string, unknown>) => void | Promise<void>,
    waitOutcome: "WAIT" | "DENY" = "WAIT",
  ) {
    const agent = Wallet.createRandom();
    const waitRecord = wait.receipt!.record;
    const signedWait = await buildReceipt(
      { ...waitRecord, decision: { ...waitRecord.decision, outcome: waitOutcome }, intent: { ...waitRecord.intent, from: agent.address } },
      agent,
    );
    const approver = Wallet.createRandom();
    const approval: Record<string, unknown> = {
      by: approver.address,
      at: "2026-12-03T00:00:00Z",
      signature: await approver.signMessage(APPROVAL_PREFIX + signedWait.content_sha256),
      wait: signedWait.content_sha256,
    };
    await change(approval);
    const base = approved.receipt!.record;
    const doc = await buildReceipt(
      { ...base, intent: { ...base.intent, from: agent.address }, prev: signedWait.content_sha256, approval: approval as never },
      agent,
    );
    const msgs = [...encode(signedWait, 1, 1_796_000_000_000), ...encode(doc, 10, 1_796_000_600_000)];
    const es = assembleMessages(msgs).entries;
    return verifyEntries(es, null).checks.get(10)!;
  }

  it("fails an approval signed by someone else", async () => {
    const c = await withApproval((a) => {
      a.by = Wallet.createRandom().address;
    });
    expect(c.approval!.verification.problems).toContain("approval was not signed by approval.by");
    expect(c.ok).toBe(false);
  });

  it("fails an approval without wait", async () => {
    const c = await withApproval((a) => {
      delete a.wait;
    });
    expect(c.approval!.verification.problems).toContain("approval.wait is missing or not a receipt hash");
  });

  it("fails a validly signed approval whose wait is not on this topic", async () => {
    const c = await withApproval(async (a) => {
      const approver = Wallet.createRandom();
      a.wait = "a".repeat(64);
      a.by = approver.address;
      a.signature = await approver.signMessage(APPROVAL_PREFIX + a.wait);
    });
    expect(c.approval!.verification.problems).toEqual(["approval.wait is not an earlier receipt on this topic"]);
    expect(c.ok).toBe(false);
  });

  it("fails an approval whose wait points at a receipt that is not a WAIT", async () => {
    const c = await withApproval(() => {}, "DENY");
    expect(c.approval!.verification.problems).toEqual(["approval.wait points at a DENY, not a WAIT"]);
  });
});
