import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { evaluate } from "../policy/policy.js";
import { APPROVAL_PREFIX, type DecisionRecord, verifyApproval } from "../receipt/receipt.js";
import type { PendingWait, LoopState } from "./state.js";
import { publishAndMaybeExecute, type TickDeps, type TickResult } from "./tick.js";
import type { ScheduleStatus } from "../exec/schedule.js";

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
export type Approval = { by: string; at: string; signature: string; wait: string; scheduleSignTx?: string };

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
    // Vault mode: the network decides. Read the schedule; the approval file only
    // adds the human's signed statement to the receipt.
    if (p.scheduleId && deps.scheduleStatus) {
      const s = await deps.scheduleStatus(p.scheduleId);
      if (s.state === "pending") {
        keep.push(p);
        continue;
      }
      if (s.state === "executed") {
        out.push(await settleScheduled(p, s, readApproval(dir, p.waitHash), state, deps, now));
        consume(dir, p.waitHash);
      } else {
        out.push(
          await settle(p, "EXPIRED", `schedule ${p.scheduleId} ${s.state} without the approver's signature; the network never ran the swap`, state, deps, now),
        );
      }
      continue;
    }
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

/**
 * The network ran the scheduled swap, which with a 2-of-2 vault key means the
 * approver signed it on-chain. The SIGNED receipt carries the schedule, the
 * executed transaction and, if the approver's signed statement is valid, the
 * approval (with the ScheduleSign transaction).
 */
async function settleScheduled(
  p: PendingWait,
  s: Extract<ScheduleStatus, { state: "executed" }>,
  a: Approval | null,
  state: LoopState,
  deps: TickDeps,
  now: number,
) {
  const record = baseRecord(p, state);
  let note = "";
  if (a) {
    const candidate = { ...record, approval: { ...a, by: a.by.toLowerCase() } };
    const problems = verifyApproval(candidate, p.waitDoc).problems;
    if (problems.length === 0) record.approval = candidate.approval;
    else note = `; approver statement not attached (${problems.join("; ")})`;
  } else {
    note = "; no signed approver statement was provided";
  }
  const ok = s.result === "SUCCESS";
  // The run's fee is paid even when the scheduled call fails; the amount only moves on success.
  const spent = BigInt(s.feeTinybar) + (ok ? BigInt(record.intent.amount) : 0n);
  state.spentTinybar = (BigInt(state.spentTinybar) + spent).toString();
  if (ok) state.lastSwapAtMs = now;
  record.decision = {
    ...record.decision,
    outcome: ok ? "SIGNED" : "ENGINE_ERROR",
    reason: ok
      ? `executed by the network after the approver's ScheduleSign (${s.result})${note}`
      : `scheduled swap ran but failed on-chain: ${s.result}${note}`,
  };
  record.execution = { scheduleId: p.scheduleId!, transactionId: s.transactionId, consensusTimestamp: s.consensusTimestamp };
  return publishAndMaybeExecute(record, null, state, deps, now);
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
