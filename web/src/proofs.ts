// Every on-chain claim the project makes, with the public record that proves
// it. The page re-checks each one against the mirror node in the visitor's
// browser, so a claim that stops being true shows as "could not confirm".
// The fixed rows are entities created during the hackathon; the rows built
// from the topic (model swaps) are read from the receipts themselves.

import type { DecisionReceipt } from "../../agent/src/receipt/receipt.js";
import type { Network } from "./config.js";
import type { Entry } from "./mirror.js";

export type Proof = {
  network: Network;
  claim: string;
  /** What to look for in the mirror node JSON. */
  lookFor: string;
  /** Public mirror node JSON: no account, no JavaScript needed. */
  mirror: string;
  /** HashScan page, when it has one for this entity. */
  explorer: string | null;
  /** Receipts on the topic this proof relates to, if any. */
  receipts?: number[];
  /** Returns a short confirmation when the JSON shows the claim, or null when it does not. */
  check: (json: unknown) => string | null;
};

/** Amber's mainnet receipts topic and agent account. */
export const MAINNET = { topic: "0.0.10977539", agent: "0.0.10977533", vault: "0.0.10977540" } as const;

export const MIRROR_API: Record<Network, string> = {
  testnet: "https://testnet.mirrornode.hedera.com/api/v1",
  mainnet: "https://mainnet-public.mirrornode.hedera.com/api/v1",
};

// The agent's ECDSA key, as the mirror node prints it (compressed secp256k1).
const AGENT_KEY_PREFIX = "035782e4";
// A protobuf ThresholdKey with threshold 2 starts with these bytes.
const THRESHOLD_2 = "2a4e0802";
const SAUCE_MAINNET = "0.0.731861";

/** "0.0.5@1796.42" -> "0.0.5-1796-42", the form the mirror node's /transactions/{id} takes. */
export function mirrorTxId(transactionId: string): string {
  const [payer, valid] = transactionId.split("@");
  if (!payer || !valid) return transactionId;
  return `${payer}-${valid.replace(".", "-")}`;
}

type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj => (x && typeof x === "object" ? (x as Obj) : {});
const firstTx = (j: unknown): Obj => obj((obj(j).transactions as unknown[] | undefined)?.[0]);
const keyHex = (j: unknown): string => String(obj(obj(j).key).key ?? "");

function txCheck(expectName: string, extra?: (tx: Obj) => boolean) {
  return (j: unknown): string | null => {
    const tx = firstTx(j);
    if (tx.name !== expectName || tx.result !== "SUCCESS") return null;
    if (extra && !extra(tx)) return null;
    return `${expectName}, SUCCESS${tx.scheduled === true ? ", scheduled" : ""}`;
  };
}

function hashscan(network: Network, kind: string, id: string): string {
  return `https://hashscan.io/${network}/${kind}/${encodeURIComponent(id)}`;
}

const T = MIRROR_API.testnet;
const M = MIRROR_API.mainnet;

