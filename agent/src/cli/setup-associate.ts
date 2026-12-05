// One-time setup: associate the swap output token with the operator.
// Without it the first swap reverts with "Safe token transfer failed!" (seen on
// testnet: the automatic association ran out of gas inside the router call).
// Idempotent: skips tokens the account already holds.
// Usage: npm run -w @amber/agent setup:associate [-- --mainnet]   (mainnet needs AGENT_ALLOW_MAINNET=true)
import { TokenAssociateTransaction } from "@hiero-ledger/sdk";
import { loadSecrets } from "./env.js";
import { makeClient, mirrorBase, operatorFromEnv } from "../hedera/client.js";
import { NETWORK_IDS } from "../networks.js";
import { requireNetwork } from "./network-flag.js";

const network = requireNetwork();
const TOKENS = NETWORK_IDS[network].swapOut;
loadSecrets(network);
const op = operatorFromEnv();
const res = await fetch(`${mirrorBase(network)}/api/v1/accounts/${op.accountId.toString()}/tokens?limit=100`);
const held = new Set(((await res.json()) as { tokens?: { token_id: string }[] }).tokens?.map((t) => t.token_id) ?? []);
const missing = TOKENS.filter((t) => !held.has(t));
if (missing.length === 0) {
  console.log(`already associated on ${network}:`, TOKENS.join(", "));
} else {
  const client = makeClient(network, op);
  try {
    const tx = await new TokenAssociateTransaction().setAccountId(op.accountId).setTokenIds(missing).execute(client);
    const rec = await tx.getRecord(client);
    console.log(`associated ${missing.join(", ")} on ${network}: ${rec.receipt.status.toString()}, fee ${rec.transactionFee.toString()}`);
  } finally {
    client.close();
  }
}
