import {
  AccountId,
  type Client,
  ContractExecuteTransaction,
  ContractId,
  Hbar,
  type PrivateKey,
  ScheduleCreateTransaction,
  Timestamp,
} from "@hiero-ledger/sdk";
import { getBytes } from "ethers";
import { swapCalldata, type SwapPlan } from "./saucerswap.js";

/**
 * Network-enforced approval. The swap's HBAR lives in a vault account whose
 * key is a 2-of-2 KeyList (agent + human approver). The agent schedules the
 * exact swap the policy checked (ScheduleCreate, paid by the agent's ops
 * account, scheduled payer = the vault) and signs it. With only the agent's
 * signature the network does not run it; it runs when the approver adds
 * theirs with ScheduleSign, and never after the schedule expires.
 */
/**
 * Bounded gas: an unbounded scheduled call once cost 4.76 HBAR. A scheduled
 * testnet swap used 143,675 gas once the vault already held the token
 * (with the association inside the router call it ran out at 400,000).
 */
export const SCHEDULED_SWAP_GAS = 250_000;
/**
 * The vault must cover the scheduled transaction's max fee, so it is set
 * explicitly; with the SDK default the scheduled call failed with
 * INSUFFICIENT_PAYER_BALANCE on a vault holding 1.2 HBAR.
 */
export const SCHEDULED_SWAP_MAX_FEE_HBAR = 3;

export function scheduledSwapTx(plan: SwapPlan): ContractExecuteTransaction {
  return new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(plan.routerId))
    .setGas(plan.gas)
    .setPayableAmount(Hbar.fromTinybars(plan.amountTinybar))
    .setFunctionParameters(getBytes(swapCalldata(plan)))
    .setMaxTransactionFee(new Hbar(SCHEDULED_SWAP_MAX_FEE_HBAR));
}

export type Scheduled = { scheduleId: string; transactionId: string; feeTinybar: string; expiresAtMs: number };

export async function scheduleSwap(
  client: Client,
  agentKey: PrivateKey,
  plan: SwapPlan,
  vaultId: string,
  expiresAtMs: number,
  memo: string,
): Promise<Scheduled> {
  const tx = await new ScheduleCreateTransaction()
    .setScheduledTransaction(scheduledSwapTx(plan))
    .setPayerAccountId(AccountId.fromString(vaultId))
    .setExpirationTime(Timestamp.fromDate(new Date(expiresAtMs)))
    .setWaitForExpiry(false)
    .setScheduleMemo(memo.slice(0, 100))
    .freezeWith(client);
  const resp = await (await tx.sign(agentKey)).execute(client);
  const record = await resp.getRecord(client);
  const scheduleId = record.receipt.scheduleId;
  if (!scheduleId) throw new Error("ScheduleCreate returned no schedule id");
  return {
    scheduleId: scheduleId.toString(),
    transactionId: resp.transactionId.toString(),
    feeTinybar: record.transactionFee.toTinybars().toString(),
    expiresAtMs,
  };
}

export type ScheduleStatus =
  | { state: "pending" }
  | { state: "executed"; transactionId: string; consensusTimestamp: string; result: string; feeTinybar: string }
  | { state: "expired" }
  | { state: "deleted" };

export type FetchJson = (url: string) => Promise<unknown>;
const defaultFetch: FetchJson = async (u) => (await fetch(u, { signal: AbortSignal.timeout(15_000) })).json();

/** Reads the schedule and, once executed, the scheduled transaction's result from the mirror node. */
export async function scheduleStatus(
  mirror: string,
  scheduleId: string,
  nowMs: number,
  fetchJson: FetchJson = defaultFetch,
): Promise<ScheduleStatus> {
  const s = (await fetchJson(`${mirror}/api/v1/schedules/${scheduleId}`)) as {
    executed_timestamp?: string | null;
    deleted?: boolean;
    expiration_time?: string | null;
  };
  if (s.executed_timestamp) {
    const page = (await fetchJson(`${mirror}/api/v1/transactions?timestamp=eq:${s.executed_timestamp}`)) as {
      transactions?: { transaction_id: string; result: string; charged_tx_fee: number; consensus_timestamp: string }[];
    };
    const t = page.transactions?.[0];
    if (!t) return { state: "pending" }; // mirror not caught up yet
    return {
      state: "executed",
      transactionId: t.transaction_id,
      consensusTimestamp: t.consensus_timestamp,
      result: t.result,
      feeTinybar: String(t.charged_tx_fee),
    };
  }
  if (s.deleted) return { state: "deleted" };
  if (s.expiration_time && Number(s.expiration_time) * 1000 <= nowMs) return { state: "expired" };
  return { state: "pending" };
}
