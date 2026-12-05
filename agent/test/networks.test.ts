import { describe, expect, it } from "vitest";
import { requireNetwork } from "../src/cli/network-flag.js";
import { assertMainnetVault, MAINNET_RUN_CAP_CEILING_USD, mainnetRunCapUsd, NETWORK_IDS } from "../src/networks.js";

describe("mainnet runs only in vault mode", () => {
  it("refuses mainnet without a vault, except in a dry run; testnet is unaffected", () => {
    expect(() => assertMainnetVault("mainnet", null, false)).toThrow(/mainnet runs only in vault mode/);
    expect(() => assertMainnetVault("mainnet", null, true)).not.toThrow();
    expect(() => assertMainnetVault("mainnet", "0.0.123", false)).not.toThrow();
    expect(() => assertMainnetVault("testnet", null, false)).not.toThrow();
  });
});
import { buildPolicy, evaluate, usdToTinybar } from "../src/policy/policy.js";

describe("network ids", () => {
  it("uses the SaucerSwap V1 RouterV3, WHBAR and SAUCE ids from the docs for each network", () => {
    expect(NETWORK_IDS.testnet).toMatchObject({ router: "0.0.19264", whbar: "0.0.15058", swapOut: ["0.0.1183558"] });
    expect(NETWORK_IDS.mainnet).toMatchObject({ router: "0.0.3045981", whbar: "0.0.1456986", swapOut: ["0.0.731861"] });
  });
  it("has no data seller on mainnet, so x402 purchases there are refused by the policy", () => {
    expect(NETWORK_IDS.mainnet.dataSellers).toEqual([]);
    expect(NETWORK_IDS.mainnet.dataUrl).toBeNull();
    const p = buildPolicy("mainnet", 0.05, { ...NETWORK_IDS.mainnet, approvers: ["0xabc"] });
    const v = evaluate(
      { kind: "x402", feePayer: "0.0.10571514", payTo: "0.0.11716440", amountTinybar: "1000000", resource: "x" },
      { spentTinybar: "0", x402SpentTinybar: "0", lastSwapAtMs: null },
      p,
      Date.now(),
    );
    expect(v).toMatchObject({ outcome: "DENY", rule: "allowDataSellers" });
  });
});

describe("mainnet policy", () => {
  const p = buildPolicy("mainnet", 0.05, { ...NETWORK_IDS.mainnet, approvers: ["0xabc"], runCapUsd: mainnetRunCapUsd(undefined) });
  it("makes every swap wait for a human", () => {
    const v = evaluate(
      { kind: "swap", tokenOut: "0.0.731861", payTo: "0.0.3045981", amountTinybar: usdToTinybar(0.05, 0.05) },
      { spentTinybar: "0", x402SpentTinybar: "0", lastSwapAtMs: null },
      p,
      Date.now(),
    );
    expect(v).toMatchObject({ outcome: "WAIT", rule: "approvalAbove" });
  });
  it("caps the run at 2 USD by default and never above the 3 USD budget", () => {
    expect(p.totalSpendCapTinybar).toBe(usdToTinybar(2, 0.05));
    expect(mainnetRunCapUsd("3")).toBe(3);
    expect(() => mainnetRunCapUsd("3.5")).toThrow(/above the 3 USD mainnet budget/);
    expect(() => mainnetRunCapUsd("zero")).toThrow(/positive number/);
    expect(MAINNET_RUN_CAP_CEILING_USD).toBe(3);
  });
});

describe("one-off commands", () => {
  it("default to testnet and need AGENT_ALLOW_MAINNET=true for --mainnet", () => {
    expect(requireNetwork(["node", "x"], {})).toBe("testnet");
    expect(() => requireNetwork(["node", "x", "--mainnet"], {})).toThrow(/AGENT_ALLOW_MAINNET=true/);
    expect(requireNetwork(["node", "x", "--mainnet"], { AGENT_ALLOW_MAINNET: "true" })).toBe("mainnet");
  });
});
