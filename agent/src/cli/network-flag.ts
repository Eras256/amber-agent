/**
 * Network for one-off CLI commands: testnet by default; --mainnet only with
 * AGENT_ALLOW_MAINNET=true in the environment, so a stray flag cannot touch
 * mainnet funds.
 */
export function requireNetwork(argv: string[] = process.argv, env: NodeJS.ProcessEnv = process.env): "testnet" | "mainnet" {
  if (!argv.includes("--mainnet")) return "testnet";
  if (env.AGENT_ALLOW_MAINNET !== "true") {
    throw new Error("--mainnet needs AGENT_ALLOW_MAINNET=true (mainnet is off by default)");
  }
  return "mainnet";
}
