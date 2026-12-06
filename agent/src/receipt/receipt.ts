// Browser-safe on purpose: the public decisions page imports this module to
// verify receipts in the browser, so no node:* imports here.
import { sha256, toUtf8Bytes, verifyMessage } from "ethers";
import { canonical } from "./canonical.js";

/**
 * Amber decision receipt.
 *
 * The document shape is adapted from decision-receipt-v1, an open Apache-2.0
 * spec the team also maintains in another project (Nirium):
 * github.com/nirium-protocol/nirium-solana, docs/decision-receipt-v1.md.
 * No code was reused. Amber extends the shape with: decision.policyHash, decision.forecast, decision.proposal,
 * decision.infoPurchase, decision.dataChangedDecision, record.prev (hash chain) and record.approval.
 * Extensions live inside `record`, so they are covered by the hash.
 */
export const RECEIPT_VERSION = "amber-decision-v1";
export const STATEMENT_PREFIX = "amber-audit-v1:";
export const SIGNATURE_ALG = "eip191-secp256k1";

export type Outcome =
  | "ALLOWED"
  | "SIGNED"
  | "WAIT"
  | "DENY"
  | "EXPIRED"
  | "MALFORMED"
  | "ENGINE_ERROR"
  | "HOLD";

/**
 * HOLD is an Amber extension: the model proposed no action, so there was
 * nothing to sign. It is kept apart from DENY so the log shows the
 * difference between "the policy stopped it" and "the agent chose to wait".
 */
export const OUTCOMES: readonly Outcome[] = [
  "ALLOWED",
  "SIGNED",
  "WAIT",
  "DENY",
  "EXPIRED",
  "MALFORMED",
  "ENGINE_ERROR",
  "HOLD",
];

/** What the policy decoded from the transaction it was asked about. */
export type Intent = {
  amount: string; // atomic units, decimal string
  asset: string;
  contextHash: string;
  decimals: number;
  from: string; // EVM address of the signer
  method: string;
  network: string; // CAIP-2, e.g. eip155:296
  nonce: string;
  payloadHash: string;
  resource: string;
  to: string;
};

export type DecisionRecord = {
  decision: {
    outcome: Outcome;
    policyVersion?: string;
    reason?: string;
    policyHash?: string;
    forecast?: Record<string, unknown>;
    proposal?: Record<string, unknown>;
    infoPurchase?: Record<string, unknown>;
    /**
     * When the model decided the purchase: did the paid data change the
     * proposal (action or amount)? null when no data was used or call 2 failed.
     */
    dataChangedDecision?: boolean | null;
    /** On WAIT receipts: lowercase EVM addresses allowed to approve it (from the policy). */
    approvers?: string[];
  };
  intent: Intent;
  labels?: string[];
  purpose?: { note?: string; ref?: string };
  /** content_sha256 of the previous receipt in this agent's chain. */
  prev?: string;
  /**
   * Present only on the receipt that follows an approved WAIT.
   * by = approver EVM address; wait = content_sha256 of the WAIT receipt;
   * signature = EIP-191 by `by` over APPROVAL_PREFIX + wait. scheduleSignTx is
   * set when the approval was given on-chain with ScheduleSign.
   */
  approval?: { by: string; at: string; signature: string; wait?: string; scheduleSignTx?: string };
  /**
   * WAIT: { scheduleId } when a Hedera schedule holds the exact transaction.
   * SIGNED: { transactionId } of the transaction that followed; both when a
   * scheduled transaction executed after approval.
   */
  execution?: { transactionId?: string; scheduleId?: string; consensusTimestamp?: string };
};

export const APPROVAL_PREFIX = "amber-approve-v1:";

/**
 * Checks record.approval against the WAIT receipt that approval.wait points
 * to: `by` signed it, `by` is in that WAIT's signed decision.approvers list,
 * and `by` is not the agent's own key. Without waitDoc, or with a WAIT that
 * has no approver list (receipts written before this check existed), the
 * result is NOT ok, so a page can never show an unchecked approval as valid.
 */
