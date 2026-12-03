import {
  type Client,
  ContractExecuteTransaction,
  ContractId,
  Hbar,
  type PrivateKey,
  TokenId,
} from "@hiero-ledger/sdk";
import { AbiCoder, getBytes, Interface } from "ethers";
import { sha256Hex } from "../receipt/receipt.js";

/**
 * Builds and submits exactly the HBAR -> token swap the policy checked, on
 * the SaucerSwap V1 router (swapExactETHForTokens). The calldata is encoded
 * here once; the same bytes are hashed into the receipt (payloadHash) and
 * signed, so the receipt is bound to the transaction that ran.
 */
const ROUTER_ABI = [
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)",
  "function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)",
];
const router = new Interface(ROUTER_ABI);

export type SwapPlan = {
  routerId: string;
  whbarId: string;
  tokenOut: string;
  amountTinybar: string;
  minOut: string;
  recipient: string; // EVM address
  deadline: number; // unix seconds
  gas: number;
};

/** Long-zero EVM address of a Hedera entity: 4 bytes shard, 8 bytes realm, 8 bytes num. */
export function solidityAddress(entityId: string): string {
  const id = TokenId.fromString(entityId);
  const hex = (n: unknown, bytes: number) => BigInt(String(n)).toString(16).padStart(bytes * 2, "0");
  return `0x${hex(id.shard, 4)}${hex(id.realm, 8)}${hex(id.num, 8)}`;
}

export function swapCalldata(p: SwapPlan): string {
  return router.encodeFunctionData("swapExactETHForTokens", [
    BigInt(p.minOut),
    [solidityAddress(p.whbarId), solidityAddress(p.tokenOut)],
    p.recipient,
    BigInt(p.deadline),
  ]);
}

/** What the receipt binds to: contract, value and calldata of the exact transaction. */
export function swapPayloadHash(p: SwapPlan): string {
  return sha256Hex(`${p.routerId}|${p.amountTinybar}|${swapCalldata(p)}`);
}

export function applySlippage(amountOut: bigint, bps: number): bigint {
  return (amountOut * BigInt(10_000 - bps)) / 10_000n;
}

export type FetchJson = (url: string, init?: RequestInit) => Promise<unknown>;

/** Quotes the output with getAmountsOut through the mirror node's read-only contract call. */
export async function quoteOut(
  mirror: string,
  routerId: string,
  whbarId: string,
  tokenOut: string,
  amountTinybar: string,
  fetchJson: FetchJson = async (u, init) => (await fetch(u, init)).json(),
): Promise<bigint> {
  const data = router.encodeFunctionData("getAmountsOut", [
    BigInt(amountTinybar),
    [solidityAddress(whbarId), solidityAddress(tokenOut)],
  ]);
  const body = { data, to: solidityAddress(routerId), estimate: false, block: "latest" };
  const res = (await fetchJson(`${mirror}/api/v1/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })) as { result?: string; _status?: unknown };
  if (!res.result) throw new Error(`quote failed: ${JSON.stringify(res._status ?? res).slice(0, 200)}`);
  const [amounts] = AbiCoder.defaultAbiCoder().decode(["uint256[]"], res.result) as unknown as [bigint[]];
  const out = amounts[amounts.length - 1];
  if (out === undefined || out <= 0n) throw new Error("quote returned no output (no liquidity?)");
  return out;
}

export type Executed = { transactionId: string; consensusTimestamp: string; feeTinybar: string; status: string };

export async function executeSwap(client: Client, key: PrivateKey, p: SwapPlan): Promise<Executed> {
  const tx = await new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(p.routerId))
    .setGas(p.gas)
    .setPayableAmount(Hbar.fromTinybars(p.amountTinybar))
    .setFunctionParameters(getBytes(swapCalldata(p)))
    .freezeWith(client);
  const signed = await tx.sign(key);
  const response = await signed.execute(client);
  const record = await response.getRecord(client); // throws if the transaction failed
  return {
    transactionId: response.transactionId.toString(),
    consensusTimestamp: record.consensusTimestamp.toString(),
    feeTinybar: record.transactionFee.toTinybars().toString(),
    status: record.receipt.status.toString(),
  };
}
