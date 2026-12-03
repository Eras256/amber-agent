/**
 * HBAR/USD price from the reserves of the SaucerSwap V1 USDC/HBAR pool on
 * Hedera mainnet, read from SaucerSwap's public API (free, no x402).
 * Testnet pool prices mean nothing, so the forecast always uses mainnet data,
 * even when the agent acts on testnet.
 */
export const PRICE_SOURCE = "saucerswap-v1-pool:0.0.1462797 (mainnet USDC/HBAR, public API)";
const POOLS_URL = "https://api.saucerswap.finance/pools";
const POOL_ID = "0.0.1462797";

type PoolRow = {
  contractId: string;
  tokenReserveA: string;
  tokenReserveB: string;
  tokenA: { symbol: string; decimals: number };
  tokenB: { symbol: string; decimals: number };
};

export type FetchJson = (url: string) => Promise<unknown>;

const defaultFetch: FetchJson = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`price source returned HTTP ${res.status}`);
  return res.json();
};

export function priceFromPool(row: PoolRow): number {
  const usdc = row.tokenA.symbol === "USDC" ? row.tokenA : row.tokenB;
  const hbar = row.tokenA.symbol === "USDC" ? row.tokenB : row.tokenA;
  const usdcReserve = row.tokenA.symbol === "USDC" ? row.tokenReserveA : row.tokenReserveB;
  const hbarReserve = row.tokenA.symbol === "USDC" ? row.tokenReserveB : row.tokenReserveA;
  if (usdc.symbol !== "USDC" || !["HBAR", "WHBAR"].includes(hbar.symbol)) {
    throw new Error(`unexpected pool tokens ${row.tokenA.symbol}/${row.tokenB.symbol}`);
  }
  const usd = Number(usdcReserve) / 10 ** usdc.decimals;
  const hbars = Number(hbarReserve) / 10 ** hbar.decimals;
  const price = usd / hbars;
  if (!(price > 0) || !Number.isFinite(price)) throw new Error("pool reserves gave no usable price");
  return price;
}

export async function fetchHbarUsd(fetchJson: FetchJson = defaultFetch): Promise<number> {
  const rows = (await fetchJson(POOLS_URL)) as PoolRow[];
  const row = Array.isArray(rows) ? rows.find((r) => r.contractId === POOL_ID) : undefined;
  if (!row) throw new Error(`pool ${POOL_ID} not found in the price source`);
  return priceFromPool(row);
}
