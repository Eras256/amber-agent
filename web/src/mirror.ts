// Reads decision receipts from an HCS topic through the mirror node REST API.
// No backend: the browser talks to the public mirror node directly.

import type { DecisionReceipt } from "../../agent/src/receipt/receipt.js";

export type ChunkInfo = {
  initial_transaction_id: {
    account_id: string;
    nonce?: number;
    scheduled?: boolean;
    transaction_valid_start: string;
  };
  number: number;
  total: number;
};

/** One row of GET /api/v1/topics/{id}/messages (fields the page uses). */
export type MirrorMessage = {
  consensus_timestamp: string;
  message: string; // base64
  payer_account_id: string;
  sequence_number: number;
  topic_id: string;
  chunk_info?: ChunkInfo | null;
};

type MirrorPage = { messages?: MirrorMessage[]; links?: { next?: string | null } };

export type FetchLike = (url: string) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** Every message of the topic in consensus order, following links.next. */
export async function fetchTopicMessages(
  mirror: string,
  topicId: string,
  fetchFn: FetchLike = (url) => fetch(url),
  maxPages = 1000,
): Promise<MirrorMessage[]> {
  const origin = new URL(mirror).origin;
  let url: string | null =
    `${origin}/api/v1/topics/${encodeURIComponent(topicId)}/messages?order=asc&limit=100`;
  const out: MirrorMessage[] = [];
  for (let page = 0; url; page++) {
    if (page >= maxPages) throw new Error(`mirror node: stopped after ${maxPages} pages`);
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`mirror node answered HTTP ${res.status} for ${url}`);
    const body = (await res.json()) as MirrorPage;
    out.push(...(body.messages ?? []));
    const next = body.links?.next;
    if (!next) break;
    const nextUrl = new URL(next, origin);
    // links.next is relative; never follow it to another host.
    if (nextUrl.origin !== origin) throw new Error(`mirror node: links.next leaves ${origin}`);
    url = nextUrl.toString();
  }
  return out;
}

/** A whole HCS message (one or more chunks) and the receipt it carries, if any. */
export type Entry = {
  /** sequence_number of the first chunk. */
  sequence: number;
  consensusTimestamp: string;
  payer: string;
  /** Transaction id of the first chunk (0.0.x@s.n), when the mirror gives chunk info. */
  transactionId: string | null;
  chunks: number;
  text: string | null;
  receipt: DecisionReceipt | null;
  /** Why this message is not a usable receipt (decode, JSON or shape problem). */
  error: string | null;
};

export type IncompleteMessage = { firstSequence: number; have: number; total: number };

export type Assembled = { entries: Entry[]; incomplete: IncompleteMessage[] };

/** Joins chunks, decodes base64 -> UTF-8 -> JSON, and sorts by sequence number. */
export function assembleMessages(messages: MirrorMessage[]): Assembled {
  const groups = new Map<string, MirrorMessage[]>();
  const entries: Entry[] = [];

  for (const m of messages) {
    const c = m.chunk_info;
    if (!c || c.total <= 1) {
      entries.push(toEntry([m]));
      continue;
    }
    const t = c.initial_transaction_id;
    const key = `${t.account_id}@${t.transaction_valid_start}#${t.nonce ?? 0}#${t.scheduled ?? false}`;
    const list = groups.get(key);
    if (list) list.push(m);
    else groups.set(key, [m]);
  }

  const incomplete: IncompleteMessage[] = [];
  for (const group of groups.values()) {
    const total = group[0]!.chunk_info!.total;
    // One chunk per number; a resubmitted chunk keeps the earliest copy.
    const byNumber = new Map<number, MirrorMessage>();
    for (const m of [...group].sort((a, b) => a.sequence_number - b.sequence_number)) {
      const n = m.chunk_info!.number;
      if (!byNumber.has(n)) byNumber.set(n, m);
    }
    const ordered: MirrorMessage[] = [];
    for (let n = 1; n <= total; n++) {
      const m = byNumber.get(n);
      if (m) ordered.push(m);
    }
    if (ordered.length < total) {
      const firstSequence = Math.min(...group.map((m) => m.sequence_number));
      incomplete.push({ firstSequence, have: ordered.length, total });
    } else {
      entries.push(toEntry(ordered));
    }
  }

  entries.sort((a, b) => a.sequence - b.sequence);
  incomplete.sort((a, b) => a.firstSequence - b.firstSequence);
  return { entries, incomplete };
}

function toEntry(chunks: MirrorMessage[]): Entry {
  const first = chunks[0]!;
  const t = first.chunk_info?.initial_transaction_id;
  const entry: Entry = {
    sequence: first.sequence_number,
    consensusTimestamp: first.consensus_timestamp,
    payer: first.payer_account_id,
    transactionId: t ? `${t.account_id}@${t.transaction_valid_start}` : null,
    chunks: chunks.length,
    text: null,
    receipt: null,
    error: null,
  };
  if (chunks.some((c) => c.payer_account_id !== first.payer_account_id)) {
    entry.error = "chunks were paid by different accounts";
    return entry;
  }
  try {
    // Join bytes before decoding: a UTF-8 character can be split across chunks.
    entry.text = new TextDecoder("utf-8", { fatal: true }).decode(
      concat(chunks.map((c) => base64ToBytes(c.message))),
    );
  } catch {
    entry.error = "message is not valid base64 / UTF-8";
    return entry;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(entry.text);
  } catch {
    entry.error = "message is not JSON";
    return entry;
  }
  if (!isReceiptShape(parsed)) {
    entry.error = "message is not a decision receipt";
    return entry;
  }
  entry.receipt = parsed;
  return entry;
}

/** Enough structure for verifyReceipt to run without throwing; it checks the rest. */
export function isReceiptShape(x: unknown): x is DecisionReceipt {
  if (!isObject(x) || !isObject(x.record) || !isObject(x.agent)) return false;
  const { record, agent } = x;
  return (
    typeof x.version === "string" &&
    typeof x.content_sha256 === "string" &&
    typeof x.network === "string" &&
    isObject(record.decision) &&
    typeof record.decision.outcome === "string" &&
    isObject(record.intent) &&
    typeof record.intent.from === "string" &&
    typeof record.intent.network === "string" &&
    typeof agent.alg === "string" &&
    typeof agent.key === "string" &&
    typeof agent.signature === "string" &&
    typeof agent.statement === "string"
  );
}

function isObject(x: unknown): x is Record<string, any> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
