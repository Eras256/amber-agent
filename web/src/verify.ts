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
      ok: receipt.ok && link !== "broken" && payerIsAgent !== false && (approval?.verification.ok ?? true),
    });
  });

  const signers = [...new Set(receipts.map((r) => r.agent.key.toLowerCase()))];
  const ok =
    chain.ok && signers.length <= 1 && [...checks.values()].every((c) => c.ok);
  return { checks, chain, signers, ok };
}

/** verifyApproval, plus: approval.wait must be a WAIT receipt earlier on this topic. */
function checkApproval(doc: DecisionReceipt, earlier: (Entry & { receipt: DecisionReceipt })[]): ApprovalCheck {
  let verification: Verification;
  try {
    verification = verifyApproval(doc.record);
  } catch (err) {
    verification = { ok: false, problems: [`approval could not be checked: ${(err as Error).message}`] };
  }
  const wait = doc.record.approval?.wait;
  const target = wait ? earlier.find((x) => x.receipt.content_sha256 === wait) : undefined;
  const problems = [...verification.problems];
  if (wait && verification.ok) {
    if (!target) problems.push("approval.wait is not an earlier receipt on this topic");
    else if (target.receipt.record.decision.outcome !== "WAIT") {
      problems.push(`approval.wait points at a ${target.receipt.record.decision.outcome}, not a WAIT`);
    }
  }
  return { verification: { ok: problems.length === 0, problems }, waitSequence: target?.sequence ?? null };
}

/** content_sha256 of each WAIT -> sequence of the first later receipt that approves it. */
export function approvalsByWait(entries: Entry[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) {
    const wait = e.receipt?.record.approval?.wait;
    if (wait && !out.has(wait)) out.set(wait, e.sequence);
  }
  return out;
}

function safeVerify(doc: DecisionReceipt): Verification {
  try {
    return verifyReceipt(doc);
  } catch (err) {
    return { ok: false, problems: [`receipt could not be checked: ${(err as Error).message}`] };
  }
}
