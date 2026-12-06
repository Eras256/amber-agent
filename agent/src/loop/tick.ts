import { assessInfoValue, DEFAULT_FORECAST, forecast, type Forecast, type InfoNeed } from "../forecast/forecast.js";
import { evaluate, type PolicyConfig, type SwapAction, type Verdict, type X402Action } from "../policy/policy.js";
import type { BuyResult } from "../x402/buy.js";
import { cleanQuote } from "../x402/quote.js";
import type { ScheduleStatus } from "../exec/schedule.js";
import type { Proposal, ProposalInput, Proposer, ProposalResult } from "../proposer/proposer.js";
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
 * a policy error. With an executor, an ALLOWED swap is built first (its
 * payload hash goes into the ALLOWED receipt), then signed and submitted; a
 * SIGNED receipt with the transaction follows, or ENGINE_ERROR if it failed.
 * Spend and the rate limit only move after a confirmed execution.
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
  /** Builds and submits ALLOWED swaps. Without it, ALLOWED is recorded but not executed. */
  executor?: Executor;
  /** Buys the extra data point over x402; the gate is the policy. Without it, "buy" is recorded but not purchased. */
  buyData?: (gate: (a: X402Action) => Verdict) => Promise<BuyResult>;
  priceSource: string;
  publish: (doc: DecisionReceipt) => Promise<{ sequenceNumber: number; consensusTimestamp: string }>;
  now: () => number;
  /** Vault mode: reads a scheduled swap's state from the mirror node. */
  scheduleStatus?: (scheduleId: string) => Promise<ScheduleStatus>;
};

