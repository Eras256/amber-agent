// One-time: create the 2-of-2 vault that holds the swap funds.
// Key = KeyList(threshold 2) of the agent key and the human approver's PUBLIC
// key (AMBER_APPROVER_PUBKEY, printed by `approve -- --pubkey`), so the network
// runs no transaction from the vault without both signatures.
// Then the agent sends the vault 1 smallest unit of each swap token: that
// auto-associates the token outside the router call (TokenAssociate cannot be
// scheduled on Hedera testnet: SCHEDULED_TRANSACTION_NOT_IN_WHITELIST), so a
// later scheduled swap does not run out of gas associating it.
// Usage: npm run -w @amber/agent setup:vault -- <initial HBAR> [--mainnet]
import { AccountCreateTransaction, Hbar, KeyList, PublicKey, TokenId, TransferTransaction } from "@hiero-ledger/sdk";
import { loadSecrets } from "./env.js";
import { makeClient, mirrorBase, operatorFromEnv } from "../hedera/client.js";
import { NETWORK_IDS } from "../networks.js";
import { requireNetwork } from "./network-flag.js";

const network = requireNetwork();
loadSecrets(network);
const initial = Number(process.argv.slice(2).find((a) => !a.startsWith("--")));
if (!(initial > 0)) throw new Error("usage: setup:vault -- <initial HBAR> [--mainnet]");
if (process.env.AMBER_VAULT_ID) throw new Error(`AMBER_VAULT_ID is already set (${process.env.AMBER_VAULT_ID}); not creating another vault`);
const approverPub = process.env.AMBER_APPROVER_PUBKEY;
if (!approverPub) throw new Error("set AMBER_APPROVER_PUBKEY (from: npm run -w @amber/agent approve -- --pubkey)");

const op = operatorFromEnv();
const client = makeClient(network, op);
try {
  const keys = new KeyList([op.key.publicKey, PublicKey.fromStringECDSA(approverPub)], 2);
  const created = await new AccountCreateTransaction()
    .setKey(keys)
    .setInitialBalance(new Hbar(initial))
    .setMaxAutomaticTokenAssociations(-1)
    .execute(client);
  const rec = await created.getRecord(client);
  const vault = rec.receipt.accountId!;
  console.log(`vault ${vault.toString()} (${network}), KeyList threshold 2, fee ${rec.transactionFee.toString()}`);
  const noSeed = process.argv.includes("--no-seed");
  if (noSeed) console.log("--no-seed: not seeding; associate the token with vault:associate + approve --associate");
  for (const token of noSeed ? [] : NETWORK_IDS[network].swapOut) {
    const res = await fetch(`${mirrorBase(network)}/api/v1/accounts/${op.accountId.toString()}/tokens?token.id=${token}`);
    const held = ((await res.json()) as { tokens?: { balance: number }[] }).tokens?.[0]?.balance ?? 0;
    if (held < 1) {
      console.log(
        `WARNING: the agent holds no ${token}, so the vault was not seeded. Send the vault 1 unit of ${token} ` +
          "before its first scheduled swap, or that swap may run out of gas associating the token.",
      );
      continue;
    }
    const t = await new TransferTransaction()
      .addTokenTransfer(TokenId.fromString(token), op.accountId, -1)
      .addTokenTransfer(TokenId.fromString(token), vault, 1)
      .execute(client);
    const tr = await t.getRecord(client);
    console.log(`seeded 1 unit of ${token} (auto-association): ${tr.receipt.status.toString()}, fee ${tr.transactionFee.toString()}`);
  }
  console.log(`set AMBER_VAULT_ID=${vault.toString()} in your ${network} secrets file`);
} finally {
  client.close();
}
