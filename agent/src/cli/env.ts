import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Loads secrets for CLI scripts from a file outside the repo.
 * Default: ~/.amber-keys/hedera-<network>.env; override with AMBER_ENV_FILE.
 */
export function loadSecrets(network: "testnet" | "mainnet" = "testnet"): string {
  const file = process.env.AMBER_ENV_FILE ?? join(homedir(), ".amber-keys", `hedera-${network}.env`);
  if (!existsSync(file)) throw new Error(`secrets file not found: ${file}`);
  process.loadEnvFile(file);
  return file;
}