export type Planned = { payloadHash: string; plan: unknown };
export type Executor = {
  plan(action: SwapAction, opts?: { expiresAtMs?: number }): Promise<Planned>;
  execute(p: Planned): Promise<{ transactionId: string; consensusTimestamp: string; feeTinybar: string; status: string }>;
  /**
   * Vault mode: schedule the planned swap (signed by the agent only). The
   * network runs it only after the human approver signs it with ScheduleSign.
   */
  schedule?(p: Planned, expiresAtMs: number): Promise<{ scheduleId: string; transactionId: string; feeTinybar: string }>;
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

  let balanceTinybar = "0";
  try {
    balanceTinybar = await deps.getBalanceTinybar();
  } catch {
    // the proposal can still be made; the policy does not rely on this value
  }
  const base: ProposalInput = {
    forecast: f,
    infoNeed,
    balanceTinybar,
    spentTinybar: state.spentTinybar,
    allowedTokensOut: deps.policy.allowSwapOut,
    maxAmountTinybar: deps.policy.maxAmountTinybar,
    approvalAboveTinybar: deps.policy.approvalAboveTinybar,
  };
  const ask = async (input: ProposalInput): Promise<ProposalResult> => {
    try {
      return await deps.proposer.propose(input);
    } catch (e) {
      return { ok: false, reason: `proposer crashed: ${(e as Error).message}`, model: deps.proposer.name };
    }
  };

  // Value of information. With a model that decides it (call 1 says buy or
  // not, and why), the model chooses; otherwise (scripted) the volatility rule
  // does. Either way the purchase only happens through the policy.
  let result: ProposalResult;
  let infoPurchase: Record<string, unknown>;
  let twoStep: TwoStep | null = null;
  if (deps.proposer.decidesData) {
    const before = await ask({ ...base, phase: "beforeData", extraDataMaxCostTinybar: deps.policy.x402PerCallCapTinybar });
    if (!before.ok || !before.dataDecision) {
      result = before.ok ? { ok: false, reason: "malformed model output: no data decision", model: before.model } : before;
      infoPurchase = { decision: "skip", decidedBy: "model", reason: "no data decision: the first model call failed", costTinybar: "0", source: "none" };
      twoStep = { before, after: null };
    } else {
      const d = before.dataDecision;
      const bought = await purchase(d.buy ? "buy" : "skip", d.why, state, deps, now);
      infoPurchase = { ...bought.infoPurchase, decidedBy: "model", whatWouldChangeMyMind: d.whatWouldChangeMyMind };
      if (bought.extraData) {
        const after = await ask({
          ...base,
          phase: "afterData",
          beforeData: { ...before.proposal, ...(before.confidence !== undefined ? { confidence: before.confidence } : {}) },
          extraData: bought.extraData,
        });
        result = after;
        twoStep = { before, after };
      } else {
        result = before;
        twoStep = { before, after: null };
      }
    }
  } else {
    const bought = await purchase(infoNeed.decision, infoNeed.reason, state, deps, now);
    infoPurchase = { ...bought.infoPurchase, decidedBy: "volatility rule" };
    result = await ask({ ...base, ...(bought.extraData ? { extraData: bought.extraData } : {}) });
  }

  const hash = policyHash(deps.policy);
  let outcome: Outcome;
  let reason: string;
  let proposal: Proposal | null = null;
  let verdict: Verdict | null = null;
  let planned: Planned | null = null;
  let scheduled: { planned: Planned; scheduleId: string; expiresAtMs: number } | null = null;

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
    // ALLOWED: build the exact transaction now, so the receipt binds to it.
    if (outcome === "ALLOWED" && deps.executor) {
      try {
        planned = await deps.executor.plan(action);
      } catch (e) {
        outcome = "ENGINE_ERROR";
        reason = `could not build the allowed swap: ${(e as Error).message}`;
      }
    }
    // WAIT in vault mode: build and schedule the exact swap now. The network
    // will not run it until the human approver signs it.
    if (outcome === "WAIT" && deps.executor?.schedule) {
      const expiresAtMs = now + deps.policy.waitExpiresMs;
      try {
        const p = await deps.executor.plan(action, { expiresAtMs });
        const s = await deps.executor.schedule(p, expiresAtMs);
        // The ScheduleCreate fee is real spend whatever happens next (approved, failed or expired).
        state.spentTinybar = (BigInt(state.spentTinybar) + BigInt(s.feeTinybar)).toString();
        scheduled = { planned: p, scheduleId: s.scheduleId, expiresAtMs };
      } catch (e) {
        outcome = "ENGINE_ERROR";
        reason = `could not schedule the swap for approval: ${(e as Error).message}`;
      }
    }
  }

  state.nonce += 1;
  const record = buildRecord({ state, deps, f, infoNeed, infoPurchase, result, proposal, outcome, reason, hash, now, twoStep });
  if (outcome === "WAIT") record.decision.approvers = [...deps.policy.allowApprovers];
  if (scheduled) {
    record.intent.payloadHash = scheduled.planned.payloadHash;
    record.execution = { scheduleId: scheduled.scheduleId };
  }
  const r = await publishAndMaybeExecute(record, planned, state, deps, now);
  if (outcome === "WAIT" && proposal?.action === "swap") {
    state.pending.push({
      waitHash: r.receipt.content_sha256,
      waitDoc: r.receipt,
      action: { kind: "swap", tokenOut: proposal.tokenOut ?? "", payTo: deps.router, amountTinybar: proposal.amountTinybar },
      createdAtMs: now,
      expiresAtMs: scheduled ? scheduled.expiresAtMs : now + deps.policy.waitExpiresMs,
      ...(scheduled ? { scheduleId: scheduled.scheduleId } : {}),
    });
  }
  return r;
}

/**
 * Publishes the decision receipt. If it is ALLOWED with a planned swap (bound
 * through payloadHash), signs and submits exactly that swap and publishes a
 * SIGNED receipt (or ENGINE_ERROR) chained to it. Spend and the rate limit
 * move only after a confirmed execution. Shared by fresh decisions and by
 * approved WAITs, so both take the same path.
 */
export async function publishAndMaybeExecute(
  record: DecisionRecord,
  planned: Planned | null,
  state: LoopState,
  deps: Pick<TickDeps, "signer" | "publish" | "executor">,
  now: number,
): Promise<Extract<TickResult, { status: "published" }>> {
  if (planned) record.intent.payloadHash = planned.payloadHash;
  if (state.prev) record.prev = state.prev;
  const doc = await buildReceipt(record, deps.signer);
  const published = await deps.publish(doc);
  state.prev = doc.content_sha256;
  const outcome = record.decision.outcome;
  if (!planned || !deps.executor || outcome !== "ALLOWED") {
    return { status: "published", outcome, reason: record.decision.reason ?? "", ...published, receipt: doc };
  }

  let follow: DecisionRecord;
  try {
    const ex = await deps.executor.execute(planned);
    state.spentTinybar = (BigInt(state.spentTinybar) + BigInt(record.intent.amount) + BigInt(ex.feeTinybar)).toString();
    state.lastSwapAtMs = now;
    follow = {
      ...record,
      decision: { ...record.decision, outcome: "SIGNED", reason: `executed: ${ex.status}` },
      execution: { transactionId: ex.transactionId, consensusTimestamp: ex.consensusTimestamp },
      prev: doc.content_sha256,
    };
  } catch (e) {
    follow = {
      ...record,
      decision: { ...record.decision, outcome: "ENGINE_ERROR", reason: `allowed swap failed on-chain: ${(e as Error).message}` },
      prev: doc.content_sha256,
    };
  }
  const followDoc = await buildReceipt(follow, deps.signer);
  const followPub = await deps.publish(followDoc);
  state.prev = followDoc.content_sha256;
  return {
    status: "published",
    outcome: follow.decision.outcome,
    reason: follow.decision.reason ?? "",
    ...followPub,
    receipt: followDoc,
  };
}

