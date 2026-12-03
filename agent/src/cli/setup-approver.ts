// One-time: generate the HUMAN approver key, separate from the agent key.
// Writes ~/.amber-keys/approver-<network>.env (chmod 600) and prints only the
// public address, which goes into AMBER_APPROVERS in the agent's secrets file.
// The loop never loads this file; only the `approve` command does.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Wallet } from "ethers";

const network = process.argv.includes("--mainnet") ? "mainnet" : "testnet";
const dir = join(homedir(), ".amber-keys");
const file = join(dir, `approver-${network}.env`);
if (existsSync(file)) {
  console.log(`${file} already exists; not overwriting.`);
  process.exit(0);
}
mkdirSync(dir, { recursive: true, mode: 0o700 });
const w = Wallet.createRandom();
writeFileSync(
  file,
  [
    `# Amber HUMAN approver key (${network}). Used only by the approve command. Never commit.`,
    `APPROVER_EVM_ADDRESS=${w.address.toLowerCase()}`,
    `APPROVER_KEY=${w.privateKey}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);
console.log(`approver address: ${w.address.toLowerCase()}`);
console.log(`add to the agent's secrets file: AMBER_APPROVERS=${w.address.toLowerCase()}`);
