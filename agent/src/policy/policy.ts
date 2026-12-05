import { policyHash } from "../receipt/receipt.js";

/**
 * The policy decides before anything is signed. It is deterministic and
 * never calls a model: the model proposes, this decides.
 *
 * All amounts are tinybars as decimal strings in config and receipts
 * (bigint inside), so no value is ever rounded.
 */
export const POLICY_VERSION = "rules-v1+ext.1";

export type PolicyConfig = {
  policyVersion: string;
  network: "testnet" | "mainnet";
  /** USD per HBAR used to turn the USD limits below into tinybars; part of the hash. */
  usdPerHbar: number;
  allowSwapOut: string[]; // token ids the agent may buy
  allowPayTo: string[]; // contract ids the agent may send HBAR to (routers)
  allowFeePayers: string[]; // x402 facilitator fee payers the agent accepts
  /** Accounts the agent may pay for data (x402 payTo). A 402 quoting any other payee is refused. */
  allowDataSellers: string[];
  /** Lowercase EVM addresses whose signature can approve a WAIT. Never the agent's own key. */
  allowApprovers: string[];
  approvalAboveTinybar: string; // swap above this -> WAIT ("0" = every swap waits)
  maxAmountTinybar: string; // swap above this -> DENY
  totalSpendCapTinybar: string; // fees + net loss over the run
  x402PerCallCapTinybar: string;
  x402TotalCapTinybar: string;
  minSecondsBetweenSwaps: number;
  allowedTtlMs: number; // how long an ALLOWED stays valid for its exact transaction
  waitExpiresMs: number; // how long a WAIT can be approved
};

export type SwapAction = {
  kind: "swap";
  tokenOut: string;
  payTo: string;
  amountTinybar: string;
};

export type X402Action = {
  kind: "x402";
  feePayer: string;
  /** Account the seller asks to be paid; must be an allowed data seller. */
  payTo: string;
  amountTinybar: string;
  resource: string;
};

export type Action = SwapAction | X402Action;

export type PolicyState = {
  spentTinybar: string; // fees + net loss so far
  x402SpentTinybar: string;
  lastSwapAtMs: number | null;
};

export type Verdict = {
  outcome: "ALLOWED" | "WAIT" | "DENY";
  rule: string;
  reason: string;
  policyVersion: string;
  policyHash: string;
};

const TINYBAR_PER_HBAR = 100_000_000n;

/** Converts a USD limit to tinybars at the given rate (rounded down, never up). */
export function usdToTinybar(usd: number, usdPerHbar: number): string {
  if (!(usdPerHbar > 0)) throw new Error("usdPerHbar must be positive");
  if (usd < 0) throw new Error("usd must not be negative");
  // integer math on micro-USD to avoid float drift in the result
  const microUsd = BigInt(Math.round(usd * 1e6));
  const microUsdPerHbar = BigInt(Math.round(usdPerHbar * 1e6));
  return ((microUsd * TINYBAR_PER_HBAR) / microUsdPerHbar).toString();
}

export type PolicyIds = {
  router: string;
  swapOut: string[];
  x402FeePayers: string[];
  approvers?: string[];
  dataSellers?: string[];
  /** Total spend per run (amount plus fees of confirmed swaps). Default 1 USD. */
  runCapUsd?: number;
  /** Vault mode: the funds need the human's signature on-chain, so every swap WAITs. */
  everySwapWaits?: boolean;
};

/**
 * Builds the policy from USD limits. Mainnet: every swap waits for a human
 * (approvalAbove = 0); the run cap comes from the caller (default 1 USD).
 */
export function buildPolicy(network: "testnet" | "mainnet", usdPerHbar: number, ids: PolicyIds): PolicyConfig {
  const t = (usd: number) => usdToTinybar(usd, usdPerHbar);
  return {
    policyVersion: POLICY_VERSION,
    network,
    usdPerHbar,
    allowSwapOut: [...ids.swapOut],
    allowPayTo: [ids.router],
    allowFeePayers: [...ids.x402FeePayers],
    allowDataSellers: [...(ids.dataSellers ?? [])],
    allowApprovers: (ids.approvers ?? []).map((a) => a.toLowerCase()),
    approvalAboveTinybar: network === "mainnet" || ids.everySwapWaits ? "0" : t(0.1),
    maxAmountTinybar: t(0.25),
    totalSpendCapTinybar: t(ids.runCapUsd ?? 1.0),
    x402PerCallCapTinybar: t(0.01),
    x402TotalCapTinybar: t(0.2),
    minSecondsBetweenSwaps: network === "mainnet" ? 600 : 120,
    allowedTtlMs: 30_000,
    waitExpiresMs: network === "mainnet" ? 30 * 60_000 : 10 * 60_000,
  };
}