/** Call 1 (before the paid data) and call 2 (after it; null when no data was used). */
type TwoStep = { before: ProposalResult; after: ProposalResult | null };

function view(r: ProposalResult): Record<string, unknown> {
  return r.ok
    ? { ...r.proposal, ...(r.confidence !== undefined ? { confidence: r.confidence } : {}), model: r.model }
    : { model: r.model, error: r.reason };
}

/** Did the paid data change the proposal? Compares action and amount; null when there is nothing to compare. */
export function dataChanged(t: TwoStep | null): boolean | null {
  if (!t || !t.after || !t.before.ok || !t.after.ok) return null;
  return t.before.proposal.action !== t.after.proposal.action || t.before.proposal.amountTinybar !== t.after.proposal.amountTinybar;
}

/**
 * Buys the extra data point over x402 if the decision is "buy", through the
 * policy (fee payer, seller, per-call and total caps). A paid purchase counts
 * toward the x402 cap even if the response turns out unusable.
 */
async function purchase(
  decision: "buy" | "skip",
  reason: string,
  state: LoopState,
  deps: TickDeps,
  now: number,
): Promise<{ infoPurchase: Record<string, unknown>; extraData?: Record<string, unknown> }> {
  let infoPurchase: Record<string, unknown> = {
    decision,
    reason,
    costTinybar: "0",
    source: decision === "buy" ? "not purchased: no data seller configured" : "none",
  };
  if (decision !== "buy" || !deps.buyData) return { infoPurchase };
  const gate = (a: X402Action) => evaluate(a, state, deps.policy, now);
  let bought: BuyResult;
  try {
    bought = await deps.buyData(gate);
  } catch (e) {
    bought = { status: "failed", source: "x402", reason: (e as Error).message };
  }
  let extraData: Record<string, unknown> | undefined;
  if (bought.status === "paid") {
    state.x402SpentTinybar = (BigInt(state.x402SpentTinybar) + BigInt(bought.costTinybar)).toString();
    const quote = cleanQuote(bought.data);
    if (quote) extraData = quote;
    infoPurchase = {
      ...infoPurchase,
      costTinybar: bought.costTinybar,
      source: bought.source,
      payTo: bought.payTo,
      settlementTx: bought.settlementTx,
      ...(quote ? {} : { failed: "unexpected seller response" }),
    };
  } else if (bought.status === "free") {
    const quote = cleanQuote(bought.data);
    if (quote) extraData = quote;
    infoPurchase = {
      ...infoPurchase,
      source: `${bought.source} (served without payment)`,
      ...(quote ? {} : { failed: "unexpected seller response" }),
    };
  } else if (bought.status === "refused") {
    infoPurchase = { ...infoPurchase, source: bought.source, payTo: bought.payTo, refused: `${bought.rule}: ${bought.reason}` };
  } else {
    infoPurchase = { ...infoPurchase, source: bought.source, failed: bought.reason };
  }
  return { infoPurchase, ...(extraData ? { extraData } : {}) };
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
  twoStep: TwoStep | null;
}): DecisionRecord {
  const isSwap = a.proposal?.action === "swap";
  // the final proposal at the top level; with the model deciding the purchase,
  // also what it proposed before the paid data and after it
  const proposalView: Record<string, unknown> = {
    ...(a.proposal ? view(a.result) : { model: a.result.model, error: a.reason }),
    ...(a.twoStep ? { beforeData: view(a.twoStep.before), afterData: a.twoStep.after ? view(a.twoStep.after) : null } : {}),
  };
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
      ...(a.twoStep ? { dataChangedDecision: dataChanged(a.twoStep) } : {}),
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
