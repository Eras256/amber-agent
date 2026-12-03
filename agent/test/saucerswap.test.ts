import { AbiCoder, Interface } from "ethers";
import { describe, expect, it } from "vitest";
import {
  applySlippage,
  quoteOut,
  solidityAddress,
  swapCalldata,
  swapPayloadHash,
  type SwapPlan,
} from "../src/exec/saucerswap.js";

const plan: SwapPlan = {
  routerId: "0.0.19264",
  whbarId: "0.0.15058",
  tokenOut: "0.0.1183558",
  amountTinybar: "100000000",
  minOut: "55000000",
  recipient: "0xf13fb9b72b163c0b30c76041bac4d1974f72ef82",
  deadline: 1_800_000_000,
  gas: 250_000,
};

describe("SaucerSwap swap building", () => {
  it("maps entity ids to long-zero EVM addresses", () => {
    expect(solidityAddress("0.0.19264")).toBe("0x0000000000000000000000000000000000004b40");
    expect(solidityAddress("0.0.15058")).toBe("0x0000000000000000000000000000000000003ad2");
  });

  it("encodes swapExactETHForTokens with the WHBAR -> token path", () => {
    const iface = new Interface(["function swapExactETHForTokens(uint256,address[],address,uint256)"]);
    const [minOut, path, to, deadline] = iface.decodeFunctionData("swapExactETHForTokens", swapCalldata(plan));
    expect(minOut).toBe(55_000_000n);
    expect((path as string[]).map((a) => a.toLowerCase())).toEqual([
      "0x0000000000000000000000000000000000003ad2", // WHBAR 0.0.15058
      "0x0000000000000000000000000000000000120f46", // SAUCE 0.0.1183558
    ]);
    expect(String(to).toLowerCase()).toBe(plan.recipient);
    expect(deadline).toBe(1_800_000_000n);
  });

  it("binds the payload hash to router, amount and calldata", () => {
    const h = swapPayloadHash(plan);
    expect(swapPayloadHash({ ...plan })).toBe(h);
    expect(swapPayloadHash({ ...plan, amountTinybar: "100000001" })).not.toBe(h);
    expect(swapPayloadHash({ ...plan, minOut: "1" })).not.toBe(h);
    expect(swapPayloadHash({ ...plan, routerId: "0.0.1" })).not.toBe(h);
  });

  it("applies slippage in basis points, rounding down", () => {
    expect(applySlippage(56_792_781n, 200)).toBe(55_656_925n);
  });

  it("decodes the getAmountsOut quote from the mirror node", async () => {
    const result = AbiCoder.defaultAbiCoder().encode(["uint256[]"], [[100_000_000n, 56_792_781n]]);
    expect(await quoteOut("https://m", "0.0.19264", "0.0.15058", "0.0.1183558", "100000000", async () => ({ result }))).toBe(56_792_781n);
    await expect(quoteOut("https://m", "0.0.19264", "0.0.15058", "0.0.1183558", "1", async () => ({ _status: "x" }))).rejects.toThrow(/quote failed/);
  });
});
