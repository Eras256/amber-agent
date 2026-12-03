import { describe, expect, it } from "vitest";
import {
  assembleMessages,
  bytesToBase64,
  fetchTopicMessages,
  type FetchLike,
  type MirrorMessage,
} from "../src/mirror.js";
import { hashscanAccountUrl, hashscanMessageUrl, hashscanScheduleUrl, hashscanTransactionUrl, readConfig } from "../src/config.js";

const b64 = (s: string) => bytesToBase64(new TextEncoder().encode(s));

function msg(seq: number, text: string, extra: Partial<MirrorMessage> = {}): MirrorMessage {
  return {
    consensus_timestamp: `1700000000.${String(seq).padStart(9, "0")}`,
    message: b64(text),
    payer_account_id: "0.0.5005",
    sequence_number: seq,
    topic_id: "0.0.1001",
    ...extra,
  };
}

function chunked(firstSeq: number, bytes: Uint8Array, size: number, validStart: string): MirrorMessage[] {
  const total = Math.ceil(bytes.length / size);
  return Array.from({ length: total }, (_, k) => ({
    ...msg(firstSeq + k, ""),
    message: bytesToBase64(bytes.subarray(k * size, (k + 1) * size)),
    chunk_info: {
      initial_transaction_id: { account_id: "0.0.5005", nonce: 0, scheduled: false, transaction_valid_start: validStart },
      number: k + 1,
      total,
    },
  }));
}

const receiptLike = (n: number) =>
  JSON.stringify({
    version: "amber-decision-v1",
    content_sha256: "a".repeat(64),
    network: "eip155:296",
    record: { decision: { outcome: "DENY", reason: `r${n} ≥ cap` }, intent: { from: "0xabc", network: "eip155:296" } },
    agent: { alg: "eip191-secp256k1", key: "0xabc", signature: "0x", statement: "s" },
  });

describe("assembleMessages", () => {
  it("decodes a single-chunk message", () => {
    const { entries, incomplete } = assembleMessages([msg(1, receiptLike(1))]);
    expect(incomplete).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.receipt?.record.decision.reason).toBe("r1 ≥ cap");
    expect(entries[0]!.error).toBeNull();
  });

  it("joins chunks in number order, even when interleaved, and keeps the first sequence", () => {
    const bytes = new TextEncoder().encode(receiptLike(2));
    const parts = chunked(2, bytes, 40, "1700000000.000000001");
    const shuffled = [parts[2]!, msg(1, receiptLike(1)), ...parts.slice(3).reverse(), parts[0]!, parts[1]!];
    const { entries } = assembleMessages(shuffled);
    expect(entries.map((e) => e.sequence)).toEqual([1, 2]);
    expect(entries[1]!.chunks).toBe(parts.length);
    expect(entries[1]!.transactionId).toBe("0.0.5005@1700000000.000000001");
    expect(entries[1]!.receipt?.record.decision.reason).toBe("r2 ≥ cap");
  });

  it("decodes a UTF-8 character split across two chunks", () => {
    const bytes = new TextEncoder().encode(receiptLike(3));
    const at = bytes.indexOf(0xe2); // first byte of "≥"
    const parts = chunked(1, bytes, at + 1, "1700000000.000000002");
    expect(parts.length).toBeGreaterThan(1);
    expect(assembleMessages(parts).entries[0]!.receipt?.record.decision.reason).toBe("r3 ≥ cap");
  });

  it("reports a message whose chunks have not all arrived", () => {
    const parts = chunked(5, new TextEncoder().encode(receiptLike(4)), 50, "1700000000.000000003");
    const { entries, incomplete } = assembleMessages(parts.slice(0, -1));
    expect(entries).toEqual([]);
    expect(incomplete).toEqual([{ firstSequence: 5, have: parts.length - 1, total: parts.length }]);
  });

  it("keeps non-receipt messages as entries with an error", () => {
    const { entries } = assembleMessages([
      msg(1, "hello"),
      msg(2, '{"version":"x"}'),
      { ...msg(3, ""), message: "%%%" },
    ]);
    expect(entries.map((e) => e.error)).toEqual([
      "message is not JSON",
      "message is not a decision receipt",
      "message is not valid base64 / UTF-8",
    ]);
    expect(entries.every((e) => e.receipt === null)).toBe(true);
  });
});

