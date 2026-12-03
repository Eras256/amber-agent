import { z } from "zod";

/**
 * Runtime configuration, read from environment variables.
 *
 * The LLM provider and model live here (not in code) so the model can be
 * swapped without touching the agent. Mainnet stays off unless it is
 * explicitly enabled.
 */
const schema = z.object({
  AGENT_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  AGENT_ALLOW_MAINNET: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  AGENT_LLM_PROVIDER: z.string().min(1).default("anthropic"),
  AGENT_LLM_MODEL: z.string().min(1),
  AGENT_LOOP_INTERVAL_SECONDS: z.coerce.number().int().min(10).default(60),
});

export type AgentConfig = {
  network: "testnet" | "mainnet";
  llm: { provider: string; model: string };
  loopIntervalSeconds: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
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
  return {
    network: c.AGENT_NETWORK,
    llm: { provider: c.AGENT_LLM_PROVIDER, model: c.AGENT_LLM_MODEL },
    loopIntervalSeconds: c.AGENT_LOOP_INTERVAL_SECONDS,
  };
}
