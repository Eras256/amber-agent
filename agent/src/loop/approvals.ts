import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { evaluate } from "../policy/policy.js";
import { APPROVAL_PREFIX, type DecisionRecord, verifyApproval } from "../receipt/receipt.js";
import type { PendingWait, LoopState } from "./state.js";
import { publishAndMaybeExecute, type TickDeps, type TickResult } from "./tick.js";

/**
 * Off-chain human approval of WAIT decisions.
 *
 * The approver signs "amber-approve-v1:<WAIT receipt hash>" with their own
 * key (the `approve` command; the loop never loads that key) and drops the
 * approval in a file. Before each tick the loop checks every pending WAIT:
 *  - approved by an allowed approver (in the WAIT's signed approvers list and
 *    the current policy, never the agent's own key): the policy is checked
 *    again with only the WAIT rule lifted; ALLOWED -> the same execution path
 *    as any ALLOWED swap (ALLOWED then SIGNED), each receipt carrying approval;
 *  - an approval that fails those checks: DENY with the reason, so a forged
 *    or self-signed approval is on the record;
 *  - past its expiry: EXPIRED.
 * This is not network-enforced: until the 2-of-2 key account exists, the
 * network would accept a swap signed by the agent alone.
 */
export type Approval = { by: string; at: string; signature: string; wait: string };

export function approvalsDir(network: "testnet" | "mainnet"): string {
  return process.env.AMBER_APPROVALS_DIR ?? join(homedir(), ".amber-state", "approvals", network);
}

export function approvalMessage(waitHash: string): string {
  return APPROVAL_PREFIX + waitHash;
}

export function writeApproval(dir: string, a: Approval): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${a.wait}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify(a, null, 2) + "\n", { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  return file;
}

function readApproval(dir: string, waitHash: string): Approval | null {
  const file = join(dir, `${waitHash}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Approval;
  } catch {
    return null;
  }
}

function consume(dir: string, waitHash: string): void {
  const file = join(dir, `${waitHash}.json`);
  if (existsSync(file)) unlinkSync(file);
}

export async function processPending(
  state: LoopState,
  deps: TickDeps,
  dir: string,
): Promise<Extract<TickResult, { status: "published" }>[]> {
  const out: Extract<TickResult, { status: "published" }>[] = [];
  const now = deps.now();
  const keep: PendingWait[] = [];
  for (const p of state.pending) {
    const approval = readApproval(dir, p.waitHash);
    if (approval) {
      out.push(await settleApproval(p, approval, state, deps, now));
      consume(dir, p.waitHash);
    } else if (now >= p.expiresAtMs) {
      out.push(await settle(p, "EXPIRED", `no approval within ${Math.round((p.expiresAtMs - p.createdAtMs) / 1000)} s`, state, deps, now));
    } else {
      keep.push(p);
    }
  }
  state.pending = keep;
  return out;
}

async function settleApproval(p: PendingWait, a: Approval, state: LoopState, deps: TickDeps, now: number) {
  const record = baseRecord(p, state);
  record.approval = { ...a, by: a.by.toLowerCase() };
  const problems = verifyApproval(record, p.waitDoc).problems;
  if (!deps.policy.allowApprovers.includes(a.by.toLowerCase())) problems.push("approval.by is not in the current policy's approvers");
  if (a.by.toLowerCase() === deps.signer.address.toLowerCase()) problems.push("the agent cannot approve its own WAIT");
  if (now >= p.expiresAtMs) problems.push("the WAIT had already expired");
  if (problems.length > 0) {
    return settle(p, "DENY", `approval rejected: ${[...new Set(problems)].join("; ")}`, state, deps, now, record);
  }
  let verdict;
  try {
    verdict = evaluate(p.action, state, deps.policy, now, { approved: true });
  } catch (e) {
    return settle(p, "ENGINE_ERROR", `policy could not re-check the approved swap: ${(e as Error).message}`, state, deps, now, record);
  }
  if (verdict.outcome !== "ALLOWED") {
    return settle(p, verdict.outcome, `approved, but ${verdict.rule}: ${verdict.reason}`, state, deps, now, record);
  }
  let planned = null;
  if (deps.executor) {
    try {
      planned = await deps.executor.plan(p.action);
    } catch (e) {
      return settle(p, "ENGINE_ERROR", `could not build the approved swap: ${(e as Error).message}`, state, deps, now, record);
    }
  }
  record.decision = { ...record.decision, outcome: "ALLOWED", reason: `${verdict.rule}: ${verdict.reason}`, policyHash: verdict.policyHash };
  return publishAndMaybeExecute(record, planned, state, deps, now);
}

function baseRecord(p: PendingWait, state: LoopState): DecisionRecord {
  const w = p.waitDoc.record;
  state.nonce += 1;
  const { approvers: _a, ...decision } = w.decision;
  return {
    decision: { ...decision },
    intent: { ...w.intent, nonce: String(state.nonce) },
    labels: w.labels ? [...w.labels] : undefined,
    purpose: { note: "follow-up to a WAIT", ref: p.waitHash },
  };
}

async function settle(
  p: PendingWait,
  outcome: "EXPIRED" | "DENY" | "WAIT" | "ENGINE_ERROR",
  reason: string,
  state: LoopState,
  deps: TickDeps,
  now: number,
  record: DecisionRecord = baseRecord(p, state),
) {
  record.decision = { ...record.decision, outcome, reason };
  return publishAndMaybeExecute(record, null, state, deps, now);
}