describe("fetchTopicMessages", () => {
  const mirror = "https://testnet.mirrornode.hedera.com";

  function fakeFetch(pages: Record<string, unknown>, seen: string[]): FetchLike {
    return async (url) => {
      seen.push(url);
      const body = pages[url];
      return { ok: body !== undefined, status: body ? 200 : 404, json: async () => body };
    };
  }

  it("follows links.next until it is null", async () => {
    const first = `${mirror}/api/v1/topics/0.0.1001/messages?order=asc&limit=100`;
    const next = "/api/v1/topics/0.0.1001/messages?order=asc&limit=100&sequencenumber=gt:1";
    const seen: string[] = [];
    const out = await fetchTopicMessages(
      mirror,
      "0.0.1001",
      fakeFetch(
        {
          [first]: { messages: [msg(1, "a")], links: { next } },
          [mirror + next]: { messages: [msg(2, "b")], links: { next: null } },
        },
        seen,
      ),
    );
    expect(seen).toEqual([first, mirror + next]);
    expect(out.map((m) => m.sequence_number)).toEqual([1, 2]);
  });

  it("refuses a links.next that points at another host", async () => {
    const first = `${mirror}/api/v1/topics/0.0.1001/messages?order=asc&limit=100`;
    const fetchFn = fakeFetch({ [first]: { messages: [], links: { next: "https://evil.example/x" } } }, []);
    await expect(fetchTopicMessages(mirror, "0.0.1001", fetchFn)).rejects.toThrow(/leaves/);
  });

  it("throws on an HTTP error", async () => {
    await expect(fetchTopicMessages(mirror, "0.0.1001", fakeFetch({}, []))).rejects.toThrow(/HTTP 404/);
  });
});

describe("readConfig", () => {
  it("defaults to testnet with no topic", () => {
    expect(readConfig({})).toEqual({
      network: "testnet",
      mirror: "https://testnet.mirrornode.hedera.com",
      topicId: null,
      agentAccount: null,
    });
  });

  it("reads mainnet and ids", () => {
    const c = readConfig({ VITE_AMBER_NETWORK: "mainnet", VITE_AMBER_TOPIC_ID: "0.0.42", VITE_AMBER_AGENT_ACCOUNT: "0.0.7" });
    expect(c.mirror).toBe("https://mainnet-public.mirrornode.hedera.com");
    expect([c.topicId, c.agentAccount]).toEqual(["0.0.42", "0.0.7"]);
  });

  it("rejects a bad network or id", () => {
    expect(() => readConfig({ VITE_AMBER_NETWORK: "previewnet" })).toThrow(/testnet or mainnet/);
    expect(() => readConfig({ VITE_AMBER_TOPIC_ID: "42" })).toThrow(/0\.0\.12345/);
  });

  it("builds HashScan message links from the first chunk's consensus timestamp", () => {
    expect(hashscanMessageUrl("testnet", "1796329691.309030274")).toBe(
      "https://hashscan.io/testnet/transaction/1796329691.309030274",
    );
    expect(hashscanMessageUrl("mainnet", "1700000000.5")).toBe("https://hashscan.io/mainnet/transaction/1700000000.5");
    expect(() => hashscanMessageUrl("testnet", "../evil")).toThrow(/consensus timestamp/);
  });

  it("links a chunked message by its first chunk", () => {
    const parts = chunked(7, new TextEncoder().encode(receiptLike(7)), 60, "1700000000.000000007");
    const [entry] = assembleMessages([...parts].reverse()).entries;
    expect(entry!.sequence).toBe(7);
    expect(hashscanMessageUrl("testnet", entry!.consensusTimestamp)).toBe(
      `https://hashscan.io/testnet/transaction/${parts[0]!.consensus_timestamp}`,
    );
  });

  it("builds HashScan schedule links and rejects anything else", () => {
    expect(hashscanScheduleUrl("testnet", "0.0.11719430")).toBe("https://hashscan.io/testnet/schedule/0.0.11719430");
    expect(() => hashscanScheduleUrl("testnet", "0.0.1/../x")).toThrow(/schedule id/);
  });

  it("builds HashScan account links and rejects anything else", () => {
    expect(hashscanAccountUrl("testnet", "0.0.11716440")).toBe("https://hashscan.io/testnet/account/0.0.11716440");
    expect(() => hashscanAccountUrl("testnet", "javascript:alert(1)")).toThrow(/account id/);
  });

  it("links an x402 settlement transaction id", () => {
    // Both the raw and the %40 form open the transaction on HashScan (checked by hand).
    expect(hashscanTransactionUrl("testnet", "0.0.7162784@1796335325.702064488")).toBe(
      "https://hashscan.io/testnet/transaction/0.0.7162784%401796335325.702064488",
    );
  });

  it("builds HashScan transaction links", () => {
    expect(hashscanTransactionUrl("testnet", "0.0.5@1.2")).toBe("https://hashscan.io/testnet/transaction/0.0.5%401.2");
  });
});
