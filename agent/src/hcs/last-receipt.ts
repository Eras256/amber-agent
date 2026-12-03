import { type DecisionReceipt, verifyReceipt } from "../receipt/receipt.js";

/**
 * Reads recent receipts from the topic (mirror node), reassembling chunks and
 * keeping only valid receipts signed by this agent, newest first.
 */
type Row = {
  sequence_number: number;
  message: string;
  chunk_info?: { initial_transaction_id?: unknown; number?: number; total?: number } | null;
};

export type FetchJson = (url: string) => Promise<unknown>;
const defaultFetch: FetchJson = async (u) => (await fetch(u, { signal: AbortSignal.timeout(15_000) })).json();

export async function recentReceipts(
  mirrorBase: string,
  topicId: string,
  agentEvmAddress: string,
  fetchJson: FetchJson = defaultFetch,
  limit = 100,
): Promise<{ sequence: number; receipt: DecisionReceipt }[]> {
  const url = `${mirrorBase}/api/v1/topics/${encodeURIComponent(topicId)}/messages?order=desc&limit=${limit}`;
  const page = (await fetchJson(url)) as { messages?: Row[] };
  const groups = new Map<string, Row[]>();
  for (const r of page.messages ?? []) {
    const key = r.chunk_info?.initial_transaction_id
      ? JSON.stringify(r.chunk_info.initial_transaction_id)
      : `seq:${r.sequence_number}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: { sequence: number; receipt: DecisionReceipt }[] = [];
  const complete = [...groups.values()]
    .filter((g) => g.length === (g[0]!.chunk_info?.total ?? 1))
    .map((g) => g.sort((a, b) => (a.chunk_info?.number ?? 1) - (b.chunk_info?.number ?? 1)))
    .sort((a, b) => b[0]!.sequence_number - a[0]!.sequence_number);
  for (const g of complete) {
    try {
      const json = Buffer.concat(g.map((r) => Buffer.from(r.message, "base64"))).toString("utf8");
      const doc = JSON.parse(json) as DecisionReceipt;
      if (!verifyReceipt(doc).ok) continue;
      if (doc.agent.key.toLowerCase() !== agentEvmAddress.toLowerCase()) continue;
      out.push({ sequence: g[0]!.sequence_number, receipt: doc });
    } catch {
      continue;
    }
  }
  return out;
}

/** The newest valid receipt by this agent, so a restart continues the hash chain. */
export async function lastReceipt(
  mirrorBase: string,
  topicId: string,
  agentEvmAddress: string,
  fetchJson: FetchJson = defaultFetch,
): Promise<{ sequence: number; receipt: DecisionReceipt } | null> {
  return (await recentReceipts(mirrorBase, topicId, agentEvmAddress, fetchJson, 50))[0] ?? null;
}

/**
 * Hashes of WAIT receipts that already have a follow-up on the topic
 * (approved, denied or expired). Follow-ups carry purpose.ref = the WAIT hash.
 */
export async function settledWaits(
  mirrorBase: string,
  topicId: string,
  agentEvmAddress: string,
  fetchJson: FetchJson = defaultFetch,
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const { receipt } of await recentReceipts(mirrorBase, topicId, agentEvmAddress, fetchJson)) {
    const ref = receipt.record.purpose?.ref;
    if (receipt.record.decision.outcome !== "WAIT" && ref && /^[0-9a-f]{64}$/.test(ref)) out.add(ref);
  }
  return out;
}
