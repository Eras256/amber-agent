import { assessInfoValue, DEFAULT_FORECAST, forecast, type Forecast, type InfoNeed } from "../forecast/forecast.js";
import { evaluate, type PolicyConfig, type SwapAction, type Verdict } from "../policy/policy.js";
import type { Proposal, Proposer, ProposalResult } from "../proposer/proposer.js";
import { canonical } from "../receipt/canonical.js";
import {
  buildReceipt,
  type DecisionReceipt,
  type DecisionRecord,
  type MessageSigner,
  type Outcome,
  policyHash,
  sha256Hex,
} from "../receipt/receipt.js";
import { addSample, type LoopState } from "./state.js";

/**
 * One decision: price -> forecast -> value of information -> model proposal
 * -> policy -> signed receipt. Every outcome is published, including DENY,
 * HOLD, MALFORMED and ENGINE_ERROR; nothing here throws for a bad proposal or
 * a policy error. Execution of ALLOWED swaps is added in the next step.
 */
export type TickDeps = {
  network: "testnet" | "mainnet";
  caip2: string;
  policy: PolicyConfig;
  router: string;
  proposer: Proposer;
  signer: MessageSigner;
  labels: string[];
  getPrice: () => Promise<number>;
  getBalanceTinybar: () => Promise<string>;
  priceSource: string;
  publish: (doc: DecisionReceipt) => Promise<{ sequenceNumber: number; consensusTimestamp: string }>;
  now: () => number;
};

export type TickResult =
  | { status: "warming_up"; samples: number; needed: number }
  | { status: "price_unavailable"; error: string }
  | { status: "published"; outcome: Outcome; reason: string; sequenceNumber: number; consensusTimestamp: string; receipt: DecisionReceipt };

export async function tick(state: LoopState, deps: TickDeps): Promise<TickResult> {
  const now = deps.now();
  let price: number;
  try {
    price = await deps.getPrice();
  } catch (e) {
    return { status: "price_unavailable", error: (e as Error).message };
  }
  addSample(state, { t: now, price });
  if (state.samples.length < DEFAULT_FORECAST.minSamples) {
    return { status: "warming_up", samples: state.samples.length, needed: DEFAULT_FORECAST.minSamples };
  }

  const f = forecast(state.samples);
  const infoNeed = assessInfoValue(f);
  // x402 purchase is wired in a later step; until then the decision is recorded honestly as not executed.
  const infoPurchase = {
    decision: infoNeed.decision,
    reason: infoNeed.reason,
    costTinybar: "0",
    source: infoNeed.decision === "buy" ? "not purchased yet: x402 client not wired" : "none",
  };

  let balanceTinybar = "0";
  try {
    balanceTinybar = await deps.getBalanceTinybar();
  } catch {
    // the proposal can still be made; the policy does not rely on this value
  }

  let result: ProposalResult;
  try {
    result = await deps.proposer.propose({
      forecast: f,
      infoNeed,
      balanceTinybar,
      spentTinybar: state.spentTinybar,
      allowedTokensOut: deps.policy.allowSwapOut,
      maxAmountTinybar: deps.policy.maxAmountTinybar,
      approvalAboveTinybar: deps.policy.approvalAboveTinybar,
    });
  } catch (e) {
    result = { ok: false, reason: `proposer crashed: ${(e as Error).message}`, model: deps.proposer.name };
  }

  const hash = policyHash(deps.policy);
  let outcome: Outcome;
  let reason: string;
  let proposal: Proposal | null = null;
  let verdict: Verdict | null = null;

  if (!result.ok) {
    outcome = "MALFORMED";
    reason = result.reason;
  } else if (result.proposal.action === "hold") {
    proposal = result.proposal;
    outcome = "HOLD";
    reason = "model proposed hold: nothing to sign";
  } else {
    proposal = result.proposal;
    const action: SwapAction = {
      kind: "swap",
      tokenOut: proposal.tokenOut ?? "",
      payTo: deps.router,
      amountTinybar: proposal.amountTinybar,
    };
    try {
      verdict = evaluate(action, state, deps.policy, now);
      outcome = verdict.outcome;
      reason = `${verdict.rule}: ${verdict.reason}`;
    } catch (e) {
      outcome = "ENGINE_ERROR";
      reason = `policy could not evaluate the proposal: ${(e as Error).message}`;
    }
  }

  state.nonce += 1;
  const record = buildRecord({ state, deps, f, infoNeed, infoPurchase, result, proposal, outcome, reason, hash, now });
  const doc = await buildReceipt(record, deps.signer);
  const published = await deps.publish(doc);
  state.prev = doc.content_sha256;
  return { status: "published", outcome, reason, ...published, receipt: doc };
}

function buildRecord(a: {
  state: LoopState;
  deps: TickDeps;
  f: Forecast;
  infoNeed: InfoNeed;
  infoPurchase: Record<string, unknown>;
  result: ProposalResult;
  proposal: Proposal | null;
  outcome: Outcome;
  reason: string;
  hash: string;
  now: number;
}): DecisionRecord {
  const isSwap = a.proposal?.action === "swap";
  const proposalView = a.proposal
    ? { ...a.proposal, model: a.result.model }
    : { model: a.result.model, error: a.reason };
  const context = { forecast: a.f, proposal: proposalView, policyHash: a.hash, nonce: a.state.nonce };
  return {
    decision: {
      outcome: a.outcome,
      policyVersion: a.deps.policy.policyVersion,
      reason: a.reason,
      policyHash: a.hash,
      forecast: { ...a.f, source: a.deps.priceSource },
      proposal: proposalView,
      infoPurchase: a.infoPurchase,
    },
    intent: {
      amount: isSwap ? a.proposal!.amountTinybar : "0",
      asset: "HBAR",
      contextHash: sha256Hex(canonical(context)),
      decimals: 8,
      from: a.deps.signer.address,
      method: isSwap ? "swapExactETHForTokens" : "none",
      network: a.deps.caip2,
      nonce: String(a.state.nonce),
      payloadHash: sha256Hex(canonical(proposalView)),
      resource: isSwap ? (a.proposal!.tokenOut ?? "") : "none",
      to: isSwap ? a.deps.router : "none",
    },
    labels: [...a.deps.labels],
    ...(a.state.prev ? { prev: a.state.prev } : {}),
  };
}
