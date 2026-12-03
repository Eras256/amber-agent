import { describe, expect, it } from "vitest";
import { assessInfoValue, ewma, forecast, type PricePoint, realizedVol } from "../src/forecast/forecast.js";

const series = (prices: number[]): PricePoint[] => prices.map((price, i) => ({ t: 1_700_000_000_000 + i * 60_000, price }));

describe("forecast", () => {
  it("ewma weights recent values more with a higher alpha", () => {
    const v = [1, 1, 1, 2];
    expect(ewma(v, 0.5)).toBeGreaterThan(ewma(v, 0.1));
  });

  it("is flat and calm for a constant price", () => {
    const f = forecast(series(Array(20).fill(0.05)));
    expect(f).toMatchObject({ trend: "flat", strength: 0, vol: 0, regime: "calm", priceUsd: 0.05, samples: 20 });
  });

  it("detects a steady uptrend in a calm market", () => {
    const f = forecast(series(Array.from({ length: 30 }, (_, i) => 0.05 * (1 + 0.002 * i))));
    expect(f.trend).toBe("up");
    expect(f.strength).toBeGreaterThan(0.6);
    expect(f.regime).toBe("calm");
  });

  it("detects a downtrend", () => {
    const f = forecast(series(Array.from({ length: 30 }, (_, i) => 0.05 * (1 - 0.002 * i))));
    expect(f.trend).toBe("down");
  });

  it("flags a choppy series as volatile", () => {
    const f = forecast(series(Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 0.05 : 0.052))));
    expect(f.regime).toBe("volatile");
    expect(realizedVol([1, 1, 1], 30)).toBe(0);
  });

  it("does not depend on input order", () => {
    const pts = series([0.05, 0.051, 0.052, 0.05, 0.053, 0.054]);
    expect(forecast([...pts].reverse())).toEqual(forecast(pts));
  });

  it("refuses too few samples or bad prices", () => {
    expect(() => forecast(series([0.05, 0.05]))).toThrow(/at least 5/);
    expect(() => forecast(series([0.05, 0.05, 0, 0.05, 0.05]))).toThrow(/positive finite/);
  });
});

describe("assessInfoValue (should the agent pay for more data?)", () => {
  const base = { priceUsd: 0.05, samples: 30, sampledAt: "2026-12-03T00:00:00.000Z" };

  it("skips the paid call when the trend is clear and the market calm", () => {
    expect(assessInfoValue({ ...base, trend: "up", strength: 0.9, vol: 0.001, regime: "calm" }).decision).toBe("skip");
  });

  it("buys when the market is volatile", () => {
    const r = assessInfoValue({ ...base, trend: "up", strength: 0.9, vol: 0.01, regime: "volatile" });
    expect(r.decision).toBe("buy");
    expect(r.reason).toMatch(/volatile/);
  });

  it("buys when the signal is ambiguous", () => {
    expect(assessInfoValue({ ...base, trend: "flat", strength: 0.1, vol: 0.001, regime: "calm" }).decision).toBe("buy");
    expect(assessInfoValue({ ...base, trend: "up", strength: 0.3, vol: 0.001, regime: "calm" }).decision).toBe("buy");
  });
});
