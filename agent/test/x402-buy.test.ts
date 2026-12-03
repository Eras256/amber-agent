import { describe, expect, it, vi } from "vitest";
import { Wallet } from "ethers";
import { buyData, type Payer } from "../src/x402/buy.js";

const payer: Payer = {
  accountId: "0.0.11718367",
  privateKeyHex: Wallet.createRandom().privateKey,
  network: "hedera:testnet",
  maxPerPaymentTinybar: "20000000",
};
const required = {
  x402Version: 2,
  error: "Payment required",
  resource: { url: "https://seller/quote/HBAR-USD", description: "price", mimeType: "application/json" },
  accepts: [
    {
      scheme: "exact",
      network: "hedera:testnet",
      amount: "1000000",
      asset: "0.0.0",
      payTo: "0.0.11716440",
      maxTimeoutSeconds: 120,
      extra: { feePayer: "0.0.7162784" },
    },
  ],
};
const res402 = () =>
  new Response(JSON.stringify({}), {
    status: 402,
    headers: { "payment-required": Buffer.from(JSON.stringify(required)).toString("base64") },
  });

describe("buyData", () => {
  it("passes the real price, fee payer and payee to the policy, and never pays when it refuses", async () => {
    const fetchFn = vi.fn(async () => res402());
    const gate = vi.fn(() => ({ outcome: "DENY", rule: "allowDataSellers", reason: "data seller 0.0.11716440 is not allowed" }));
    const r = await buyData("https://seller/quote/HBAR-USD", payer, gate, fetchFn);
    expect(gate).toHaveBeenCalledWith({
      kind: "x402",
      feePayer: "0.0.7162784",
      payTo: "0.0.11716440",
      amountTinybar: "1000000",
      resource: "https://seller/quote/HBAR-USD",
    });
    expect(r).toMatchObject({ status: "refused", costTinybar: "0", rule: "allowDataSellers" });
    expect(fetchFn).toHaveBeenCalledTimes(1); // no paid retry
  });

  it("returns free data without touching the policy", async () => {
    const gate = vi.fn();
    const r = await buyData("https://seller/x", payer, gate, async () => new Response(JSON.stringify({ price: 1 }), { status: 200 }));
    expect(r).toEqual({ status: "free", data: { price: 1 }, source: "https://seller/x" });
    expect(gate).not.toHaveBeenCalled();
  });

  it("reports an unreachable seller or an unexpected status as failed", async () => {
    const down = await buyData("https://seller/x", payer, vi.fn(), async () => { throw new Error("ECONNREFUSED"); });
    expect(down).toMatchObject({ status: "failed", reason: expect.stringMatching(/unreachable/) });
    const err = await buyData("https://seller/x", payer, vi.fn(), async () => new Response("", { status: 500 }));
    expect(err).toMatchObject({ status: "failed", reason: "seller returned HTTP 500" });
  });
});
