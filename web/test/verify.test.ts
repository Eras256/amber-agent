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
  it("uses the agent's shape, including x402 paid and refused purchases", async () => {
    const fx = await makeFixtures(1_796_000_000_000);
    const purchases = fx.signed.map((r) => r.record.decision.infoPurchase).filter(Boolean) as Record<string, unknown>[];
    const allowed = ["costTinybar", "decision", "failed", "payTo", "reason", "refused", "settlementTx", "source"];
    for (const p of purchases) {
      for (const k of ["costTinybar", "decision", "reason", "source"]) expect(p).toHaveProperty(k);
      for (const k of Object.keys(p)) expect(allowed).toContain(k);
      expect(["buy", "skip"]).toContain(p.decision);
      if (p.refused || p.failed) expect(p.costTinybar).toBe("0");
    }
    const paid = purchases.find((p) => p.settlementTx);
    expect(paid).toMatchObject({ costTinybar: "1000000", payTo: "0.0.11716440", settlementTx: "0.0.7162784@1796335325.702064488" });
    expect(purchases.find((p) => p.refused)).toMatchObject({ costTinybar: "0", payTo: "0.0.11716440" });
  });
});

describe("approvals", async () => {
  const { Wallet } = await import("ethers");
  const { APPROVAL_PREFIX, buildReceipt } = await import("../../agent/src/receipt/receipt.js");
  const { encode } = await import("../src/fixtures.js");
  const { followUpsByWait, waitStatus } = await import("../src/verify.js");
  const fx = await makeFixtures(1_796_000_000_000);
  const { entries } = assembleMessages(fx.messages);
  const report = verifyEntries(entries, fx.agentAccount);
  const outcome = (e: (typeof entries)[number]) => e.receipt!.record.decision.outcome;
  const waits = entries.filter((e) => outcome(e) === "WAIT");
  const allowed = entries.find((e) => e.receipt!.record.approval && outcome(e) === "ALLOWED")!;
  const executed = entries.find((e) => e.receipt!.record.approval && outcome(e) === "SIGNED")!;
  const rejected = entries.find((e) => e.receipt!.record.approval && outcome(e) === "DENY")!;
  const expired = entries.find((e) => outcome(e) === "EXPIRED")!;

  it("passes the approval on the ALLOWED and the SIGNED that follow a WAIT", () => {
    for (const e of [allowed, executed]) {
      const c = report.checks.get(e.sequence)!;
      expect(c.approval).toEqual({ verification: { ok: true, problems: [] }, waitSequence: waits[0]!.sequence, binding: true });
      expect(c.ok).toBe(true);
    }
  });

  it("records a rejected approval on a DENY without failing the receipt", () => {
    const c = report.checks.get(rejected.sequence)!;
    expect(c.approval!.binding).toBe(false);
    expect(c.approval!.verification.problems).toContain("approval.by is not in the WAIT receipt's approvers");
    expect(c.ok).toBe(true);
  });

  it("tells what happened to each WAIT", () => {
    const f = followUpsByWait(entries);
    const [w1, w2, w3] = waits.map((w) => waitStatus(f.get(w.receipt!.content_sha256)));
    expect(w1).toEqual({ kind: "executed", approvedIn: allowed.sequence, executedIn: executed.sequence });
    expect(w2).toEqual({ kind: "rejected", sequence: rejected.sequence });
    expect(w3).toEqual({ kind: "expired", sequence: expired.sequence });
    expect(waitStatus(undefined)).toEqual({ kind: "waiting" });
  });

  it("leaves receipts without approval alone", () => {
    expect(report.checks.get(waits[0]!.sequence)!.approval).toBeNull();
    expect(report.checks.get(expired.sequence)!.approval).toBeNull();
  });

  // A two-receipt topic signed by a fresh agent key: a WAIT (or another outcome) and a
  // follow-up carrying an approval. Hash, signature and chain pass, so only the approval
  // can be wrong.
  async function topic(opts: {
    waitOutcome?: "WAIT" | "DENY";
    approvers?: "approver" | "none";
    signer?: "approver" | "stranger" | "agent";
    followOutcome?: "SIGNED" | "DENY";
    change?: (a: Record<string, unknown>) => Promise<void> | void;
  }) {
    const agent = Wallet.createRandom();
    const approver = Wallet.createRandom();
    const base = waits[0]!.receipt!.record;
    const { approvers: _drop, ...decision } = base.decision;
    const waitDoc = await buildReceipt(
      {
        ...base,
        decision: {
          ...decision,
          outcome: opts.waitOutcome ?? "WAIT",
          ...(opts.approvers === "none" ? {} : { approvers: [approver.address.toLowerCase()] }),
        },
        intent: { ...base.intent, from: agent.address },
      },
      agent,
    );
    const who = { approver, stranger: Wallet.createRandom(), agent }[opts.signer ?? "approver"];
    const approval: Record<string, unknown> = {
      by: who.address.toLowerCase(),
      at: "2026-12-03T00:00:00Z",
      signature: await who.signMessage(APPROVAL_PREFIX + waitDoc.content_sha256),
      wait: waitDoc.content_sha256,
    };
    await opts.change?.(approval);
    const follow = executed.receipt!.record;
    const doc = await buildReceipt(
      {
        ...follow,
        decision: { ...follow.decision, outcome: opts.followOutcome ?? "SIGNED" },
        intent: { ...follow.intent, from: agent.address },
        prev: waitDoc.content_sha256,
        approval: approval as never,
      },
      agent,
    );
    const msgs = [...encode(waitDoc, 1, 1_796_000_000_000), ...encode(doc, 10, 1_796_000_600_000)];
    return verifyEntries(assembleMessages(msgs).entries, null).checks.get(10)!;
  }

  it("passes an approval by a listed approver", async () => {
    const c = await topic({});
    expect(c.approval!.verification).toEqual({ ok: true, problems: [] });
    expect(c.ok).toBe(true);
  });

  it("fails an approval whose signature is not by approval.by", async () => {
    const c = await topic({ change: (a) => void (a.by = Wallet.createRandom().address.toLowerCase()) });
    expect(c.approval!.verification.problems).toContain("approval was not signed by approval.by");
    expect(c.ok).toBe(false);
  });

  it("fails an approval by a key that is not on the WAIT's approver list", async () => {
    const c = await topic({ signer: "stranger" });
    expect(c.approval!.verification.problems).toContain("approval.by is not in the WAIT receipt's approvers");
    expect(c.ok).toBe(false);
  });

  it("fails the agent approving its own WAIT", async () => {
    const c = await topic({ signer: "agent" });
    expect(c.approval!.verification.problems).toContain("the agent cannot approve its own WAIT");
    expect(c.ok).toBe(false);
  });

  it("fails an approval of a WAIT with no approver list", async () => {
    const c = await topic({ approvers: "none" });
    expect(c.approval!.verification.problems).toContain("WAIT has no approver list");
    expect(c.ok).toBe(false);
  });

  it("fails an approval missing wait", async () => {
    const c = await topic({ change: (a) => void delete a.wait });
    expect(c.approval!.verification.problems).toContain("approval.wait is missing or not a receipt hash");
    expect(c.ok).toBe(false);
  });

  it("fails a validly signed approval whose wait is not on this topic", async () => {
    const c = await topic({
      change: async (a) => {
        const someone = Wallet.createRandom();
        a.wait = "a".repeat(64);
        a.by = someone.address.toLowerCase();
        a.signature = await someone.signMessage(APPROVAL_PREFIX + a.wait);
      },
    });
    expect(c.approval!.verification.problems).toEqual(["approval.wait is not an earlier receipt on this topic"]);
    expect(c.ok).toBe(false);
  });

  it("fails an approval whose wait points at a receipt that is not a WAIT", async () => {
    const c = await topic({ waitOutcome: "DENY" });
    expect(c.approval!.verification.problems).toContain("approval points to a receipt that is not a WAIT");
    expect(c.ok).toBe(false);
  });

  it("does not fail a DENY that records the same rejected approval", async () => {
    const c = await topic({ signer: "stranger", followOutcome: "DENY" });
    expect(c.approval!.binding).toBe(false);
    expect(c.approval!.verification.ok).toBe(false);
    expect(c.ok).toBe(true);
  });
});

