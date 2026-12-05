/**
 * Per-network ids. Sources, checked on 2026-12-04:
 * - SaucerSwap contract deployments: https://docs.saucerswap.finance/developers/contracts.md
 *   (SaucerSwapV1RouterV3, WHBAR token, SAUCE token), confirmed on the mirror node.
 * - Blocky402 facilitator fee payers: https://api.testnet.blocky402.com/supported and
 *   https://api.blocky402.com/supported
 * - Data seller oracle7.lien.eth (testnet only): Blocky402 testnet /discovery/resources and the
 *   payTo in its own 402.
 */
export type NetworkIds = {
  router: string;
  whbar: string;
  swapOut: string[];
  x402FeePayers: string[];
  dataSellers: string[];
  dataUrl: string | null;
};

export const NETWORK_IDS: Record<"testnet" | "mainnet", NetworkIds> = {
  testnet: {
    router: "0.0.19264", // SaucerSwapV1RouterV3 (testnet)
    whbar: "0.0.15058", // WHBAR token (testnet)
    swapOut: ["0.0.1183558"], // SAUCE (testnet)
    x402FeePayers: ["0.0.7162784"], // Blocky402 testnet
    dataSellers: ["0.0.11716440"], // oracle7.lien.eth, a third-party seller
    dataUrl: "https://oracle7-production.up.railway.app/quote/HBAR-USD",
  },
  mainnet: {
    router: "0.0.3045981", // SaucerSwapV1RouterV3 (mainnet)
    whbar: "0.0.1456986", // WHBAR token (mainnet)
    swapOut: ["0.0.731861"], // SAUCE (mainnet)
    x402FeePayers: ["0.0.10571514"], // Blocky402 mainnet
    dataSellers: [], // no mainnet data seller chosen: x402 purchases are refused on mainnet
    dataUrl: null,
  },
};

/**
 * Mainnet runs only in vault mode: every mainnet swap must be enforced by the
 * network (2-of-2 vault + ScheduleSign), never by an off-chain approval. A dry
 * run is the only exception, since it signs, submits and publishes nothing.
 */
export function assertMainnetVault(network: "testnet" | "mainnet", vaultId: string | null, dryRun: boolean): void {
  if (network === "mainnet" && !vaultId && !dryRun) {
    throw new Error("mainnet runs only in vault mode: set AMBER_VAULT_ID (setup:vault -- <HBAR> --mainnet), or use --dry-run");
  }
}

/** Hard ceiling on the mainnet run cap: the team's whole mainnet budget is 3 USD. */
export const MAINNET_RUN_CAP_CEILING_USD = 3;

export function mainnetRunCapUsd(raw: string | undefined): number {
  const v = raw === undefined || raw === "" ? 2 : Number(raw);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`AMBER_MAINNET_RUN_CAP_USD must be a positive number, got "${raw}"`);
  if (v > MAINNET_RUN_CAP_CEILING_USD) {
    throw new Error(`AMBER_MAINNET_RUN_CAP_USD ${v} is above the ${MAINNET_RUN_CAP_CEILING_USD} USD mainnet budget`);
  }
  return v;
}
