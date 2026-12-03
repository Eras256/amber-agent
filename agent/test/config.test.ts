import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("defaults to testnet and reads the model from env", () => {
    const c = loadConfig({ AGENT_LLM_MODEL: "some-model" });
    expect(c.network).toBe("testnet");
    expect(c.llm).toEqual({ provider: "anthropic", model: "some-model" });
    expect(c.loopIntervalSeconds).toBe(60);
  });

  it("lets the model and provider be swapped without code changes", () => {
    const c = loadConfig({ AGENT_LLM_PROVIDER: "other", AGENT_LLM_MODEL: "other-model" });
    expect(c.llm).toEqual({ provider: "other", model: "other-model" });
  });

  it("refuses mainnet unless explicitly allowed", () => {
    expect(() => loadConfig({ AGENT_LLM_MODEL: "m", AGENT_NETWORK: "mainnet" })).toThrow(
      /AGENT_ALLOW_MAINNET=true/,
    );
    const c = loadConfig({
      AGENT_LLM_MODEL: "m",
      AGENT_NETWORK: "mainnet",
      AGENT_ALLOW_MAINNET: "true",
    });
    expect(c.network).toBe("mainnet");
  });

  it("fails loudly when the model is missing", () => {
    expect(() => loadConfig({})).toThrow(/AGENT_LLM_MODEL/);
  });
});
