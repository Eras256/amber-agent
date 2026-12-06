import { describe, expect, it } from "vitest";
import { parseRoute } from "../src/routes.js";

describe("parseRoute", () => {
  it("maps hashes to views", () => {
    expect(parseRoute("")).toEqual({ view: "home" });
    expect(parseRoute("#/")).toEqual({ view: "home" });
    expect(parseRoute("#/decisions")).toEqual({ view: "decisions" });
    expect(parseRoute("#/proof")).toEqual({ view: "proof" });
    expect(parseRoute("#/r/3")).toEqual({ view: "receipt", sequence: 3 });
  });

  it("sends anything unknown to home", () => {
    expect(parseRoute("#/r/abc")).toEqual({ view: "home" });
    expect(parseRoute("#/r/")).toEqual({ view: "home" });
    expect(parseRoute("#/elsewhere")).toEqual({ view: "home" });
  });
});