/**
 * opts.approved: a human approval for THIS action was already verified
 * (signer in allowApprovers, not the agent). It only lifts the WAIT rule;
 * every other limit is checked again at the time of execution.
 */
export function evaluate(
  action: Action,
  state: PolicyState,
  cfg: PolicyConfig,
  nowMs: number,
  opts: { approved?: boolean } = {},
): Verdict {
  const hash = policyHash(cfg);
  const v = (outcome: Verdict["outcome"], rule: string, reason: string): Verdict => ({
    outcome,
    rule,
    reason,
    policyVersion: cfg.policyVersion,
    policyHash: hash,
  });
  const amount = toBig(action.amountTinybar, "amountTinybar");
  if (amount <= 0n) return v("DENY", "amount", "amount must be positive");

  if (action.kind === "x402") {
    if (!cfg.allowFeePayers.includes(action.feePayer)) {
      return v("DENY", "allowFeePayers", `facilitator fee payer ${action.feePayer} is not allowed`);
    }
    if (!cfg.allowDataSellers.includes(action.payTo)) {
      return v("DENY", "allowDataSellers", `data seller ${action.payTo} is not allowed`);
    }
    const perCall = toBig(cfg.x402PerCallCapTinybar, "x402PerCallCapTinybar");
    if (amount > perCall) {
      return v("DENY", "x402PerCallCap", `data costs ${amount} tinybar, above the per-call cap of ${perCall}`);
    }
    const total = toBig(cfg.x402TotalCapTinybar, "x402TotalCapTinybar");
    const spent = toBig(state.x402SpentTinybar, "x402SpentTinybar");
    if (spent + amount > total) {
      return v("DENY", "x402TotalCap", `data spend would reach ${spent + amount} tinybar, above the cap of ${total}`);
    }
    return v("ALLOWED", "x402", "data purchase within caps");
  }

  // swap: asset, payTo, max, total spend, rate limit, approval
  if (!cfg.allowSwapOut.includes(action.tokenOut)) {
    return v("DENY", "allowSwapOut", `token ${action.tokenOut} is not in the allowlist`);
  }
  if (!cfg.allowPayTo.includes(action.payTo)) {
    return v("DENY", "allowPayTo", `destination ${action.payTo} is not in the allowlist`);
  }
  const max = toBig(cfg.maxAmountTinybar, "maxAmountTinybar");
  if (amount > max) return v("DENY", "maxAmount", `amount ${amount} tinybar is above the hard cap of ${max}`);
  const cap = toBig(cfg.totalSpendCapTinybar, "totalSpendCapTinybar");
  const spent = toBig(state.spentTinybar, "spentTinybar");
  if (spent + amount > cap) {
    return v("DENY", "totalSpendCap", `run spend would reach ${spent + amount} tinybar, above the cap of ${cap}`);
  }
  if (state.lastSwapAtMs !== null) {
    const waitedS = (nowMs - state.lastSwapAtMs) / 1000;
    if (waitedS < cfg.minSecondsBetweenSwaps) {
      return v("DENY", "rateLimit", `last swap was ${Math.floor(waitedS)} s ago; minimum is ${cfg.minSecondsBetweenSwaps} s`);
    }
  }
  const approvalAbove = toBig(cfg.approvalAboveTinybar, "approvalAboveTinybar");
  if (amount > approvalAbove && !opts.approved) {
    return v("WAIT", "approvalAbove", `amount ${amount} tinybar is above ${approvalAbove}: needs human approval`);
  }
  return opts.approved && amount > approvalAbove
    ? v("ALLOWED", "approved", "approved by an allowed human approver; all other limits re-checked")
    : v("ALLOWED", "swap", "swap within all limits");
}

function toBig(s: string, field: string): bigint {
  if (!/^\d+$/.test(s)) throw new Error(`${field} must be a decimal string of digits, got "${s}"`);
  return BigInt(s);
}
