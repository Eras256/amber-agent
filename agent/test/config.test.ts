import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("defaults to testnet, Anthropic and claude-opus-5-5 at medium effort", () => {
    const c = loadConfig({});
    expect(c.network).toBe("testnet");
    expect(c.llm).toEqual({ provider: "anthropic", model: "claude-opus-5-5", effort: "medium" });
    expect(c.loopIntervalSeconds).toBe(60);
  });

  it("lets the model and provider be swapped without code changes (on testnet)", () => {
    const c = loadConfig({ AGENT_LLM_PROVIDER: "other", AGENT_LLM_MODEL: "other-model" });
    expect(c.llm.provider).toBe("other");
    expect(c.llm.model).toBe("other-model");
  });

  it("refuses mainnet unless explicitly allowed", () => {
    expect(() => loadConfig({ AGENT_NETWORK: "mainnet" })).toThrow(/AGENT_ALLOW_MAINNET=true/);
    const c = loadConfig({ AGENT_NETWORK: "mainnet", AGENT_ALLOW_MAINNET: "true" });
    expect(c.network).toBe("mainnet");
  });

  it("refuses any non-default provider on mainnet (unfiltered models are testnet-only)", () => {
    expect(() =>
      loadConfig({ AGENT_NETWORK: "mainnet", AGENT_ALLOW_MAINNET: "true", AGENT_LLM_PROVIDER: "unfiltered" }),
    ).toThrow(/testnet-only/);
    expect(() =>
      loadConfig({ AGENT_NETWORK: "mainnet", AGENT_ALLOW_MAINNET: "true", AGENT_LLM_PROVIDER: "scripted" }),
    ).toThrow(/testnet-only/);
  });

  it("lets a dry run rehearse mainnet with the scripted proposer, still behind AGENT_ALLOW_MAINNET", () => {
    const env = { AGENT_NETWORK: "mainnet", AGENT_ALLOW_MAINNET: "true", AGENT_LLM_PROVIDER: "scripted" };
    expect(() => loadConfig(env)).toThrow(/testnet-only/);
    expect(loadConfig(env, { dryRun: true }).llm.provider).toBe("scripted");
    expect(() => loadConfig({ AGENT_NETWORK: "mainnet", AGENT_LLM_PROVIDER: "scripted" }, { dryRun: true })).toThrow(
      /AGENT_ALLOW_MAINNET=true/,
    );
  });

  it("rejects an unknown effort level", () => {
    expect(() => loadConfig({ AGENT_LLM_EFFORT: "turbo" })).toThrow(/AGENT_LLM_EFFORT/);
  });
});
