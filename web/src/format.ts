import { formatUnits } from "ethers";
import type { Outcome } from "../../agent/src/receipt/receipt.js";

/** "1700000000.123456789" -> Date. */
export function consensusDate(ts: string): Date {
  const [s = "0", n = "0"] = ts.split(".");
  return new Date(Number(s) * 1000 + Math.floor(Number(n.padEnd(9, "0").slice(0, 9)) / 1e6));
}

export function formatTime(ts: string, locale?: string): string {
  return consensusDate(ts).toLocaleString(locale, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Atomic units -> human amount, trailing zeros trimmed: ("30000000000", 8) -> "300". */
export function formatAmount(amount: string, decimals: number): string {
  try {
    const s = formatUnits(BigInt(amount), decimals);
    return s.endsWith(".0") ? s.slice(0, -2) : s;
  } catch {
    return amount;
  }
}

/** Tinybar (1 HBAR = 10^8) -> "0.05 HBAR (5000000 tinybar)". */
export function formatTinybar(tinybar: unknown): string {
  const t = String(tinybar ?? "");
  if (!/^\d+$/.test(t)) return inlineValue(tinybar);
  return `${formatAmount(t, 8)} HBAR (${t} tinybar)`;
}

/** abcdef...123456 for long hex strings; short strings unchanged. */
export function shortHash(h: string, keep = 8): string {
  return h.length > keep * 2 + 3 ? `${h.slice(0, keep)}...${h.slice(-keep)}` : h;
}

export type Tone = "good" | "wait" | "bad" | "neutral";

export function outcomeTone(outcome: Outcome | string): Tone {
  switch (outcome) {
    case "ALLOW":
    case "ALLOWED":
    case "SIGNED":
      return "good";
    case "WAIT":
      return "wait";
    case "DENY":
      return "bad";
    default:
      return "neutral";
  }
}

/** What an outcome means for the visitor, in one plain sentence. */
export function outcomeNote(outcome: string): string {
  switch (outcome) {
    case "SIGNED":
      return "The policy allowed it and the agent signed and sent the transaction.";
    case "ALLOWED":
      return "The policy allowed this transaction.";
    case "WAIT":
      return "Waiting for human approval. Nothing is sent unless a person approves it before it expires.";
    case "DENY":
      return "The policy refused the proposal. No transaction was sent.";
    case "EXPIRED":
      return "An earlier ALLOWED or WAIT ran out of time before it was used. No transaction was sent.";
    case "MALFORMED":
      return "The model's answer could not be used as a proposal. No transaction was sent.";
    case "ENGINE_ERROR":
      return "The agent hit an error before it could decide. No transaction was sent.";
    case "HOLD":
      return "The model proposed no action, so there was nothing to sign.";
    default:
      return "Unknown outcome.";
  }
}

/** Receipts whose proposal was pre-written for testing instead of a live model call. */
export function isScripted(labels: readonly string[] | undefined): boolean {
  return labels?.includes("scripted") ?? false;
}

/** One-line rendering of a value inside a key/value table. */
export function inlineValue(v: unknown): string {
  if (v === null || v === undefined) return "-";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v) && v.every((x) => typeof x !== "object" || x === null)) {
    return v.length > 8 ? `${v.slice(0, 8).join(", ")}, ... (${v.length} values)` : v.join(", ");
  }
  return JSON.stringify(v);
}
