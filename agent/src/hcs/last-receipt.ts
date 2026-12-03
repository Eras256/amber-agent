import { type DecisionReceipt, verifyReceipt } from "../receipt/receipt.js";

/**
 * Finds the newest complete, valid receipt on the topic, so a restarted loop
 * continues the hash chain (prev) instead of starting a new one.
 */
type Row = {
  sequence_number: number;
  message: string;
  chunk_info?: { initial_transaction_id?: unknown; number?: number; total?: number } | null;
};

export type FetchJson = (url: string) => Promise<unknown>;

export async function lastReceipt(
  mirrorBase: string,
  topicId: string,
  agentEvmAddress: string,
  fetchJson: FetchJson = async (u) => (await fetch(u, { signal: AbortSignal.timeout(15_000) })).json(),
): Promise<{ sequence: number; receipt: DecisionReceipt } | null> {
  const url = `${mirrorBase}/api/v1/topics/${encodeURIComponent(topicId)}/messages?order=desc&limit=50`;
  const page = (await fetchJson(url)) as { messages?: Row[] };
  const rows = page.messages ?? [];
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const key = r.chunk_info?.initial_transaction_id
      ? JSON.stringify(r.chunk_info.initial_transaction_id)
      : `seq:${r.sequence_number}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const candidates = [...groups.values()]
    .filter((g) => g.length === (g[0]!.chunk_info?.total ?? 1))
    .map((g) => g.sort((a, b) => (a.chunk_info?.number ?? 1) - (b.chunk_info?.number ?? 1)))
    .sort((a, b) => b[0]!.sequence_number - a[0]!.sequence_number);
  for (const g of candidates) {
    try {
      const json = Buffer.concat(g.map((r) => Buffer.from(r.message, "base64"))).toString("utf8");
      const doc = JSON.parse(json) as DecisionReceipt;
      if (!verifyReceipt(doc).ok) continue;
      if (doc.agent.key.toLowerCase() !== agentEvmAddress.toLowerCase()) continue;
      return { sequence: g[0]!.sequence_number, receipt: doc };
    } catch {
      continue;
    }
  }
  return null;
}
