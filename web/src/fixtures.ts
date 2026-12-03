// Dev-only demo data, used while the agent's HCS topic does not exist yet.
// Receipts are signed in memory with a throwaway Wallet.createRandom() key
// that is never stored or printed, then encoded exactly like mirror node
// rows (base64, chunked above 1024 bytes) so the real decode path runs.
// One receipt is edited after signing, to show what Verify does with a
// tampered record.

import { Wallet } from "ethers";
import {
  APPROVAL_PREFIX,
  buildReceipt,
  type DecisionReceipt,
  type DecisionRecord,
  policyHash,
} from "../../agent/src/receipt/receipt.js";
import { bytesToBase64, type MirrorMessage } from "./mirror.js";

export const FIXTURE_TOPIC_ID = "0.0.1001";
export const FIXTURE_AGENT_ACCOUNT = "0.0.5005";
/** Index (0-based) of the receipt that is edited after signing: a HOLD rewritten as ALLOWED. */
export const FIXTURE_TAMPERED_INDEX = 2;

const CHUNK_BYTES = 1024;
const POLICY = { maxAmountHbar: "500", approvalAboveHbar: "200", allowlist: ["0.0.19264"] };

type Step = {
  decision: DecisionRecord["decision"];
  amountHbar: number;
  /** WAIT: the policy's approver list is written into the signed receipt. */
  approvers?: true;
  /** Follow-up to the WAIT at this step index (purpose.ref, like the agent). */
  followUp?: number;
  /** Carries an approval of that WAIT, signed by the listed approver or by a stranger. */
  approval?: "approver" | "stranger";
  execution?: boolean;
  labels?: string[];
};

const swap = (amountHbar: number, rationale: string) => ({
  action: "swap",
  sell: "HBAR",
  buy: "USDC",
  amountHbar: String(amountHbar),
  rationale,
});

// The order follows the agent: a WAIT, then its follow-ups (ALLOWED and
// SIGNED with the approval, DENY for a rejected approval, EXPIRED).
const STEPS: Step[] = [
  {
    decision: {
      outcome: "DENY",
      reason: "amount 750 HBAR is above the per-trade cap of 500 HBAR",
      proposal: swap(750, "trend up, volatility low"),
    },
    amountHbar: 750,
  },
  {
    decision: {
      outcome: "WAIT",
      reason: "approvalAbove: amount 300 HBAR is above 200 HBAR: needs human approval",
      proposal: swap(300, "take profit after +4% move"),
    },
    amountHbar: 300,
    approvers: true,
  },
  {
    decision: {
      outcome: "HOLD",
      reason: "model proposed hold: forecast confidence below 0.55",
      proposal: { action: "hold", rationale: "mixed signals" },
      infoPurchase: {
        decision: "skip",
        reason: "more data would not change a hold",
        costTinybar: "0",
        source: "market-data feed",
      },
    },
    amountHbar: 0,
  },
  {
    decision: { outcome: "ALLOWED", reason: "swap: swap within all limits", proposal: swap(300, "take profit after +4% move") },
    amountHbar: 300,
    followUp: 1,
    approval: "approver",
  },
  {
    decision: { outcome: "SIGNED", reason: "executed: SUCCESS", proposal: swap(300, "take profit after +4% move") },
    amountHbar: 300,
    followUp: 1,
    approval: "approver",
    execution: true,
  },
  {
    decision: {
      outcome: "SIGNED",
      reason: "within limits: 120 HBAR ≤ 200 HBAR, recipient on allowlist",
      proposal: swap(120, "trend up, volatility low"),
      // A paid x402 purchase, with the real testnet settlement from the agent's first purchase.
      infoPurchase: {
        decision: "buy",
        reason: "forecast inputs older than 1h; fresh candles needed before a swap",
        costTinybar: "1000000",
        source: "x402 market-data seller",
        payTo: "0.0.11716440",
        settlementTx: "0.0.7162784@1796335325.702064488",
      },
    },
    amountHbar: 120,
    execution: true,
    labels: ["scripted"],
  },
  {
    decision: {
      outcome: "MALFORMED",
      reason: "model output did not match the proposal schema: amountHbar is missing",
      proposal: { action: "swap", sell: "HBAR", buy: "USDC", rationale: "trend up" },
    },
    amountHbar: 0,
    labels: ["scripted"],
  },
  {
    decision: {
      outcome: "ENGINE_ERROR",
      reason: "price feed did not answer within 10 s; no proposal was requested",
    },
    amountHbar: 0,
  },
  {
    decision: {
      outcome: "WAIT",
      reason: "approvalAbove: amount 260 HBAR is above 200 HBAR: needs human approval",
      proposal: swap(260, "breakout above the 24h high"),
      // A refused x402 purchase: the seller asked more than the per-call cap, so nothing was paid.
      infoPurchase: {
        decision: "buy",
        reason: "ambiguous signal: more data could change the decision",
        costTinybar: "0",
        source: "x402 market-data seller",
        payTo: "0.0.11716440",
        refused: "x402PerCall: price 2.5 HBAR is above the per-call cap of 0.5 HBAR",
      },
    },
    amountHbar: 260,
    approvers: true,
  },
  {
    decision: {
      outcome: "DENY",
      reason:
        "approval rejected: approval.by is not in the WAIT receipt's approvers; " +
        "approval.by is not in the current policy's approvers",
      proposal: swap(260, "breakout above the 24h high"),
    },
    amountHbar: 260,
    followUp: 8,
    approval: "stranger",
  },
  {
    decision: {
      outcome: "WAIT",
      reason: "approvalAbove: amount 240 HBAR is above 200 HBAR: needs human approval",
      proposal: swap(240, "trend up, volatility low"),
    },
    amountHbar: 240,
    approvers: true,
  },
  {
    decision: { outcome: "EXPIRED", reason: "no approval within 900 s", proposal: swap(240, "trend up, volatility low") },
    amountHbar: 240,
    followUp: 10,
  },
  // A wrong, later follow-up for the first WAIT, which was already approved and executed:
  // validly signed, but it contradicts the settlement. The page must warn, not hide it.
  {
    decision: { outcome: "EXPIRED", reason: "no approval within 900 s", proposal: swap(300, "take profit after +4% move") },
    amountHbar: 300,
    followUp: 1,
  },
];

