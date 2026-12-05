import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { PricePoint } from "../forecast/forecast.js";
import type { SwapAction } from "../policy/policy.js";
import type { DecisionReceipt } from "../receipt/receipt.js";

/** A WAIT that a human may still approve (off-chain signature) before it expires. */
export type PendingWait = {
  waitHash: string;
  waitDoc: DecisionReceipt;
  action: SwapAction;
  createdAtMs: number;
  expiresAtMs: number;
  /** Vault mode: the on-chain schedule holding the exact swap until the approver signs. */
  scheduleId?: string;
};

/**
 * Loop state, kept OUTSIDE the repo (default ~/.amber-state/<network>.json,
 * override with AMBER_STATE_FILE). Losing it is safe: prev is recovered from
 * the mirror node, and spend counters restart at zero only on purpose.
 */
export type LoopState = {
  version: 1;
  network: "testnet" | "mainnet";
  prev: string | null;
  nonce: number;
  spentTinybar: string;
  x402SpentTinybar: string;
  lastSwapAtMs: number | null;
  samples: PricePoint[];
  pending: PendingWait[];
};

export const MAX_SAMPLES = 200;

export function emptyState(network: "testnet" | "mainnet"): LoopState {
  return {
    version: 1,
    network,
    prev: null,
    nonce: 0,
    spentTinybar: "0",
    x402SpentTinybar: "0",
    lastSwapAtMs: null,
    samples: [],
    pending: [],
  };
}

export function stateFile(network: "testnet" | "mainnet"): string {
  return process.env.AMBER_STATE_FILE ?? join(homedir(), ".amber-state", `${network}.json`);
}

export function loadState(file: string, network: "testnet" | "mainnet"): LoopState {
  if (!existsSync(file)) return emptyState(network);
  const s = JSON.parse(readFileSync(file, "utf8")) as LoopState;
  if (s.version !== 1 || s.network !== network) {
    throw new Error(`state file ${file} is for ${s.network} v${s.version}, not ${network} v1`);
  }
  s.pending ??= []; // files written before WAIT approval existed
  return s;
}

/** Atomic write: a crash mid-write never leaves a half-written state file. */
export function saveState(file: string, s: LoopState): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file);
}

export function addSample(s: LoopState, p: PricePoint): void {
  s.samples.push(p);
  if (s.samples.length > MAX_SAMPLES) s.samples.splice(0, s.samples.length - MAX_SAMPLES);
}
