// Runs the decision loop and publishes a receipt for every decision.
// Usage: npm run -w @amber/agent loop -- [--mainnet] [--dry-run] [--ticks N] [--interval S]
//                                        [--no-execute] [--only-pending]
// - Testnet by default. --mainnet also needs AGENT_ALLOW_MAINNET=true and the
//   default model provider; every mainnet swap WAITs for a human approval.
// - --dry-run builds and prints the receipts and the exact swap, but never
//   signs or submits a transaction, never publishes, never buys data and never
//   saves state. Use it to rehearse a mainnet run.
// - Without Claude credentials, AGENT_LLM_PROVIDER=scripted replays a demo
//   script (testnet, or a mainnet dry run) and labels every receipt "scripted".
import { loadSecrets } from "./env.js";
import { loadConfig } from "../config.js";
import { caip2, hashscan, makeClient, mirrorBase, operatorFromEnv } from "../hedera/client.js";
import { lastReceipt, settledWaits } from "../hcs/last-receipt.js";
import { publishReceipt } from "../hcs/receipts-topic.js";
import { tick, type Executor, type TickDeps } from "../loop/tick.js";
import { approvalsDir, processPending } from "../loop/approvals.js";
import { buyData } from "../x402/buy.js";
import { applySlippage, executeSwap, quoteOut, swapPayloadHash, type SwapPlan } from "../exec/saucerswap.js";
import { loadState, saveState, stateFile } from "../loop/state.js";
import { fetchHbarUsd, PRICE_SOURCE } from "../market/price.js";
import { buildPolicy } from "../policy/policy.js";
import { makeProposer } from "../proposer/proposer.js";
import { assertMainnetVault, mainnetRunCapUsd, NETWORK_IDS } from "../networks.js";
import { SCHEDULED_SWAP_GAS, scheduleStatus, scheduleSwap } from "../exec/schedule.js";
import { solidityAddress } from "../exec/saucerswap.js";

const SWAP_GAS = 250_000; // a testnet swap used 143,879 gas
const SLIPPAGE_BPS = 200;

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const network = flag("mainnet") ? "mainnet" : "testnet";
const dryRun = flag("dry-run");
const ids = NETWORK_IDS[network];

/** Demo script: one proposal per tick, cycling (amounts are USD at the run's fixed rate). */
function demoScript(usdPerHbar: number): unknown[] {
  const tb = (usd: number) => String(Math.floor((usd / usdPerHbar) * 1e8));
  const token = ids.swapOut[0]!;
  return [
    { action: "swap", tokenOut: token, amountTinybar: tb(0.05), rationale: "Small test swap within limits." },
    { action: "swap", tokenOut: token, amountTinybar: tb(0.15), rationale: "Larger swap: above the approval threshold." },
    { action: "swap", tokenOut: "0.0.666666", amountTinybar: tb(0.05), rationale: "Swap into a token outside the allowlist." },
    { action: "hold", tokenOut: null, amountTinybar: "0", rationale: "Signal too weak to act." },
    { action: "swap", tokenOut: token, amountTinybar: "a lot", rationale: "Malformed amount on purpose." },
  ];
}

loadSecrets(network);
const cfg = loadConfig({ ...process.env, AGENT_NETWORK: network }, { dryRun });
const topicId = process.env.AMBER_TOPIC_ID;
if (!topicId && !dryRun) throw new Error("AMBER_TOPIC_ID is not set");
const operator = operatorFromEnv();
const client = makeClient(network, operator);

// Fix the USD/HBAR rate once per run, so one run has one policyHash.
const usdPerHbar = await fetchHbarUsd();
// Human approvers (public addresses only). The agent's own key is never accepted.
const approvers = (process.env.AMBER_APPROVERS ?? "")
  .split(",")
  .map((a) => a.trim().toLowerCase())
  .filter(Boolean);
