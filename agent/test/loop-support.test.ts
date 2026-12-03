import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Wallet } from "ethers";
import { describe, expect, it } from "vitest";
import { lastReceipt, settledWaits } from "../src/hcs/last-receipt.js";
import { addSample, emptyState, loadState, MAX_SAMPLES, saveState } from "../src/loop/state.js";
import { fetchHbarUsd, priceFromPool } from "../src/market/price.js";
import { buildReceipt, type DecisionRecord } from "../src/receipt/receipt.js";

describe("price from the USDC/HBAR pool", () => {
  const row = {
    contractId: "0.0.1462797",
    tokenReserveA: "195585305856",
    tokenReserveB: "385563542403804",
    tokenA: { symbol: "USDC", decimals: 6 },
    tokenB: { symbol: "HBAR", decimals: 8 },
  };
  it("divides the reserves with their decimals", () => {
    expect(priceFromPool(row)).toBeCloseTo(0.050727, 5);
  });
  it("finds the pool in the API response", async () => {
    expect(await fetchHbarUsd(async () => [{ ...row, contractId: "0.0.1" }, row])).toBeCloseTo(0.050727, 5);
    await expect(fetchHbarUsd(async () => [])).rejects.toThrow(/not found/);
  });
});

describe("loop state", () => {
  it("round-trips through a file and caps the samples", () => {
    const file = join(mkdtempSync(join(tmpdir(), "amber-")), "s", "testnet.json");
    expect(loadState(file, "testnet")).toEqual(emptyState("testnet"));
    const s = emptyState("testnet");
    for (let i = 0; i < MAX_SAMPLES + 5; i++) addSample(s, { t: i, price: 0.05 });
    s.prev = "ab".repeat(32);
    saveState(file, s);
    const back = loadState(file, "testnet");
    expect(back.samples).toHaveLength(MAX_SAMPLES);
    expect(back.samples[0]!.t).toBe(5);
    expect(back.prev).toBe(s.prev);
    expect(() => loadState(file, "mainnet")).toThrow(/not mainnet/);
    expect(JSON.parse(readFileSync(file, "utf8")).version).toBe(1);
  });
});

describe("lastReceipt (resume the chain from the mirror node)", () => {
  it("returns the newest valid receipt by this agent, reassembling chunks", async () => {
    const w = Wallet.createRandom();
    const rec = (n: string): DecisionRecord => ({
      decision: { outcome: "HOLD", reason: n },
      intent: {
        amount: "0", asset: "HBAR", contextHash: "c".repeat(64), decimals: 8, from: w.address,
        method: "none", network: "eip155:296", nonce: n, payloadHash: "p".repeat(64), resource: "none", to: "none",
      },
    });
    const older = await buildReceipt(rec("1"), w);
    const newer = await buildReceipt(rec("2"), w);
    const bytes = Buffer.from(JSON.stringify(newer));
    const half = Math.floor(bytes.length / 2);
    const txid = { account_id: "0.0.1", transaction_valid_start: "1.0" };
    const page = {
      messages: [
        { sequence_number: 4, message: "bm90IGEgcmVjZWlwdA==" }, // not a receipt: skipped
        { sequence_number: 3, message: bytes.subarray(half).toString("base64"), chunk_info: { initial_transaction_id: txid, number: 2, total: 2 } },
        { sequence_number: 2, message: bytes.subarray(0, half).toString("base64"), chunk_info: { initial_transaction_id: txid, number: 1, total: 2 } },
        { sequence_number: 1, message: Buffer.from(JSON.stringify(older)).toString("base64") },
      ],
    };
    const found = await lastReceipt("https://mirror", "0.0.5", w.address, async () => page);
    expect(found?.sequence).toBe(2);
    expect(found?.receipt.content_sha256).toBe(newer.content_sha256);
    expect(await lastReceipt("https://mirror", "0.0.5", Wallet.createRandom().address, async () => page)).toBeNull();
  });
});

describe("settledWaits (a stale state file must not re-settle a WAIT)", () => {
  it("returns the WAIT hashes that already have a follow-up by this agent", async () => {
    const w = Wallet.createRandom();
    const intent = {
      amount: "1", asset: "HBAR", contextHash: "c".repeat(64), decimals: 8, from: w.address,
      method: "swapExactETHForTokens", network: "eip155:296", nonce: "1", payloadHash: "p".repeat(64),
      resource: "0.0.1183558", to: "0.0.19264",
    };
    const wait = await buildReceipt({ decision: { outcome: "WAIT" }, intent }, w);
    const followUp = await buildReceipt(
      { decision: { outcome: "SIGNED" }, intent, purpose: { note: "follow-up to a WAIT", ref: wait.content_sha256 } },
      w,
    );
    const otherWait = await buildReceipt({ decision: { outcome: "WAIT" }, intent: { ...intent, nonce: "2" } }, w);
    const row = (seq: number, doc: object) => ({ sequence_number: seq, message: Buffer.from(JSON.stringify(doc)).toString("base64") });
    const page = { messages: [row(3, otherWait), row(2, followUp), row(1, wait)] };
    const settled = await settledWaits("https://mirror", "0.0.5", w.address, async () => page);
    expect([...settled]).toEqual([wait.content_sha256]);
    expect(settled.has(otherWait.content_sha256)).toBe(false);
  });
});
