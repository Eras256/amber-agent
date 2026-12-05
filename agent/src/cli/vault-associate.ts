// Agent side of the co-signed vault association. Prepares and signs a
// TokenAssociate of the swap token(s) for AMBER_VAULT_ID and writes it to the
// state folder; the approver then has about 3 minutes to run
//   npm run -w @amber/agent approve -- --associate [--mainnet]
// Usage: npm run -w @amber/agent vault:associate [-- --mainnet]   (mainnet needs AGENT_ALLOW_MAINNET=true)
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { loadSecrets } from "./env.js";
import { makeClient, operatorFromEnv } from "../hedera/client.js";
import { NETWORK_IDS } from "../networks.js";
import { requireNetwork } from "./network-flag.js";
import { prepareVaultAssociate } from "../exec/vault-associate.js";
import { preparedAssociateFile } from "./prepared-file.js";

const network = requireNetwork();
loadSecrets(network);
const vault = process.env.AMBER_VAULT_ID;
if (!vault) throw new Error("AMBER_VAULT_ID is not set (run setup:vault first)");
const op = operatorFromEnv();
const client = makeClient(network, op);
try {
  const p = await prepareVaultAssociate(client, op.key, network, vault, NETWORK_IDS[network].swapOut);
  const file = preparedAssociateFile(network);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(p, null, 2) + "\n", { mode: 0o600 });
  console.log(`prepared TokenAssociate of ${p.tokens.join(", ")} for vault ${vault} (${network}), signed by the agent`);
  console.log(`tx ${p.transactionId}; valid about 3 minutes. Now the approver runs:`);
  console.log(`  npm run -w @amber/agent approve -- --associate${network === "mainnet" ? " --mainnet" : ""}`);
} finally {
  client.close();
}
