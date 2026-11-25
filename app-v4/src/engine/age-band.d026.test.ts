import { describe, expect, it } from "vitest";
import {
  generalizeCompletedYears,
  ageBandWidthAllowed,
  AGE_BAND_WIDTHS,
  type AgeBandWidth,
} from "./age-operator";
import {
  generalizeCompletedYears as tableBand,
  ageBandActionAllowed,
} from "../structured/age-band.d026";

describe("D026 D1a shared completed-year band authority", () => {
  const samples = [0, 4, 5, 9, 10, 14, 15, 19, 20, 47, 79, 80, 85, 89, 90, 91, 120];
  it("exports one immutable width vocabulary and preserves the default decade", () => {
    expect(AGE_BAND_WIDTHS).toEqual([5, 10, 15, 20]);
    expect(Object.isFrozen(AGE_BAND_WIDTHS)).toBe(true);
    for (const age of samples)
      expect(generalizeCompletedYears(age)).toBe(generalizeCompletedYears(age, 10));
  });
  it.each([5, 10, 15, 20] as const)(
    "matches the structured result at every relevant boundary for width %i",
    (width) => {
      for (const age of samples) {
        const start = Math.floor(age / width) * width;
        const expected =
          age >= 90 ? "90+ años" : `${start}–${Math.min(start + width - 1, 89)} años`;
        expect(generalizeCompletedYears(age, width)).toBe(expected);
        expect(tableBand(age, width)).toEqual({ kind: "transformed", value: expected });
        expect(tableBand(String(age), width)).toEqual({ kind: "transformed", value: expected });
      }
    }
  );
  it("rejects invalid ages and unsupported widths; cells preserve explicit absence", () => {
    for (const age of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => generalizeCompletedYears(age, 10)).toThrow();
      expect(tableBand(age, 10)).toMatchObject({ kind: "review-required" });
    }
    for (const value of ["47 años", "47.5", "no consta", true])
      expect(tableBand(value, 10)).toMatchObject({ kind: "review-required" });
    expect(tableBand(null, 10)).toEqual({ kind: "absent" });
    expect(tableBand("", 10)).toEqual({ kind: "absent" });
    for (const width of [0, 1, 6, NaN, Infinity])
      expect(() => generalizeCompletedYears(47, width as AgeBandWidth)).toThrow();
  });
  it("uses one policy compatibility predicate, preserving existing structured rules", () => {
    for (const p of ["standard", "strict", "external-ai", "longitudinal-research"] as const) {
      for (const w of AGE_BAND_WIDTHS) {
        expect(ageBandWidthAllowed(w, p)).toBe(w !== 5 || p === "standard");
        expect(ageBandActionAllowed(`age-band-${w}`, p)).toBe(ageBandWidthAllowed(w, p));
      }
    }
    expect(ageBandWidthAllowed(5, undefined)).toBe(false);
    expect(ageBandWidthAllowed(10, "unknown")).toBe(false);
    expect(ageBandWidthAllowed(1, "standard")).toBe(false);
    expect(ageBandActionAllowed("age-band-5")).toBe(true);
    expect(ageBandActionAllowed("remove", "strict")).toBe(true);
  });
});