if (approvers.includes(operator.evmAddress.toLowerCase())) {
  throw new Error("AMBER_APPROVERS must not contain the agent's own address");
}
if (network === "mainnet" && approvers.length === 0) {
  throw new Error("mainnet needs AMBER_APPROVERS: every mainnet swap waits for a human approval");
}
const runCapUsd = network === "mainnet" ? mainnetRunCapUsd(process.env.AMBER_MAINNET_RUN_CAP_USD) : 1;
// Vault mode: swap funds sit in a 2-of-2 vault (agent + human approver). The network runs
// no swap from it without the approver's signature, so every swap WAITs and is scheduled.
const vaultId = process.env.AMBER_VAULT_ID || null;
assertMainnetVault(network, vaultId, dryRun);
const policy = buildPolicy(network, usdPerHbar, { ...ids, approvers, runCapUsd, everySwapWaits: vaultId !== null });
const scripted = cfg.llm.provider === "scripted";
const proposer = makeProposer(cfg.llm, scripted ? demoScript(usdPerHbar) : undefined);
const labels = [network, scripted ? "scripted" : `model:${cfg.llm.model}`, ...(dryRun ? ["dry-run"] : [])];

// Builds exactly the swap the policy allowed (quote -> min out with slippage), then submits it.
const executor: Executor = {
  async plan(action, opts) {
    const out = await quoteOut(mirrorBase(network), action.payTo, ids.whbar, action.tokenOut, action.amountTinybar);
    // A scheduled swap must still be valid when the approver signs: deadline after the schedule expires.
    const validUntilMs = opts?.expiresAtMs ?? Date.now() + policy.allowedTtlMs;
    const plan: SwapPlan = {
      routerId: action.payTo,
      whbarId: ids.whbar,
      tokenOut: action.tokenOut,
      amountTinybar: action.amountTinybar,
      minOut: applySlippage(out, SLIPPAGE_BPS).toString(),
      recipient: vaultId ? solidityAddress(vaultId) : operator.evmAddress,
      deadline: Math.floor(validUntilMs / 1000) + 60,
      gas: vaultId ? SCHEDULED_SWAP_GAS : SWAP_GAS,
    };
    return { payloadHash: swapPayloadHash(plan), plan };
  },
  ...(vaultId
    ? {
        async schedule(p: Parameters<NonNullable<Executor["schedule"]>>[0], expiresAtMs: number) {
          if (dryRun) {
            console.log("   [dry-run] would schedule (payer vault", vaultId, "):", JSON.stringify(p.plan));
            return { scheduleId: "dry-run", transactionId: "dry-run", feeTinybar: "0" };
          }
          return scheduleSwap(client, operator.key, p.plan as SwapPlan, vaultId, expiresAtMs, `amber WAIT ${p.payloadHash.slice(0, 16)}`);
        },
      }
    : {}),
  async execute(p) {
    if (dryRun) {
      console.log("   [dry-run] would submit:", JSON.stringify(p.plan));
      return { transactionId: "dry-run", consensusTimestamp: "dry-run", feeTinybar: "0", status: "DRY_RUN (not submitted)" };
    }
    return executeSwap(client, operator.key, p.plan as SwapPlan);
  },
};
const execute = !flag("no-execute");
// x402 data purchases: testnet only, unless explicitly enabled for mainnet (and never in a dry run).
const buyEnabled = !dryRun && ids.dataUrl !== null && (network === "testnet" || process.env.AMBER_MAINNET_X402 === "true");

const file = stateFile(network);
const state = loadState(file, network);
if (topicId) {
  const last = await lastReceipt(mirrorBase(network), topicId, operator.evmAddress);
  if (last && state.prev !== last.receipt.content_sha256) {
    console.log(`resuming chain from topic seq ${last.sequence} (state had ${state.prev ?? "none"})`);
    state.prev = last.receipt.content_sha256;
  }
  // A pending WAIT that already has a follow-up receipt on the topic was settled
  // by an earlier run (even if the state file did not record it): drop it.
  // settledWaits reads the newest 100 messages; fine while a WAIT lives at most 30 min.
  const settled = await settledWaits(mirrorBase(network), topicId, operator.evmAddress);
  const before = state.pending.length;
  state.pending = state.pending.filter((p) => !settled.has(p.waitHash));
  if (state.pending.length !== before) {
    console.log(`dropped ${before - state.pending.length} pending WAIT(s) already settled on the topic`);
  }
}
const persist = () => {
  if (!dryRun) saveState(file, state);
};
persist();