describe("WAIT follow-ups: the first one wins", async () => {
  const { conflictingFollowUps, resolveWait } = await import("../src/verify.js");
  const f = (sequence: number, outcome: string, hasApproval = false) => ({ sequence, outcome, hasApproval });

  it("settles on ALLOWED + its SIGNED and flags a later EXPIRED (live topic #27/#29/#32/#35)", () => {
    expect(resolveWait([f(35, "EXPIRED"), f(29, "ALLOWED", true), f(32, "SIGNED", true)])).toEqual({
      status: { kind: "executed", approvedIn: 29, executedIn: 32 },
      settledBy: [29, 32],
      conflicting: [35],
    });
  });

  it("an EXPIRED first means a later approval conflicts", () => {
    const r = resolveWait([f(5, "EXPIRED"), f(7, "ALLOWED", true), f(9, "SIGNED", true)]);
    expect(r.status).toEqual({ kind: "expired", sequence: 5 });
    expect(r.conflicting).toEqual([7, 9]);
  });

  it("keeps a failed execution in the settlement", () => {
    const r = resolveWait([f(3, "ALLOWED", true), f(4, "ENGINE_ERROR", true)]);
    expect(r).toEqual({ status: { kind: "approved", approvedIn: 3 }, settledBy: [3, 4], conflicting: [] });
  });

  it("a rejected approval settles the WAIT; nothing pending means waiting", () => {
    expect(resolveWait([f(8, "DENY", true)]).status).toEqual({ kind: "rejected", sequence: 8 });
    expect(resolveWait([])).toEqual({ status: { kind: "waiting" }, settledBy: [], conflicting: [] });
  });

  it("finds the conflicting fixture receipt, which still passes Verify", async () => {
    const fx = await makeFixtures(1_796_000_000_000);
    const { entries } = assembleMessages(fx.messages);
    const conflicts = conflictingFollowUps(entries);
    const last = entries[entries.length - 1]!;
    const firstWait = entries.find((e) => e.receipt!.record.decision.outcome === "WAIT")!;
    expect([...conflicts.keys()]).toEqual([last.sequence]);
    expect(conflicts.get(last.sequence)!.waitSequence).toBe(firstWait.sequence);
    expect(conflicts.get(last.sequence)!.resolution.status.kind).toBe("executed");
    expect(verifyEntries(entries, fx.agentAccount).checks.get(last.sequence)!.ok).toBe(true);
  });
});

describe("team notes", async () => {
  const { KNOWN_CAUSES } = await import("../src/annotations.js");
  it("are keyed by receipt hash", () => {
    for (const k of Object.keys(KNOWN_CAUSES)) expect(k).toMatch(/^[0-9a-f]{64}$/);
  });
});
