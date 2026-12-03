// Runs the decision loop on testnet and publishes a receipt for every decision.
// Usage: npm run -w @amber/agent loop -- [--ticks N] [--interval S] [--no-execute]
// ALLOWED swaps are built, signed and submitted on testnet (SIGNED receipt follows).
// Without Claude credentials, run it with AGENT_LLM_PROVIDER=scripted: the
// scripted proposer replays DEMO_SCRIPT and every receipt is labeled "scripted".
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

/** Testnet ids (SaucerSwap docs: V1 RouterV3 and SAUCE; Blocky402 testnet fee payer). */
const TESTNET_IDS = {
  router: "0.0.19264",
  swapOut: ["0.0.1183558"],
  x402FeePayers: ["0.0.7162784"],
  // oracle7.lien.eth, a third-party seller found in Blocky402's bazaar (payTo from its 402 and its root page)
  dataSellers: ["0.0.11716440"],
};
const DATA_URL = "https://oracle7-production.up.railway.app/quote/HBAR-USD";
const TESTNET_WHBAR = "0.0.15058"; // SaucerSwap docs: WHBAR token (testnet)
const SWAP_GAS = 250_000; // a testnet swap used 143,879 gas
const SLIPPAGE_BPS = 200;

/** Demo script: one proposal per tick, cycling (amounts are USD at the run's fixed rate). */
function demoScript(usdPerHbar: number): unknown[] {
  const tb = (usd: number) => String(Math.floor((usd / usdPerHbar) * 1e8));
  return [
    { action: "swap", tokenOut: "0.0.1183558", amountTinybar: tb(0.05), rationale: "Small test swap within limits." },
    { action: "swap", tokenOut: "0.0.1183558", amountTinybar: tb(0.15), rationale: "Larger swap: above the approval threshold." },
    { action: "swap", tokenOut: "0.0.666666", amountTinybar: tb(0.05), rationale: "Swap into a token outside the allowlist." },
    { action: "hold", tokenOut: null, amountTinybar: "0", rationale: "Signal too weak to act." },
    { action: "swap", tokenOut: "0.0.1183558", amountTinybar: "a lot", rationale: "Malformed amount on purpose." },
  ];
}

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
}

const network = "testnet";
loadSecrets(network);
const cfg = loadConfig({ ...process.env, AGENT_NETWORK: network });
if (cfg.network !== "testnet") throw new Error("this command runs on testnet only");
const topicId = process.env.AMBER_TOPIC_ID;
if (!topicId) throw new Error("AMBER_TOPIC_ID is not set");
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
const policy = buildPolicy(network, usdPerHbar, { ...TESTNET_IDS, approvers });
const scripted = cfg.llm.provider === "scripted";
const proposer = makeProposer(cfg.llm, scripted ? demoScript(usdPerHbar) : undefined);
const labels = [network, scripted ? "scripted" : `model:${cfg.llm.model}`];

// Builds exactly the swap the policy allowed (quote -> min out with slippage), then submits it.
const executor: Executor = {
  async plan(action) {
    const out = await quoteOut(mirrorBase(network), action.payTo, TESTNET_WHBAR, action.tokenOut, action.amountTinybar);
    const plan: SwapPlan = {
      routerId: action.payTo,
      whbarId: TESTNET_WHBAR,
      tokenOut: action.tokenOut,
      amountTinybar: action.amountTinybar,
      minOut: applySlippage(out, SLIPPAGE_BPS).toString(),
      recipient: operator.evmAddress,
      deadline: Math.floor(Date.now() / 1000) + Math.floor(policy.allowedTtlMs / 1000) + 60,
      gas: SWAP_GAS,
    };
    return { payloadHash: swapPayloadHash(plan), plan };
  },
  async execute(p) {
    return executeSwap(client, operator.key, p.plan as SwapPlan);
  },
};
const execute = !process.argv.includes("--no-execute");

const file = stateFile(network);
const state = loadState(file, network);
const last = await lastReceipt(mirrorBase(network), topicId, operator.evmAddress);
if (last && state.prev !== last.receipt.content_sha256) {
  console.log(`resuming chain from topic seq ${last.sequence} (state had ${state.prev ?? "none"})`);
  state.prev = last.receipt.content_sha256;
}
// A pending WAIT that already has a follow-up receipt on the topic was settled
// by an earlier run (even if the state file did not record it): drop it.
const settled = await settledWaits(mirrorBase(network), topicId, operator.evmAddress);
const before = state.pending.length;
state.pending = state.pending.filter((p) => !settled.has(p.waitHash));
if (state.pending.length !== before) {
  console.log(`dropped ${before - state.pending.length} pending WAIT(s) already settled on the topic`);
}
saveState(file, state);

const ticks = arg("ticks", 1);
const intervalS = arg("interval", cfg.loopIntervalSeconds);
console.log(`run: rate ${usdPerHbar} USD/HBAR, proposer ${proposer.name}, ${ticks} tick(s) every ${intervalS}s, state ${file}`);

const deps: TickDeps = {
  network,
  caip2: caip2(network),
  policy,
  router: TESTNET_IDS.router,
  proposer,
  signer: operator.receiptSigner,
  labels,
  getPrice: () => fetchHbarUsd(),
  getBalanceTinybar: async () => {
    const res = await fetch(`${mirrorBase(network)}/api/v1/accounts/${operator.accountId.toString()}`);
    const body = (await res.json()) as { balance?: { balance?: number } };
    return String(body.balance?.balance ?? 0);
  },
  priceSource: PRICE_SOURCE,
  ...(execute ? { executor } : {}),
  buyData: (gate) =>
    buyData(
      DATA_URL,
      {
        accountId: operator.accountId.toString(),
        privateKeyHex: process.env.HEDERA_OPERATOR_KEY!,
        network: "hedera:testnet",
        maxPerPaymentTinybar: policy.x402PerCallCapTinybar,
      },
      gate,
    ),
  publish: async (doc) => publishReceipt(client, topicId, doc, operator.key),
  now: () => Date.now(),
};
const onlyPending = process.argv.includes("--only-pending");
const show = (tag: string, r: { outcome: string; sequenceNumber: number; consensusTimestamp: string; reason: string }) =>
  console.log(`${tag} ${r.outcome} seq ${r.sequenceNumber} ${hashscan(network, `transaction/${r.consensusTimestamp}`)} | ${r.reason}`);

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
          if (r.outcome === "WAIT") console.log(`   to approve: npm run -w @amber/agent approve -- ${r.receipt.content_sha256}`);
        } else {
          console.log(`#${k + 1} ${r.status}`, r.status === "warming_up" ? `${r.samples}/${r.needed} samples` : r.error);
        }
      }
    } catch (e) {
      console.error(`#${k + 1} tick failed (state kept): ${(e as Error).message}`);
    } finally {
      // Always persist, including --only-pending runs: a skipped save once left an
      // approved WAIT pending and it was later published as EXPIRED (seq 35).
      saveState(file, state);
    }
  }
} finally {
  client.close();
}