const ticks = arg("ticks", 1);
const intervalS = arg("interval", cfg.loopIntervalSeconds);
console.log(
  `run: ${network}${dryRun ? " DRY RUN (nothing signed, submitted or published)" : ""}, rate ${usdPerHbar} USD/HBAR, ` +
    `run cap ${runCapUsd} USD, proposer ${proposer.name}, x402 ${buyEnabled ? "on" : "off"}, ${ticks} tick(s) every ${intervalS}s`,
);

let dryCount = 0;
const deps: TickDeps = {
  network,
  caip2: caip2(network),
  policy,
  router: ids.router,
  proposer,
  signer: operator.receiptSigner,
  labels,
  getPrice: () => fetchHbarUsd(),
  ...(vaultId ? { scheduleStatus: (id: string) => scheduleStatus(mirrorBase(network), id, Date.now()) } : {}),
  getBalanceTinybar: async () => {
    const res = await fetch(`${mirrorBase(network)}/api/v1/accounts/${vaultId ?? operator.accountId.toString()}`);
    const body = (await res.json()) as { balance?: { balance?: number } };
    return String(body.balance?.balance ?? 0);
  },
  priceSource: PRICE_SOURCE,
  ...(execute ? { executor } : {}),
  ...(buyEnabled
    ? {
        buyData: (gate: Parameters<NonNullable<TickDeps["buyData"]>>[0]) =>
          buyData(
            ids.dataUrl!,
            {
              accountId: operator.accountId.toString(),
              privateKeyHex: process.env.HEDERA_OPERATOR_KEY!,
              network: network === "mainnet" ? "hedera:mainnet" : "hedera:testnet",
              maxPerPaymentTinybar: policy.x402PerCallCapTinybar,
            },
            gate,
          ),
      }
    : {}),
  publish: async (doc) => {
    if (dryRun) {
      dryCount += 1;
      const d = doc.record.decision;
      console.log(`   [dry-run] receipt ${d.outcome} hash ${doc.content_sha256} | ${d.reason ?? ""}`);
      return { sequenceNumber: 0, consensusTimestamp: `dry-run-${dryCount}` };
    }
    return publishReceipt(client, topicId!, doc, operator.key);
  },
  now: () => Date.now(),
};
const onlyPending = flag("only-pending");
const show = (tag: string, r: { outcome: string; sequenceNumber: number; consensusTimestamp: string; reason: string }) =>
  console.log(
    dryRun
      ? `${tag} ${r.outcome} (dry run, not published) | ${r.reason}`
      : `${tag} ${r.outcome} seq ${r.sequenceNumber} ${hashscan(network, `transaction/${r.consensusTimestamp}`)} | ${r.reason}`,
  );

try {
  for (let k = 0; k < ticks; k++) {
    if (k > 0) await new Promise((r) => setTimeout(r, intervalS * 1000));
    try {
      // First settle pending WAITs (approved -> execute, rejected -> DENY, late -> EXPIRED).
      for (const r of await processPending(state, deps, approvalsDir(network))) show(`#${k + 1} pending:`, r);
      if (!onlyPending) {
        const r = await tick(state, deps);
        if (r.status === "published") {
          show(`#${k + 1}`, r);
          if (r.outcome === "WAIT" && !dryRun) {
            console.log(`   to approve: npm run -w @amber/agent approve -- ${network === "mainnet" ? "--mainnet " : ""}${r.receipt.content_sha256}`);
          }
        } else {
          console.log(`#${k + 1} ${r.status}`, r.status === "warming_up" ? `${r.samples}/${r.needed} samples` : r.error);
        }
      }
    } catch (e) {
      console.error(`#${k + 1} tick failed (state kept): ${(e as Error).message}`);
    } finally {
      // Always persist, including --only-pending runs: a skipped save once left an
      // approved WAIT pending and it was later published as EXPIRED (seq 35).
      persist();
    }
  }
} finally {
  client.close();
}
