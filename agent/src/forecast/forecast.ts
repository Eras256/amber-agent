/**
 * Deterministic forecast from a price series. No LLM here: the numbers the
 * model reasons over, and that the receipt records, must be reproducible.
 *
 * - Trend: a fast and a slow EWMA of the price; their relative gap says
 *   whether the price is moving up, down or sideways, and how strongly.
 * - Volatility: standard deviation of log returns over a recent window.
 */
export type PricePoint = { t: number; price: number }; // t = unix ms, price in USD per HBAR

export type ForecastConfig = {
  fastAlpha: number;
  slowAlpha: number;
  /** |gap| below this is "flat". Gap = (fast - slow) / slow. */
  flatBand: number;
  /** |gap| at or above this is full strength (1.0). */
  fullStrengthGap: number;
  volWindow: number;
  /** Per-sample log-return stdev above this is "volatile". */
  volatileAbove: number;
  minSamples: number;
};

export const DEFAULT_FORECAST: ForecastConfig = {
  fastAlpha: 0.3,
  slowAlpha: 0.05,
  flatBand: 0.002,
  fullStrengthGap: 0.01,
  volWindow: 30,
  volatileAbove: 0.004,
  minSamples: 5,
};

export type Forecast = {
  trend: "up" | "down" | "flat";
  strength: number; // 0..1
  vol: number;
  regime: "calm" | "volatile";
  priceUsd: number;
  samples: number;
  sampledAt: string; // ISO time of the last sample
};

export function ewma(values: number[], alpha: number): number {
  if (values.length === 0) throw new Error("ewma of an empty series");
  let acc = values[0]!;
  for (let i = 1; i < values.length; i++) acc = alpha * values[i]! + (1 - alpha) * acc;
  return acc;
}

export function realizedVol(values: number[], window: number): number {
  const recent = values.slice(-(window + 1));
  if (recent.length < 3) return 0;
  const rets: number[] = [];
  for (let i = 1; i < recent.length; i++) rets.push(Math.log(recent[i]! / recent[i - 1]!));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance);
}

export function forecast(points: PricePoint[], cfg: ForecastConfig = DEFAULT_FORECAST): Forecast {
  if (points.length < cfg.minSamples) {
    throw new Error(`forecast needs at least ${cfg.minSamples} samples, got ${points.length}`);
  }
  if (points.some((p) => !(p.price > 0) || !Number.isFinite(p.price))) {
    throw new Error("forecast: prices must be positive finite numbers");
  }
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const prices = sorted.map((p) => p.price);
  const fast = ewma(prices, cfg.fastAlpha);
  const slow = ewma(prices, cfg.slowAlpha);
  const gap = (fast - slow) / slow;
  const trend = Math.abs(gap) < cfg.flatBand ? "flat" : gap > 0 ? "up" : "down";
  const strength = Math.min(1, Math.abs(gap) / cfg.fullStrengthGap);
  const vol = realizedVol(prices, cfg.volWindow);
  const last = sorted[sorted.length - 1]!;
  return {
    trend,
    strength: round(strength, 4),
    vol: round(vol, 6),
    regime: vol > cfg.volatileAbove ? "volatile" : "calm",
    priceUsd: last.price,
    samples: sorted.length,
    sampledAt: new Date(last.t).toISOString(),
  };
}

/**
 * Value of information: is an extra paid data point worth buying before
 * deciding? Buy when the signal is ambiguous (flat or weak) or the market is
 * volatile; skip when the trend is clear in a calm market. The policy still
 * caps what any purchase may cost.
 */
export type InfoNeed = { decision: "buy" | "skip"; reason: string };

export function assessInfoValue(f: Forecast, clearStrength = 0.6): InfoNeed {
  if (f.regime === "volatile") {
    return { decision: "buy", reason: `volatile market (vol ${f.vol}): a second source is worth its cost` };
  }
  if (f.trend === "flat" || f.strength < clearStrength) {
    return {
      decision: "buy",
      reason: `ambiguous signal (trend ${f.trend}, strength ${f.strength}): more data could change the decision`,
    };
  }
  return {
    decision: "skip",
    reason: `clear ${f.trend} trend (strength ${f.strength}) in a calm market: extra data is unlikely to change the decision`,
  };
}

function round(x: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(x * k) / k;
}
