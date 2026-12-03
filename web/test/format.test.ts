import { describe, expect, it } from "vitest";
import { consensusDate, formatAmount, formatTinybar, inlineValue, isScripted, outcomeNote, outcomeTone, shortHash } from "../src/format.js";

describe("format", () => {
  it("reads consensus timestamps", () => {
    expect(consensusDate("1700000000.250000000").getTime()).toBe(1_700_000_000_250);
    expect(consensusDate("1700000000").getTime()).toBe(1_700_000_000_000);
  });

  it("formats atomic amounts", () => {
    expect(formatAmount("30000000000", 8)).toBe("300");
    expect(formatAmount("12345", 8)).toBe("0.00012345");
    expect(formatAmount("not a number", 8)).toBe("not a number");
  });

  it("formats tinybar costs", () => {
    expect(formatTinybar("5000000")).toBe("0.05 HBAR (5000000 tinybar)");
    expect(formatTinybar("0")).toBe("0 HBAR (0 tinybar)");
    expect(formatTinybar(undefined)).toBe("-");
  });

  it("explains every outcome, saying when nothing was sent", () => {
    for (const o of ["DENY", "EXPIRED", "MALFORMED", "ENGINE_ERROR"]) {
      expect(outcomeNote(o)).toMatch(/No transaction was sent/);
    }
    expect(outcomeNote("WAIT")).toMatch(/human approval/);
    expect(outcomeNote("HOLD")).toBe("The model proposed no action, so there was nothing to sign.");
    expect(outcomeNote("SIGNED")).toMatch(/signed and sent/);
    expect(outcomeNote("SOMETHING")).toBe("Unknown outcome.");
  });

  it("spots scripted receipts by label", () => {
    expect(isScripted(["demo", "scripted"])).toBe(true);
    expect(isScripted(["selftest"])).toBe(false);
    expect(isScripted(undefined)).toBe(false);
  });

  it("shortens long hashes only", () => {
    expect(shortHash("a".repeat(64))).toBe("aaaaaaaa...aaaaaaaa");
    expect(shortHash("0.0.5005")).toBe("0.0.5005");
  });

  it("maps outcomes to tones", () => {
    expect(["SIGNED", "ALLOW", "WAIT", "DENY", "EXPIRED", "HOLD"].map(outcomeTone)).toEqual(["good", "good", "wait", "bad", "neutral", "neutral"]);
  });

  it("renders values inline", () => {
    expect(inlineValue([1, 2, 3])).toBe("1, 2, 3");
    expect(inlineValue(Array.from({ length: 10 }, (_, i) => i))).toBe("0, 1, 2, 3, 4, 5, 6, 7, ... (10 values)");
    expect(inlineValue({ a: 1 })).toBe('{"a":1}');
    expect(inlineValue(undefined)).toBe("-");
  });
});
