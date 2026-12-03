// Everything the Verify button checks, in the browser, from public data only.

import {
  type DecisionReceipt,
  type Verification,
  verifyApproval,
  verifyChain,
  verifyReceipt,
} from "../../agent/src/receipt/receipt.js";
import type { Entry } from "./mirror.js";

export type LinkStatus =
  | "first" // first receipt on the topic: nothing to point at
  | "ok" // record.prev = content_sha256 of the receipt before it
  | "broken";

export type EntryCheck = {
  sequence: number;
  /** Hash, statement and signature of this receipt alone. */
  receipt: Verification;
  /** Hash-chain link to the previous receipt on the topic. */
  link: LinkStatus;
  /** null when the agent account is not configured. */
  payerIsAgent: boolean | null;
  /** Only for receipts with record.approval: its signature and the WAIT it points at. */
  approval: ApprovalCheck | null;
  ok: boolean;
};

export type ApprovalCheck = {
  verification: Verification;
  /** Sequence of the WAIT receipt that approval.wait names, when it is earlier on this topic. */
  waitSequence: number | null;
  /**
   * true on ALLOWED and SIGNED: the approval is what let the swap through, so
   * a bad approval fails the receipt. On other outcomes (a DENY that records
   * a rejected approval) the problems are the recorded reason, not a failure.
   */
  binding: boolean;
};

export type Report = {
  checks: Map<number, EntryCheck>;
  /** verifyChain over every receipt, in sequence order. */
  chain: Verification;
  /** Distinct agent.key values seen; more than one is worth a look. */
  signers: string[];
  ok: boolean;
};

/** Verifies every receipt and the chain they form. Entries must be in sequence order. */
export function verifyEntries(entries: Entry[], agentAccount: string | null): Report {
  const withReceipt = entries.filter(
    (e): e is Entry & { receipt: DecisionReceipt } => e.receipt !== null,
  );
  const receipts = withReceipt.map((e) => e.receipt);
  const chain = verifyChain(receipts);

  const checks = new Map<number, EntryCheck>();
  withReceipt.forEach((e, i) => {
    const receipt = safeVerify(e.receipt);
    const before = receipts[i - 1];
    const link: LinkStatus =
      i === 0 ? "first" : e.receipt.record.prev === before!.content_sha256 ? "ok" : "broken";
    const payerIsAgent = agentAccount === null ? null : e.payer === agentAccount;
    const approval = e.receipt.record.approval ? checkApproval(e.receipt, withReceipt.slice(0, i)) : null;
    checks.set(e.sequence, {
      sequence: e.sequence,
      receipt,
      link,
      payerIsAgent,
      approval,
      ok:
        receipt.ok &&
        link !== "broken" &&
        payerIsAgent !== false &&
        (approval === null || !approval.binding || approval.verification.ok),
    });
  });

  const signers = [...new Set(receipts.map((r) => r.agent.key.toLowerCase()))];
  const ok =
    chain.ok && signers.length <= 1 && [...checks.values()].every((c) => c.ok);
  return { checks, chain, signers, ok };
}

const NOT_CHECKED = "approver not checked";

/**
 * Finds the WAIT receipt that approval.wait names among the earlier receipts
 * on this topic, then runs verifyApproval(record, waitDoc): the hash matches,
 * it is a WAIT, `by` signed it, `by` is in that WAIT's approvers and is not
 * the agent's key.
 */
function checkApproval(doc: DecisionReceipt, earlier: (Entry & { receipt: DecisionReceipt })[]): ApprovalCheck {
  const wait = doc.record.approval?.wait;
  const target = wait ? earlier.find((x) => x.receipt.content_sha256 === wait) : undefined;
  let problems: string[];
  try {
    problems = [...verifyApproval(doc.record, target?.receipt).problems];
  } catch (err) {
    problems = [`approval could not be checked: ${(err as Error).message}`];
  }
  if (wait && !target) {
    // Say why the approver could not be checked: the WAIT is not on this topic.
    problems = problems.filter((p) => !p.startsWith(NOT_CHECKED));
    problems.push("approval.wait is not an earlier receipt on this topic");
  }
  const outcome = doc.record.decision.outcome;
  return {
    verification: { ok: problems.length === 0, problems },
    waitSequence: target?.sequence ?? null,
    binding: outcome === "ALLOWED" || outcome === "SIGNED",
  };
}

/** The WAIT a receipt follows up on: approval.wait, else purpose.ref. */
export function followedWait(doc: DecisionReceipt): string | null {
  return doc.record.approval?.wait ?? doc.record.purpose?.ref ?? null;
}

export type FollowUp = { sequence: number; outcome: string; hasApproval: boolean };

/** content_sha256 of each WAIT -> the later receipts that follow up on it, in order. */
export function followUpsByWait(entries: Entry[]): Map<string, FollowUp[]> {
  const out = new Map<string, FollowUp[]>();
  for (const e of entries) {
    if (!e.receipt) continue;
    const wait = followedWait(e.receipt);
    if (!wait) continue;
    const list = out.get(wait) ?? [];
    list.push({ sequence: e.sequence, outcome: e.receipt.record.decision.outcome, hasApproval: !!e.receipt.record.approval });
    out.set(wait, list);
  }
  return out;
}

export type WaitStatus =
  | { kind: "waiting" }
  | { kind: "executed"; approvedIn: number; executedIn: number }
  | { kind: "approved"; approvedIn: number }
  | { kind: "rejected"; sequence: number }
  | { kind: "expired"; sequence: number }
  | { kind: "other"; sequence: number; outcome: string };

/** What happened to a WAIT, from the receipts that follow up on it. */
export function waitStatus(followUps: FollowUp[] | undefined): WaitStatus {
  if (!followUps?.length) return { kind: "waiting" };
  const approved = followUps.find((f) => f.hasApproval && (f.outcome === "ALLOWED" || f.outcome === "SIGNED"));
  const executed = followUps.find((f) => f.hasApproval && f.outcome === "SIGNED");
  if (approved && executed) return { kind: "executed", approvedIn: approved.sequence, executedIn: executed.sequence };
  if (approved) return { kind: "approved", approvedIn: approved.sequence };
  const last = followUps[followUps.length - 1]!;
  if (last.outcome === "EXPIRED") return { kind: "expired", sequence: last.sequence };
  if (last.outcome === "DENY" && last.hasApproval) return { kind: "rejected", sequence: last.sequence };
  return { kind: "other", sequence: last.sequence, outcome: last.outcome };
}

function safeVerify(doc: DecisionReceipt): Verification {
  try {
    return verifyReceipt(doc);
  } catch (err) {
    return { ok: false, problems: [`receipt could not be checked: ${(err as Error).message}`] };
  }
}
