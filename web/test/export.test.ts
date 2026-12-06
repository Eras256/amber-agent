import { describe, expect, it } from "vitest";
import { exportRows, summarize, toCsv } from "../src/export.js";
import type { Entry } from "../src/mirror.js";

const volatileDown = { trend: "down", strength: 1, vol: 0.01, regime: "volatile", priceUsd: 0.05, samples: 16, sampledAt: "x" };
const entry = (sequence: number, outcome: string, labels: string[], extra: Record<string, unknown> = {}): Entry =>
  ({
    sequence,
    consensusTimestamp: `${sequence}.0`,
    payer: "0.0.1",
    receipt: {
      content_sha256: `h${sequence}`,
      record: {
        labels,
        decision: {
          outcome,
          reason: 'model said "hold", then, nothing',
          forecast: volatileDown,
          proposal: { action: "hold", confidence: 0.8 },
          infoPurchase: { decision: "skip", decidedBy: "model", reason: "one quote, not enough", whatWouldChangeMyMind: "=a big gap", costTinybar: "0" },
          ...extra,
        },
      },
    },
  }) as unknown as Entry;

describe("export", () => {
  const rows = exportRows([entry(41, "HOLD", ["model:claude-opus-5-5"]), entry(59, "SIGNED", ["model:claude-opus-5-5"]), entry(9, "DENY", ["scripted"])], "testnet", "0.0.5", null, "https://m", "https://p/");

  it("builds one row per receipt with who proposed it and what the old rule would do", () => {
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ sequence: 41, proposed_by: "claude", model: "claude-opus-5-5", data_decision: "skip", old_rule_would: "buy", page: "https://p/#/r/41", mirror_message: "https://m/api/v1/topics/0.0.5/messages/41" });
    expect(rows[2]!.proposed_by).toBe("scripted");
  });

  it("counts a SIGNED execution once, with the decision it executes", () => {
    expect(summarize(rows)).toMatchObject({ decisions_by_claude: 1, skipped_quote: 1, skipped_where_old_rule_would_buy: 1, bought_quote: 0 });
  });

  it("writes valid CSV: quotes, commas and formula-looking cells are escaped", () => {
    const csv = toCsv(rows);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('"model said ""hold"", then, nothing"');
    expect(lines[1]).toContain("'=a big gap");
    expect(lines[0]!.split(",")[0]).toBe("network");
  });
});