export type Fixtures = {
  topicId: string;
  agentAccount: string;
  messages: MirrorMessage[];
  /** The receipts as signed, before any tampering. */
  signed: DecisionReceipt[];
  /** sequence_number (first chunk) of the tampered receipt. */
  tamperedSequence: number;
};

export async function makeFixtures(now = Date.now()): Promise<Fixtures> {
  const wallet = Wallet.createRandom();
  const approver = Wallet.createRandom(); // the one key on every demo WAIT's approver list
  const stranger = Wallet.createRandom(); // signs the forged approval that gets a DENY
  const ph = policyHash(POLICY);
  const signed: DecisionReceipt[] = [];

  for (const [i, step] of STEPS.entries()) {
    const prev = signed[i - 1]?.content_sha256;
    const record: DecisionRecord = {
      decision: {
        policyVersion: "rules-v1",
        policyHash: ph,
        // A failed price feed means there was nothing to forecast.
        ...(step.decision.outcome === "ENGINE_ERROR" ? {} : { forecast: forecast(i) }),
        ...step.decision,
      },
      intent: {
        amount: String(step.amountHbar * 1e8),
        asset: "HBAR",
        contextHash: "0".repeat(63) + String(i),
        decimals: 8,
        from: wallet.address,
        method: step.decision.proposal?.action === "swap" ? "swapExactETHForTokens" : "none",
        network: "eip155:296",
        nonce: String(i + 1),
        payloadHash: "f".repeat(63) + String(i),
        resource: "0.0.19264",
        to: "0.0.19264",
      },
      labels: ["demo", ...(step.labels ?? [])],
      ...(prev ? { prev } : {}),
    };
    if (step.approvers) record.decision.approvers = [approver.address.toLowerCase()];
    if (step.followUp !== undefined) {
      const wait = signed[step.followUp]!.content_sha256;
      record.purpose = { note: "follow-up to a WAIT", ref: wait };
      if (step.approval) {
        // Off-chain approval, as the agent takes it: EIP-191 over APPROVAL_PREFIX + the WAIT's hash.
        const who = step.approval === "approver" ? approver : stranger;
        record.approval = {
          by: who.address.toLowerCase(),
          at: new Date(now - (30 - i) * 60_000).toISOString(),
          signature: await who.signMessage(APPROVAL_PREFIX + wait),
          wait,
        };
      }
    }
    if (step.execution) {
      record.execution = { transactionId: `${FIXTURE_AGENT_ACCOUNT}@${seconds(now - (20 - i) * 60_000)}` };
    }
    signed.push(await buildReceipt(record, wallet));
  }

  // What is published: a copy where one refusal was rewritten after signing.
  const published = signed.map((r) => structuredClone(r));
  const tampered = published[FIXTURE_TAMPERED_INDEX]!;
  tampered.record.decision.outcome = "ALLOWED";
  tampered.record.decision.reason = "within limits";

  const messages: MirrorMessage[] = [];
  let tamperedSequence = 0;
  published.forEach((receipt, i) => {
    const sequence = messages.length + 1;
    if (i === FIXTURE_TAMPERED_INDEX) tamperedSequence = sequence;
    messages.push(...encode(receipt, sequence, now - (published.length - i) * 10 * 60_000));
  });
  return {
    topicId: FIXTURE_TOPIC_ID,
    agentAccount: FIXTURE_AGENT_ACCOUNT,
    messages,
    signed,
    tamperedSequence,
  };
}

/** Encodes a receipt as mirror node rows, split in 1024-byte chunks like the SDK. */
export function encode(receipt: DecisionReceipt, firstSequence: number, atMs: number): MirrorMessage[] {
  const bytes = new TextEncoder().encode(JSON.stringify(receipt));
  const total = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
  const validStart = seconds(atMs - 2000);
  return Array.from({ length: total }, (_, k) => ({
    consensus_timestamp: seconds(atMs + k * 1000),
    message: bytesToBase64(bytes.subarray(k * CHUNK_BYTES, (k + 1) * CHUNK_BYTES)),
    payer_account_id: FIXTURE_AGENT_ACCOUNT,
    sequence_number: firstSequence + k,
    topic_id: FIXTURE_TOPIC_ID,
    chunk_info: {
      initial_transaction_id: {
        account_id: FIXTURE_AGENT_ACCOUNT,
        nonce: 0,
        scheduled: false,
        transaction_valid_start: validStart,
      },
      number: k + 1,
      total,
    },
  }));
}

function forecast(i: number): Record<string, unknown> {
  const base = 0.071 + i * 0.0007;
  return {
    pair: "HBAR/USD",
    horizon: "1h",
    trend: i === 2 ? "flat" : "up",
    confidence: i === 2 ? 0.51 : 0.64,
    volatility: 0.018,
    // 24 hourly closes: makes most receipts larger than one 1024-byte chunk.
    closes: Array.from({ length: 24 }, (_, h) => Number((base + Math.sin(h / 3) * 0.0015).toFixed(5))),
  };
}

function seconds(ms: number): string {
  return `${Math.floor(ms / 1000)}.${String((ms % 1000) * 1_000_000).padStart(9, "0")}`;
}
