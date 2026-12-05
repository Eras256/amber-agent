// A human approves one pending WAIT: npm run -w @amber/agent approve -- <waitHash> [--mainnet]
// Without a hash it lists the pending WAITs; with --pubkey it prints the
// approver's PUBLIC key (for setup:vault). Loads ONLY the approver key
// (~/.amber-keys/approver-<network>.env), never the agent key.
// - Vault mode (the WAIT carries a scheduleId): signs the schedule on-chain
//   with ScheduleSign, paid by the approver's own account. That signature is
//   what lets the network run the swap; the agent cannot run it alone.
// - Otherwise: writes a signed off-chain approval; the loop re-checks every
//   limit and executes on its next tick.
// In both cases it also writes the signed statement amber-approve-v1:<wait>,
// which the receipts carry.
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { ASSOCIATE_VALID_SECONDS, cosignAndSubmit, inspectPrepared, type PreparedAssociate } from "../exec/vault-associate.js";
import { preparedAssociateFile } from "./prepared-file.js";
import { NETWORK_IDS } from "../networks.js";
import { homedir } from "node:os";
import { join } from "node:path";
import { AccountId, Client, PrivateKey, ScheduleId, ScheduleSignTransaction } from "@hiero-ledger/sdk";
import { Wallet } from "ethers";
import { approvalMessage, approvalsDir, writeApproval } from "../loop/approvals.js";
import { loadState, stateFile } from "../loop/state.js";
import { mirrorBase } from "../hedera/client.js";

// --mainnet reads the mainnet state and the mainnet approver key (approver-mainnet.env).
const network = process.argv.includes("--mainnet") ? "mainnet" : "testnet";
const keyFile = process.env.AMBER_APPROVER_FILE ?? join(homedir(), ".amber-keys", `approver-${network}.env`);
function loadApprover(): { wallet: Wallet; hederaKey: PrivateKey } {
  if (!existsSync(keyFile)) throw new Error(`approver key not found: ${keyFile} (run setup:approver first)`);
  process.loadEnvFile(keyFile);
  const hex = process.env.APPROVER_KEY!.replace(/^0x/, "");
  return { wallet: new Wallet(`0x${hex}`), hederaKey: PrivateKey.fromStringECDSA(hex) };
}

if (process.argv.includes("--pubkey")) {
  console.log(`AMBER_APPROVER_PUBKEY=${loadApprover().hederaKey.publicKey.toStringRaw()}`);
  process.exit(0);
}

// --associate: co-sign the TokenAssociate the agent prepared for the vault (vault:associate).
if (process.argv.includes("--associate")) {
  const file = preparedAssociateFile(network);
  if (!existsSync(file)) throw new Error(`nothing to co-sign: ${file} not found (the agent runs vault:associate first)`);
  const p = JSON.parse(readFileSync(file, "utf8")) as PreparedAssociate;
  if (p.network !== network) throw new Error(`prepared transaction is for ${p.network}, not ${network}`);
  const ageS = Math.round((Date.now() - p.preparedAtMs) / 1000);
  if (ageS > ASSOCIATE_VALID_SECONDS - 10) throw new Error(`prepared ${ageS}s ago; it has expired. Ask the agent to run vault:associate again.`);
  const { wallet, hederaKey } = loadApprover(); // also loads the approver's own AMBER_VAULT_ID / AMBER_AGENT_ACCOUNT
  const expected = {
    vault: process.env.AMBER_VAULT_ID ?? "",
    payer: process.env.AMBER_AGENT_ACCOUNT ?? "",
    tokens: NETWORK_IDS[network].swapOut,
  };
  if (!expected.vault || !expected.payer) {
    throw new Error(`add AMBER_VAULT_ID and AMBER_AGENT_ACCOUNT (public values) to ${keyFile}, so you check against your own config`);
  }
  // refuses anything but a TokenAssociate of YOUR vault and the expected token(s), paid by the agent account
  inspectPrepared(p, expected);
  console.log(`you are co-signing: TokenAssociate of ${expected.tokens.join(", ")} for vault ${expected.vault} (${network}), paid by ${expected.payer}, prepared ${ageS}s ago`);
  const res = await fetch(`${mirrorBase(network)}/api/v1/accounts/${wallet.address.toLowerCase()}`);
  const acct = (await res.json()) as { account?: string };
  if (!acct.account) throw new Error(`no Hedera account for approver ${wallet.address}; fund it first`);
  const client = (network === "mainnet" ? Client.forMainnet() : Client.forTestnet()).setOperator(AccountId.fromString(acct.account), hederaKey);
  try {
    const r = await cosignAndSubmit(p, expected, hederaKey, client);
    console.log(`co-signed and submitted: ${r.status} (tx ${r.transactionId}, fee ${r.feeTinybar} tinybar)`);
  } finally {
    client.close();
  }
  unlinkSync(file);
  process.exit(0);
}

const state = loadState(stateFile(network), network);
const waitHash = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!waitHash) {
  if (state.pending.length === 0) console.log("no pending WAITs");
  for (const p of state.pending) {
    const left = Math.max(0, Math.round((p.expiresAtMs - Date.now()) / 1000));
    const where = p.scheduleId ? ` schedule ${p.scheduleId}` : "";
    console.log(`${p.waitHash}  swap ${p.action.amountTinybar} tinybar -> ${p.action.tokenOut}${where}  expires in ${left}s  (${p.waitDoc.record.decision.reason})`);
  }
  process.exit(0);
}

const pending = state.pending.find((p) => p.waitHash === waitHash);
if (!pending) throw new Error(`no pending WAIT ${waitHash} (run without arguments to list them)`);
if (Date.now() >= pending.expiresAtMs) throw new Error("that WAIT has expired");
const { wallet, hederaKey } = loadApprover();

let scheduleSignTx: string | undefined;
if (pending.scheduleId) {
  // The approver's own Hedera account pays for ScheduleSign (found by its EVM address).
  const res = await fetch(`${mirrorBase(network)}/api/v1/accounts/${wallet.address.toLowerCase()}`);
  const acct = (await res.json()) as { account?: string };
  if (!acct.account) throw new Error(`no Hedera account for approver ${wallet.address}; fund it first`);
  const client = (network === "mainnet" ? Client.forMainnet() : Client.forTestnet()).setOperator(AccountId.fromString(acct.account), hederaKey);
  try {
    const tx = await new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(pending.scheduleId)).freezeWith(client);
    const resp = await (await tx.sign(hederaKey)).execute(client);
    const rec = await resp.getRecord(client);
    scheduleSignTx = resp.transactionId.toString();
    console.log(`ScheduleSign ${pending.scheduleId}: ${rec.receipt.status.toString()} (tx ${scheduleSignTx}, fee ${rec.transactionFee.toString()})`);
  } finally {
    client.close();
  }
}

const signature = await wallet.signMessage(approvalMessage(waitHash));
const file = writeApproval(approvalsDir(network), {
  by: wallet.address.toLowerCase(),
  at: new Date().toISOString(),
  signature,
  wait: waitHash,
  ...(scheduleSignTx ? { scheduleSignTx } : {}),
});
console.log(`approved: swap ${pending.action.amountTinybar} tinybar -> ${pending.action.tokenOut}`);
console.log(`signed by ${wallet.address.toLowerCase()}; statement written to ${file}`);
console.log(
  pending.scheduleId
    ? "the network runs the scheduled swap now; the loop publishes SIGNED on its next tick"
    : "the loop will re-check every limit and execute on its next tick",
);
