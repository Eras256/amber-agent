import { homedir } from "node:os";
import { join } from "node:path";

/** Where the agent leaves a prepared, agent-signed transaction for the approver to co-sign. */
export function preparedAssociateFile(network: "testnet" | "mainnet"): string {
  return process.env.AMBER_PREPARED_FILE ?? join(homedir(), ".amber-state", `vault-associate-${network}.json`);
}
