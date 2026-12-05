// A human approves one pending WAIT: npm run -w @amber/agent approve -- <waitHash>
// Without a hash it lists the pending WAITs. Loads ONLY the approver key
// (~/.amber-keys/approver-<network>.env), never the agent key. The loop picks
// the signed approval up on its next tick, re-checks every limit and executes.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Wallet } from "ethers";
import { approvalMessage, approvalsDir, writeApproval } from "../loop/approvals.js";
import { loadState, stateFile } from "../loop/state.js";

// --mainnet reads the mainnet state and the mainnet approver key (approver-mainnet.env).
const network = process.argv.includes("--mainnet") ? "mainnet" : "testnet";
const state = loadState(stateFile(network), network);
const waitHash = process.argv.slice(2).find((a) => !a.startsWith("--"));

if (!waitHash) {
  if (state.pending.length === 0) console.log("no pending WAITs");
  for (const p of state.pending) {
    const left = Math.max(0, Math.round((p.expiresAtMs - Date.now()) / 1000));
    console.log(`${p.waitHash}  swap ${p.action.amountTinybar} tinybar -> ${p.action.tokenOut}  expires in ${left}s  (${p.waitDoc.record.decision.reason})`);
  }
  process.exit(0);
}

const pending = state.pending.find((p) => p.waitHash === waitHash);
if (!pending) throw new Error(`no pending WAIT ${waitHash} (run without arguments to list them)`);
if (Date.now() >= pending.expiresAtMs) throw new Error("that WAIT has expired");

const keyFile = process.env.AMBER_APPROVER_FILE ?? join(homedir(), ".amber-keys", `approver-${network}.env`);
if (!existsSync(keyFile)) throw new Error(`approver key not found: ${keyFile} (run setup:approver first)`);
process.loadEnvFile(keyFile);
const approver = new Wallet(process.env.APPROVER_KEY!);

const signature = await approver.signMessage(approvalMessage(waitHash));
const file = writeApproval(approvalsDir(network), {
  by: approver.address.toLowerCase(),
  at: new Date().toISOString(),
  signature,
  wait: waitHash,
});
console.log(`approved: swap ${pending.action.amountTinybar} tinybar -> ${pending.action.tokenOut}`);
console.log(`signed by ${approver.address.toLowerCase()}; written to ${file}`);
console.log("the loop will re-check every limit and execute on its next tick");