export const FIXED_PROOFS: Proof[] = [
  {
    network: "mainnet",
    claim: "On mainnet, Claude's first swap ran only when a human co-signed it, 39 seconds after it was proposed",
    lookFor: "schedule 0.0.10979264: two signatures; executed_timestamp 1 ns after the second (the human's ScheduleSign)",
    mirror: `${M}/schedules/0.0.10979264`,
    explorer: hashscan("mainnet", "schedule", "0.0.10979264"),
    receipts: [19, 22],
    check: (j) => {
      const o = obj(j);
      const sigs = (o.signatures as unknown[] | undefined) ?? [];
      return sigs.length === 2 && o.executed_timestamp ? "2 signatures, executed" : null;
    },
  },
  {
    network: "testnet",
    claim: "Claude's swap ran only when a human co-signed, 2.5 minutes after it was proposed",
    lookFor: "schedule 0.0.11759639: two signatures; executed_timestamp 1 ns after the second (the human's ScheduleSign)",
    mirror: `${T}/schedules/0.0.11759639`,
    explorer: hashscan("testnet", "schedule", "0.0.11759639"),
    receipts: [122, 125],
    check: (j) => {
      const o = obj(j);
      const sigs = (o.signatures as unknown[] | undefined) ?? [];
      return sigs.length === 2 && o.executed_timestamp ? "2 signatures, executed" : null;
    },
  },
  {
    network: "testnet",
    claim: "That vault's key is 2 of 2: the agent and the human approver",
    lookFor: "key starts 2a4e0802 (threshold 2) and ends with the approver's key (...c2d3e33a9548efa33b8c)",
    mirror: `${T}/accounts/0.0.11759529`,
    explorer: hashscan("testnet", "account", "0.0.11759529"),
    check: (j) => (keyHex(j).startsWith(THRESHOLD_2) && keyHex(j).endsWith("c2d3e33a9548efa33b8c") ? "threshold key, 2 of 2, human key included" : null),
  },
  {
    network: "testnet",
    claim: "The receipts topic cannot be edited or deleted, and only the agent can write to it",
    lookFor: "admin_key is null; submit_key is the agent's key (035782e4...)",
    mirror: `${T}/topics/0.0.11718389`,
    explorer: hashscan("testnet", "topic", "0.0.11718389"),
    check: (j) => {
      const o = obj(j);
      const submit = String(obj(o.submit_key).key ?? "");
      return o.admin_key === null && submit.startsWith(AGENT_KEY_PREFIX) ? "no admin key, agent-only submit key" : null;
    },
  },
  {
    network: "testnet",
    claim: "The vault needs 2 of 2 signatures: the agent's key alone cannot move it",
    lookFor: "key starts 2a4e0802 (a threshold key, threshold 2)",
    mirror: `${T}/accounts/0.0.11740689`,
    explorer: hashscan("testnet", "account", "0.0.11740689"),
    check: (j) => (keyHex(j).startsWith(THRESHOLD_2) ? "threshold key, 2 of 2" : null),
  },
  {
    network: "testnet",
    claim: "A swap the agent scheduled ran only when the human approver signed",
    lookFor: "two signatures; executed_timestamp is 1 ns after the second (the approver's ScheduleSign)",
    mirror: `${T}/schedules/0.0.11740724`,
    explorer: hashscan("testnet", "schedule", "0.0.11740724"),
    check: (j) => {
      const o = obj(j);
      const sigs = (o.signatures as unknown[] | undefined) ?? [];
      return sigs.length === 2 && o.executed_timestamp ? "2 signatures, executed" : null;
    },
  },
  {
    network: "testnet",
    claim: "That scheduled swap succeeded and paid out of the vault",
    lookFor: "CONTRACTCALL, SUCCESS, scheduled: true",
    mirror: `${T}/transactions/0.0.11718367-1796450525-907412593?scheduled=true`,
    explorer: hashscan("testnet", "transaction", "1796450530.944761007"),
    check: txCheck("CONTRACTCALL", (tx) => tx.scheduled === true),
  },
  {
    network: "testnet",
    claim: "Same flow again with the real commands, on a second vault",
    lookFor: "two signatures and an executed_timestamp",
    mirror: `${T}/schedules/0.0.11741343`,
    explorer: hashscan("testnet", "schedule", "0.0.11741343"),
    check: (j) => {
      const o = obj(j);
      const sigs = (o.signatures as unknown[] | undefined) ?? [];
      return sigs.length === 2 && o.executed_timestamp ? "2 signatures, executed" : null;
    },
  },
  {
    network: "testnet",
    claim: "A refusal is on the record: the policy denied a token that is not on its allowlist (a scripted proposal, labeled as such)",
    lookFor: "message #9 on the testnet topic; the decoded receipt says DENY, allowSwapOut",
    mirror: `${T}/topics/0.0.11718389/messages/9`,
    explorer: null,
    receipts: [9, 21],
    check: (j) => (obj(j).sequence_number === 9 && obj(j).payer_account_id === "0.0.11718367" ? "message #9, paid by the agent" : null),
  },
  {
    network: "testnet",
    claim: "A real swap through SaucerSwap after the policy said ALLOWED",
    lookFor: "CONTRACTCALL, SUCCESS",
    mirror: `${T}/transactions/0.0.11718367-1796334250-409489468`,
    explorer: hashscan("testnet", "transaction", "1796334253.947785537"),
    receipts: [17, 19],
    check: txCheck("CONTRACTCALL"),
  },
  {
    network: "testnet",
    claim: "A paid x402 data call to a seller that is not ours",
    lookFor: "1,000,000 tinybar from the agent 0.0.11718367 to the seller 0.0.11716440",
    mirror: `${T}/transactions/0.0.7162784-1796336234-796925415`,
    explorer: hashscan("testnet", "transaction", "1796336241.077402907"),
    receipts: [37, 39],
    check: txCheck("CRYPTOTRANSFER", (tx) =>
      ((tx.transfers as unknown[] | undefined) ?? []).some((t) => obj(t).account === "0.0.11716440" && obj(t).amount === 1000000),
    ),
  },
  {
    network: "mainnet",
    claim: "Decisions by Claude Opus 5.5 on mainnet, written as signed receipts by the mainnet agent",
    lookFor: "messages on topic 0.0.10977539, each paid by 0.0.10977533 (payer_account_id)",
    mirror: `${M}/topics/0.0.10977539/messages?limit=100`,
    explorer: hashscan("mainnet", "topic", "0.0.10977539"),
    check: (j) => {
      const ms = ((obj(j).messages as unknown[] | undefined) ?? []).map(obj);
      if (!ms.length || !ms.every((m) => m.payer_account_id === "0.0.10977533")) return null;
      return `${ms.length} HCS messages, all paid by the mainnet agent`;
    },
  },
  {
    network: "mainnet",
    claim: "Mainnet vault: 2 of 2, holding SAUCE associated by co-signature",
    lookFor: "key starts 2a4e0802; balance.tokens includes 0.0.731861 (SAUCE)",
    mirror: `${M}/accounts/0.0.10977540`,
    explorer: hashscan("mainnet", "account", "0.0.10977540"),
    check: (j) => {
      const tokens = ((obj(obj(j).balance).tokens as unknown[] | undefined) ?? []).map((t) => obj(t).token_id);
      return keyHex(j).startsWith(THRESHOLD_2) && tokens.includes(SAUCE_MAINNET) ? "threshold key, SAUCE associated" : null;
    },
  },
  {
    network: "mainnet",
    claim: "The mainnet token association was co-signed by the vault's two keys",
    lookFor: "TOKENASSOCIATE, SUCCESS",
    mirror: `${M}/transactions/0.0.10977533-1796494415-453848000`,
    explorer: hashscan("mainnet", "transaction", "1796494473.502894416"),
    check: txCheck("TOKENASSOCIATE"),
  },
  {
    network: "mainnet",
    claim: "Mainnet receipts topic, no admin key; its first receipts are decisions by Claude Opus 5.5",
    lookFor: "admin_key is null; the messages are signed receipts labeled model:claude-opus-5-5",
    mirror: `${M}/topics/0.0.10977539`,
    explorer: hashscan("mainnet", "topic", "0.0.10977539"),
    check: (j) => (obj(j).admin_key === null && obj(j).topic_id === "0.0.10977539" ? "no admin key" : null),
  },
];

