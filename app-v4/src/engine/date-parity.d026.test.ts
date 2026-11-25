import { describe, it, expect } from "vitest";
import { DateShiftOperator, DateGeneralizeOperator } from "./date-operator";
import {
  createDateShiftState,
  resolveDateShiftOffset,
  withDateShiftOverride,
  shiftDateString,
} from "./date-shift";
import { generalizeCompletedYears, AgeGeneralizeOperator } from "./age-operator";
import {
  deriveAgeAtEvent,
  derivePatientDateShiftState,
  shiftStructuredDateCell,
  generalizeMonthStructuredDate,
  parseStructuredDateCell,
} from "../structured/date-age";
const obs = (text: string) =>
  ({
    type: "FECHA",
    subtype: "fecha_completa",
    start: 0,
    end: text.length,
    text,
    confidence: 1,
  }) as const;
const ctx = { strictMode: true };
const shift = new DateShiftOperator(),
  generalize = new DateGeneralizeOperator();
describe("D026 D3 parity, explicit synthetic context only", () => {
  it.each([
    ["29/02/2024", "2024-02-29", 1, "01/03/2024", "2024-03-01"],
    ["01/01/2024", "2024-01-01", -1, "31/12/2023", "2023-12-31"],
    ["31/03/2024", "2024-03-31", 1, "01/04/2024", "2024-04-01"],
    ["04/03/0012", "0012-03-04", 1, "05/03/0012", "0012-03-05"],
    ["29/02/0004", "0004-02-29", 1, "01/03/0004", "0004-03-01"],
  ] as const)(
    "same UTC calendar result %s / %s",
    (numeric, iso, offset, numericResult, isoResult) => {
      const state = withDateShiftOverride(createDateShiftState("synthetic-d3"), numeric, offset);
      expect(shift.apply(obs(numeric), { ...ctx, date: { role: "unknown", shift: state } })).toBe(
        numericResult
      );
      expect(shiftStructuredDateCell(numeric, offset)).toEqual({
        kind: "transformed",
        value: numericResult,
      });
      expect(shiftStructuredDateCell(iso, offset)).toEqual({
        kind: "transformed",
        value: isoResult,
      });
      expect(generalize.apply(obs(numeric), ctx)).toBe(numeric.slice(3));
      expect(generalizeMonthStructuredDate(numeric)).toEqual({
        kind: "transformed",
        value: numeric.slice(3),
      });
    }
  );
  it("preserves order and day intervals under the SAME explicit shift state", () => {
    const state = derivePatientDateShiftState("synthetic-job", "PAC_001");
    const dates = ["28/02/2024", "29/02/2024", "01/03/2024", "15/04/2024"];
    const day = (text: string) => {
      const parsed = parseStructuredDateCell(text);
      if (parsed.kind !== "parsed") throw Error("invalid fixture");
      const d = parsed.date;
      return Date.UTC(d.year, d.month - 1, d.day) / 86400000;
    };
    const outputs = dates.map((date) => {
      const offset = resolveDateShiftOffset(state, date);
      const actual = shift.apply(obs(date), { ...ctx, date: { role: "unknown", shift: state } });
      expect(shiftStructuredDateCell(date, offset)).toEqual({ kind: "transformed", value: actual });
      return actual;
    });
    expect(outputs.map((x) => day(x) - day(outputs[0]))).toEqual(
      dates.map((x) => day(x) - day(dates[0]))
    );
  });
  it.each([
    ["2000-02-29", "2024-02-28", 23],
    ["2000-02-29", "2024-02-29", 24],
    ["1954-03-12", "2023-03-12", 69],
    ["1930-01-01", "2024-01-01", 94],
  ] as const)("derived event age agrees with narrative completed years", (birth, event, years) => {
    expect(deriveAgeAtEvent(birth, event)).toEqual({ kind: "derived", years });
    const text = `${years} años`;
    const observation = {
      type: "EDAD",
      subtype: "anios",
      start: 0,
      end: text.length,
      text,
      confidence: 1,
    };
    expect(new AgeGeneralizeOperator().apply(observation, ctx)).toBe(
      generalizeCompletedYears(years)
    );
  });
  it("never invents age when reference missing or invalid; refuses noncalendar shift output", () => {
    expect(deriveAgeAtEvent("2000-02-29", null)).toEqual({ kind: "absent" });
    expect(deriveAgeAtEvent("2000-02-29", "1999-01-01").kind).toBe("review-required");
    expect(shiftDateString("31/02/2024", 1)).toBeNull();
    expect(shiftStructuredDateCell("31/02/2024", 1).kind).toBe("review-required");
    expect(shiftDateString("31/12/9999", 1)).toBeNull();
    expect(shiftStructuredDateCell("9999-12-31", 1).kind).toBe("review-required");
    expect(shiftStructuredDateCell("31/12/9999", 1).kind).toBe("review-required");
  });
});

describe("D026 date representation boundaries", () => {
  it("keeps explicit four-digit years separate from abbreviated year override keys", () => {
    const initial = createDateShiftState("synthetic-d3-override");
    const state = withDateShiftOverride(
      withDateShiftOverride(initial, "04/03/0012", 1),
      "04/03/12",
      2
    );
    expect(resolveDateShiftOffset(state, "04-03-0012")).toBe(1);
    expect(resolveDateShiftOffset(state, "04-03-2012")).toBe(2);
  });
  it("does not emit a two-digit year that re-parses to another century", () => {
    expect(shiftDateString("31/12/50", 1)).toBeNull();
    expect(shiftDateString("01/01/51", -1)).toBeNull();
    expect(shiftDateString("31/12/99", 1)).toBe("01/01/00");
  });
  it("fails closed at the lower calendar bound and an unrepresentable shift", () => {
    expect(shiftDateString("01/01/0000", -1)).toBeNull();
    expect(shiftStructuredDateCell("0000-01-01", -1).kind).toBe("review-required");
    expect(shiftDateString("12/03/2024", Number.MAX_SAFE_INTEGER)).toBeNull();
  });
});
