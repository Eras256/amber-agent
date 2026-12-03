import { describe, expect, it } from "vitest";
import { canonical } from "../src/receipt/canonical.js";

describe("canonical", () => {
  it("sorts keys recursively and drops whitespace", () => {
    expect(canonical({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });

  it("gives the same output whatever order the keys were built in", () => {
    expect(canonical({ x: 1, y: 2 })).toBe(canonical({ y: 2, x: 1 }));
  });

  it("omits undefined values but keeps null", () => {
    expect(canonical({ a: undefined, b: null })).toBe('{"b":null}');
  });

  it("keeps array order", () => {
    expect(canonical([2, 1])).toBe("[2,1]");
  });

  it("rejects values JSON cannot represent exactly", () => {
    expect(() => canonical({ n: Number.NaN })).toThrow(/non-finite number at \$\.n/);
    expect(() => canonical({ n: Infinity })).toThrow(/non-finite/);
    expect(() => canonical({ n: 1n })).toThrow(/unsupported bigint/);
  });
});