const isModel = (r: DecisionReceipt) => (r.record.labels ?? []).some((l) => l.startsWith("model:"));

/** One proof per swap the model proposed and the agent executed, read from the SIGNED receipts. */
export function modelSwapProofs(entries: Entry[], network: Network): Proof[] {
  const out: Proof[] = [];
  let lastAllowed: number | null = null;
  const waitBySchedule = new Map<string, number>();
  for (const e of entries) {
    const r = e.receipt;
    if (!r || !isModel(r)) continue;
    const outcome = r.record.decision.outcome;
    const exec = r.record.execution;
    if (outcome === "ALLOWED") lastAllowed = e.sequence;
    if (outcome === "WAIT" && exec?.scheduleId) waitBySchedule.set(exec.scheduleId, e.sequence);
    const tx = exec?.transactionId;
    if (outcome !== "SIGNED" || !tx) continue;
    if (exec?.scheduleId) {
      // Vault mode: the swap was scheduled at the WAIT and run by the network after the human's ScheduleSign.
      const wait = waitBySchedule.get(exec.scheduleId);
      out.push({
        network,
        claim: "A swap Claude Opus 5.5 proposed, held in the 2-of-2 vault, approved by a human and executed by Hedera",
        lookFor: "CONTRACTCALL, SUCCESS, scheduled: true",
        mirror: `${MIRROR_API[network]}/transactions/${mirrorTxId(tx)}?scheduled=true`,
        explorer: exec.consensusTimestamp ? hashscan(network, "transaction", exec.consensusTimestamp) : null,
        receipts: wait !== undefined ? [wait, e.sequence] : [e.sequence],
        check: txCheck("CONTRACTCALL", (t) => t.scheduled === true),
      });
      continue;
    }
    out.push({
      network,
      claim: `A swap Claude Opus 5.5 proposed on its own, allowed by the policy and executed`,
      lookFor: "CONTRACTCALL, SUCCESS",
      mirror: `${MIRROR_API[network]}/transactions/${mirrorTxId(tx)}`,
      explorer: hashscan(network, "transaction", tx),
      receipts: lastAllowed !== null ? [lastAllowed, e.sequence] : [e.sequence],
      check: txCheck("CONTRACTCALL"),
    });
  }
  // Newest first: the latest proofs are the strongest.
  return out.reverse();
}

/** Runs one proof's check against the live mirror node. */
export async function runProof(p: Proof, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(p.mirror, { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    return p.check(await res.json());
  } catch {
    return null;
  }
}
