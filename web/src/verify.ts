// Everything the Verify button checks, in the browser, from public data only.

import {
  type DecisionReceipt,
  type Verification,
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
  ok: boolean;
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
    checks.set(e.sequence, {
      sequence: e.sequence,
      receipt,
      link,
      payerIsAgent,
      ok: receipt.ok && link !== "broken" && payerIsAgent !== false,
    });
  });

  const signers = [...new Set(receipts.map((r) => r.agent.key.toLowerCase()))];
  const ok =
    chain.ok && signers.length <= 1 && [...checks.values()].every((c) => c.ok);
  return { checks, chain, signers, ok };
}

function safeVerify(doc: DecisionReceipt): Verification {
  try {
    return verifyReceipt(doc);
  } catch (err) {
    return { ok: false, problems: [`receipt could not be checked: ${(err as Error).message}`] };
  }
}
