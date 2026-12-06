// Was the paid data worth it? Counts recomputed from the receipts on the topic.
// Only receipts where the model itself decided the x402 purchase
// (infoPurchase.decidedBy === "model") are counted.

import { assessInfoValue, type Forecast } from "../../agent/src/forecast/forecast.js";
import type { DecisionReceipt } from "../../agent/src/receipt/receipt.js";
import type { Entry } from "./mirror.js";

export type DataView = {
  /** "bought": paid for the data; "skipped": chose not to buy; "not bought": wanted it, but the policy refused or the call failed. */
  choice: "bought" | "skipped" | "not bought";
  why: string | null;
  whatWouldChangeMyMind: string | null;
  costTinybar: string;
  /** true / false when the model saw the data and proposed again; null when there was nothing to compare. */
  changed: boolean | null;
  /** What the old volatility rule would have done with the same forecast (it is deterministic). */
  rule: "buy" | "skip" | null;
};

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** The old volatility rule's verdict for this forecast, or null if the forecast is incomplete. */
export function ruleVerdict(forecast: unknown): "buy" | "skip" | null {
  const f = forecast as Partial<Forecast> | undefined;
  if (!f || typeof f.strength !== "number" || typeof f.vol !== "number") return null;
  if (f.regime !== "calm" && f.regime !== "volatile") return null;
  if (f.trend !== "up" && f.trend !== "down" && f.trend !== "flat") return null;
  return assessInfoValue(f as Forecast).decision;
}

/** The model's data decision in one receipt, or null if the model did not decide it. */
export function dataView(r: DecisionReceipt): DataView | null {
  const d = r.record.decision;
  const ip = d.infoPurchase;
  if (!ip || ip.decidedBy !== "model") return null;
  const cost = /^\d+$/.test(String(ip.costTinybar ?? "")) ? String(ip.costTinybar) : "0";
  const choice: DataView["choice"] = ip.decision !== "buy" ? "skipped" : cost !== "0" ? "bought" : "not bought";
  const changed = d.dataChangedDecision === true ? true : d.dataChangedDecision === false ? false : null;
  return {
    choice,
    why: str(ip.reason),
    whatWouldChangeMyMind: str(ip.whatWouldChangeMyMind),
    costTinybar: cost,
    changed,
    rule: ruleVerdict(d.forecast),
  };
}

export type DataStats = {
  decided: number;
  bought: number;
  changed: number;
  unchanged: number;
  skipped: number;
  /** Skips where the old volatility rule would have paid. */
  skippedWhereRuleBuys: number;
  notBought: number;
  spentTinybar: string;
};

export function dataStats(entries: Entry[]): DataStats {
  const s = { decided: 0, bought: 0, changed: 0, unchanged: 0, skipped: 0, skippedWhereRuleBuys: 0, notBought: 0 };
  let spent = 0n;
  for (const e of entries) {
    // A SIGNED receipt is the execution of the ALLOWED before it: same decision, counted once.
    if (e.receipt?.record.decision.outcome === "SIGNED") continue;
    const v = e.receipt ? dataView(e.receipt) : null;
    if (!v) continue;
    s.decided += 1;
    spent += BigInt(v.costTinybar);
    if (v.choice === "bought") {
      s.bought += 1;
      if (v.changed === true) s.changed += 1;
      if (v.changed === false) s.unchanged += 1;
    } else if (v.choice === "skipped") {
      s.skipped += 1;
      if (v.rule === "buy") s.skippedWhereRuleBuys += 1;
    } else {
      s.notBought += 1;
    }
  }
  return { ...s, spentTinybar: spent.toString() };
}
