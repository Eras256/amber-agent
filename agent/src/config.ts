import { z } from "zod";

/**
 * Runtime configuration, read from environment variables.
 *
 * The LLM provider and model live here (not in code) so the model can be
 * swapped without touching the agent. Mainnet stays off unless it is
 * explicitly enabled.
 *
 * Only the default provider ("anthropic") may run against mainnet. Any other
 * provider (an alternative or unfiltered model, or the scripted proposer used
 * for tests and the injection demo) is refused on mainnet here, in code: an
 * unfiltered model only ever proposes, and only on testnet.
 */
export const DEFAULT_PROVIDER = "anthropic";
export const DEFAULT_MODEL = "claude-opus-5-5";

const schema = z.object({
  AGENT_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  AGENT_ALLOW_MAINNET: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  AGENT_LLM_PROVIDER: z.string().min(1).default(DEFAULT_PROVIDER),
  AGENT_LLM_MODEL: z.string().min(1).default(DEFAULT_MODEL),
  AGENT_LLM_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  AGENT_LOOP_INTERVAL_SECONDS: z.coerce.number().int().min(10).default(60),
});

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export type AgentConfig = {
  network: "testnet" | "mainnet";
  llm: { provider: string; model: string; effort: Effort };
  loopIntervalSeconds: number;
};

/**
 * opts.dryRun: nothing will be signed, submitted or published, so a
 * non-default provider (e.g. the scripted proposer) may be used to rehearse
 * a mainnet run. Mainnet still needs AGENT_ALLOW_MAINNET=true.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, opts: { dryRun?: boolean } = {}): AgentConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid agent configuration: ${issues}`);
  }
  const c = parsed.data;
  if (c.AGENT_NETWORK === "mainnet" && !c.AGENT_ALLOW_MAINNET) {
    throw new Error(
      "AGENT_NETWORK=mainnet requires AGENT_ALLOW_MAINNET=true (mainnet is off by default)",
    );
  }
  if (c.AGENT_NETWORK === "mainnet" && c.AGENT_LLM_PROVIDER !== DEFAULT_PROVIDER && !opts.dryRun) {
    throw new Error(
      `provider "${c.AGENT_LLM_PROVIDER}" is testnet-only; mainnet runs only with "${DEFAULT_PROVIDER}"`,
    );
  }
  return {
    network: c.AGENT_NETWORK,
    llm: { provider: c.AGENT_LLM_PROVIDER, model: c.AGENT_LLM_MODEL, effort: c.AGENT_LLM_EFFORT },
    loopIntervalSeconds: c.AGENT_LOOP_INTERVAL_SECONDS,
  };
}