export function verifyApproval(record: DecisionRecord, waitDoc?: DecisionReceipt): Verification {
  const a = record.approval;
  if (!a) return { ok: true, problems: [] };
  const problems: string[] = [];
  if (!a.wait || !/^[0-9a-f]{64}$/.test(a.wait)) {
    problems.push("approval.wait is missing or not a receipt hash");
    return { ok: false, problems };
  }
  try {
    const signer = verifyMessage(APPROVAL_PREFIX + a.wait, a.signature);
    if (signer.toLowerCase() !== a.by.toLowerCase()) problems.push("approval was not signed by approval.by");
  } catch {
    problems.push("approval signature cannot be parsed");
  }
  if (!waitDoc) {
    // Never green by accident: without the WAIT receipt nobody checked WHO approved.
    problems.push("approver not checked: pass the WAIT receipt that approval.wait points to");
    return { ok: false, problems };
  }
  const by = a.by.toLowerCase();
  if (waitDoc.content_sha256 !== a.wait) problems.push("approval.wait does not match the WAIT receipt");
  if (waitDoc.record.decision.outcome !== "WAIT") problems.push("approval points to a receipt that is not a WAIT");
  const approvers = (waitDoc.record.decision.approvers ?? []).map((x) => x.toLowerCase());
  if (approvers.length === 0) problems.push("WAIT has no approver list");
  else if (!approvers.includes(by)) problems.push("approval.by is not in the WAIT receipt's approvers");
  if (by === waitDoc.agent.key.toLowerCase()) problems.push("the agent cannot approve its own WAIT");
  return { ok: problems.length === 0, problems };
}

export type DecisionReceipt = {
  version: typeof RECEIPT_VERSION;
  content_sha256: string;
  record: DecisionRecord;
  agent: { alg: typeof SIGNATURE_ALG; key: string; signature: string; statement: string };
  network: string;
};

export type MessageSigner = {
  address: string;
  signMessage(message: string): Promise<string>;
};

export function sha256Hex(text: string): string {
  return sha256(toUtf8Bytes(text)).slice(2); // ethers returns 0x-prefixed hex
}

export function contentHash(record: DecisionRecord): string {
  return sha256Hex(canonical(record));
}

/** sha256 of the canonical policy config, so a receipt proves which limits were active. */
export function policyHash(policyConfig: unknown): string {
  return sha256Hex(canonical(policyConfig));
}

export async function buildReceipt(
  record: DecisionRecord,
  signer: MessageSigner,
): Promise<DecisionReceipt> {
  if (!OUTCOMES.includes(record.decision.outcome)) {
    throw new Error(`unknown outcome: ${record.decision.outcome}`);
  }
  if (record.intent.from.toLowerCase() !== signer.address.toLowerCase()) {
    throw new Error("the signer must be the payer: intent.from does not match the signer address");
  }
  const content_sha256 = contentHash(record);
  const statement = STATEMENT_PREFIX + content_sha256;
  const signature = await signer.signMessage(statement);
  return {
    version: RECEIPT_VERSION,
    content_sha256,
    record,
    agent: { alg: SIGNATURE_ALG, key: signer.address, signature, statement },
    network: record.intent.network,
  };
}

export type Verification = { ok: boolean; problems: string[] };

/** Checks everything a third party can check from the document alone. */
export function verifyReceipt(doc: DecisionReceipt): Verification {
  const problems: string[] = [];
  if (doc.version !== RECEIPT_VERSION) problems.push(`unexpected version ${doc.version}`);
  if (!/^eip155:\d+$/.test(doc.network)) problems.push(`network is not eip155:* (${doc.network})`);
  if (doc.record.intent.network !== doc.network) problems.push("record.intent.network != network");
  if (!OUTCOMES.includes(doc.record.decision.outcome)) problems.push("unknown outcome");

  const expected = contentHash(doc.record);
  if (doc.content_sha256 !== expected) problems.push("content_sha256 does not match the record");
  if (doc.agent.statement !== STATEMENT_PREFIX + doc.content_sha256) {
    problems.push("statement does not match content_sha256");
  }
  if (doc.agent.alg !== SIGNATURE_ALG) problems.push(`unexpected alg ${doc.agent.alg}`);

  let recovered = "";
  try {
    recovered = verifyMessage(doc.agent.statement, doc.agent.signature);
  } catch {
    problems.push("signature cannot be parsed");
  }
  if (recovered && recovered.toLowerCase() !== doc.agent.key.toLowerCase()) {
    problems.push("signature was not made by agent.key");
  }
  if (doc.agent.key.toLowerCase() !== doc.record.intent.from.toLowerCase()) {
    problems.push("agent.key != record.intent.from");
  }
  return { ok: problems.length === 0, problems };
}

/** Checks that each receipt points at the one before it (detects edits, deletions, insertions). */
export function verifyChain(docs: DecisionReceipt[]): Verification {
  const problems: string[] = [];
  docs.forEach((doc, i) => {
    if (i === 0) return;
    const before = docs[i - 1]!;
    if (doc.record.prev !== before.content_sha256) {
      problems.push(`receipt ${i} does not point at receipt ${i - 1}`);
    }
  });
  return { ok: problems.length === 0, problems };
}
