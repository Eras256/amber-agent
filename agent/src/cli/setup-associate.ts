// One-time setup: associate the swap output token with the testnet operator.
// Without it the first swap reverts with "Safe token transfer failed!" (seen on
// testnet: the automatic association ran out of gas inside the router call).
// Idempotent: skips tokens the account already holds.
import { TokenAssociateTransaction } from "@hiero-ledger/sdk";
import { loadSecrets } from "./env.js";
import { makeClient, mirrorBase, operatorFromEnv } from "../hedera/client.js";

const network = "testnet";
const TOKENS = ["0.0.1183558"]; // SAUCE (testnet)
loadSecrets(network);
const op = operatorFromEnv();
const res = await fetch(`${mirrorBase(network)}/api/v1/accounts/${op.accountId.toString()}/tokens?limit=100`);
const held = new Set(((await res.json()) as { tokens?: { token_id: string }[] }).tokens?.map((t) => t.token_id) ?? []);
const missing = TOKENS.filter((t) => !held.has(t));
if (missing.length === 0) {
  console.log("already associated:", TOKENS.join(", "));
} else {
  const client = makeClient(network, op);
  try {
    const tx = await new TokenAssociateTransaction().setAccountId(op.accountId).setTokenIds(missing).execute(client);
    const rec = await tx.getRecord(client);
    console.log(`associated ${missing.join(", ")}: ${rec.receipt.status.toString()}, fee ${rec.transactionFee.toString()}`);
  } finally {
    client.close();
  }
}
