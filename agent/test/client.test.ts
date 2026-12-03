import { Wallet } from "ethers";
import { describe, expect, it } from "vitest";
import { caip2, hashscan, operatorFromEnv } from "../src/hedera/client.js";

describe("hedera client helpers", () => {
  it("maps networks to CAIP-2 ids", () => {
    expect(caip2("testnet")).toBe("eip155:296");
    expect(caip2("mainnet")).toBe("eip155:295");
  });

  it("derives the same EVM address as the ethers signer used for receipts", () => {
    const w = Wallet.createRandom();
    const op = operatorFromEnv({ HEDERA_OPERATOR_ID: "0.0.1234", HEDERA_OPERATOR_KEY: w.privateKey });
    expect(op.evmAddress.toLowerCase()).toBe(w.address.toLowerCase());
    expect(op.accountId.toString()).toBe("0.0.1234");
    expect(op.receiptSigner.address).toBe(w.address);
  });

  it("accepts the key with or without 0x and signs with the same address", () => {
    const w = Wallet.createRandom();
    const bare = operatorFromEnv({ HEDERA_OPERATOR_ID: "0.0.1", HEDERA_OPERATOR_KEY: w.privateKey.slice(2) });
    const prefixed = operatorFromEnv({ HEDERA_OPERATOR_ID: "0.0.1", HEDERA_OPERATOR_KEY: w.privateKey });
    expect(bare.receiptSigner.address).toBe(w.address);
    expect(prefixed.receiptSigner.address).toBe(w.address);
    expect(bare.evmAddress).toBe(prefixed.evmAddress);
  });

  it("requires the operator id and key", () => {
    expect(() => operatorFromEnv({})).toThrow(/HEDERA_OPERATOR_ID/);
  });

  it("builds hashscan links", () => {
    expect(hashscan("testnet", "topic/0.0.5")).toBe("https://hashscan.io/testnet/topic/0.0.5");
  });
});
