import { describe, expect, it } from "vitest";
import {
  createStructuredConfiguration,
  selectPatientIdColumn,
  overrideColumnClass,
  overrideColumnAction,
} from "./configuration";
import { applyExceptionTreatment, availableExceptionTreatments } from "./exception-treatment.d026";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";
import type { StructuredGrid } from "./grid";

const fixture: StructuredGrid = {
  headers: ["NHC", "ID_Paciente", "Prueba_PCR"],
  rows: [
    ["FICTICIO_A", 101, 2],
    ["FICTICIO_B", 102, 3],
    ["FICTICIO_A", 101, 4],
    [null, null, null],
  ],
};
const cfg = (grid = fixture) =>
  createStructuredConfiguration(grid, { selectedPatientIdColumn: "NHC" });
const plan = (c: ReturnType<typeof cfg>) =>
  buildStructuredTransformPlan(c, { policyId: "standard", jobSeed: "d026-id-synthetic" });
const alias = (c: ReturnType<typeof cfg>) => applyExceptionTreatment(c, 1, "reuse-study-id");

describe("D026 B2.2c single identity, verified secondary correspondence", () => {
  it("offers the secondary choice only for an explicitly selected primary and confirmed patient-id category", () => {
    const c = cfg();
    expect(availableExceptionTreatments(c, 0)).toEqual([]);
    expect(availableExceptionTreatments(c, 1)).toContain("reuse-study-id");
    expect(availableExceptionTreatments(c, 2)).not.toContain("reuse-study-id");
    expect(availableExceptionTreatments(createStructuredConfiguration(fixture), 1)).not.toContain(
      "reuse-study-id"
    );
  });
  it("reuses the exact primary tokens, prefix, and visit sequence; never exposes originals in Safe", () => {
    const c = alias(cfg());
    expect(c.columns[1].effectiveAction).toBe("reuse-study-id");
    expect(c.columns[1].effectiveClass).toBe("identifier");
    const result = prepareStructuredOutput(c, plan(c), {
      outputOptions: { studyIdPrefix: "TST", addVisitNumber: true },
    });
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("expected output");
    const safe = result.output.safe;
    expect(safe.headers).toEqual(["ID_ESTUDIO", "Visita_Num", "ID_Paciente", "Prueba_PCR"]);
    expect(safe.rows).toEqual([
      ["TST_001", 1, "TST_001", 2],
      ["TST_002", 1, "TST_002", 3],
      ["TST_001", 2, "TST_001", 4],
      [null, null, null, null],
    ]);
    expect(JSON.stringify(safe)).not.toMatch(/FICTICIO_A|FICTICIO_B|101|102/);
    expect(result.output.confidential.columns.find((x) => x.columnIndex === 1)?.entries).toEqual([
      { original: "101", transformed: "TST_001" },
      { original: "102", transformed: "TST_002" },
    ]);
  });
  it.each([
    [
      ["A", 101, 2],
      ["A", 102, 3],
    ],
    [
      ["A", 101, 2],
      ["B", 101, 3],
    ],
    [
      ["A", null, 2],
      ["B", 102, 3],
    ],
    [
      [null, 101, 2],
      ["B", 102, 3],
    ],
  ] as const)("blocks conflicts or missing pairs", (...rows) => {
    const c = alias(cfg({ headers: fixture.headers, rows }));
    expect(prepareStructuredOutput(c, plan(c)).status).toBe("blocked");
    const removed = applyExceptionTreatment(c, 1, "remove");
    expect(prepareStructuredOutput(removed, plan(removed)).status).toBe("blocked");
  });
  it("removes the secondary without emitting its original values, and can remove both", () => {
    const removed = applyExceptionTreatment(alias(cfg()), 1, "remove");
    const result = prepareStructuredOutput(removed, plan(removed));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("expected output");
    expect(result.output.safe.headers).toEqual(["ID_ESTUDIO", "Prueba_PCR"]);
    const both = applyExceptionTreatment(selectPatientIdColumn(removed, null), 0, "remove");
    const noId = prepareStructuredOutput(both, plan(both), {
      outputOptions: { studyIdPrefix: "TST", addVisitNumber: true },
    });
    expect(noId.status).toBe("ready");
    if (noId.status !== "ready") throw Error("expected output");
    expect(noId.output.safe.headers).toEqual(["Prueba_PCR"]);
  });
  it("invalidates alias choice when the primary changes and cannot retain a dangling association", () => {
    const c = alias(cfg());
    const cleared = selectPatientIdColumn(c, null);
    expect(cleared.columns[1].effectiveAction).not.toBe("reuse-study-id");
    expect(cleared.actionOverrides[1]).not.toBe("reuse-study-id");
    const switched = selectPatientIdColumn(c, "ID_Paciente");
    expect(switched.columns[1].effectiveAction).toBe("study-id");
    expect(switched.actionOverrides[1]).not.toBe("reuse-study-id");
    expect(switched.columns[0].effectiveAction).not.toBe("reuse-study-id");
  });
  it("rejects a non-patient secondary even through the direct authority", () => {
    const c = overrideColumnClass(cfg(), 2, "identifier");
    expect(() => overrideColumnAction(c, 2, "reuse-study-id")).toThrow();
    expect(() => applyExceptionTreatment(c, 2, "reuse-study-id")).toThrow();
  });
  it("rejects duplicate primary headers instead of choosing the first", () => {
    const c = createStructuredConfiguration(
      { headers: ["NHC", "NHC", "Prueba_PCR"], rows: [["A", "B", 2]] },
      { selectedPatientIdColumn: "NHC" }
    );
    expect(c.patientId.status).toBe("selection-error");
    expect(prepareStructuredOutput(c, plan(c)).status).toBe("blocked");
  });
});

describe.each(["standard", "strict", "external-ai", "longitudinal-research"] as const)(
  "RC-C D06/O03 %s",
  (policyId) => {
    function prepare(rows: StructuredGrid["rows"]) {
      const c = applyExceptionTreatment(
        cfg({ headers: ["NHC", "Nombre", "Prueba_PCR"], rows }),
        1,
        "remove"
      );
      const p = buildStructuredTransformPlan(c, { policyId, jobSeed: "rcc-d06" });
      return prepareStructuredOutput(c, p, {
        outputOptions: { studyIdPrefix: "PAC", addVisitNumber: true },
      });
    }
    it("blocks conflicting names on one NHC even after removing the name column", () => {
      const result = prepare([
        ["1001", "ANA ZAFIRO", 2],
        ["1001", "LUIS AURORA", 3],
      ]);
      expect(result.status).toBe("blocked");
      expect(result.output).toBeNull();
      expect(result.reasons.join(" ")).toMatch(
        /identidad.*(?:conflicto|incompatib)|conflicto.*identidad/i
      );
      expect(result.reasons.join(" ")).not.toMatch(/ANA ZAFIRO|LUIS AURORA|1001/);
    });
    it("keeps legitimate visits and does not link homonyms with different NHC", () => {
      const result = prepare([
        ["1001", "ANA ZAFIRO", 2],
        ["1001", "ANA ZAFIRO", 3],
        ["2002", "ANA ZAFIRO", 4],
      ]);
      expect(result.status).toBe("ready");
      if (result.status !== "ready") throw Error("expected ready");
      expect(result.output.safe.rows.map((r) => r.slice(0, 2))).toEqual([
        ["PAC_001", 1],
        ["PAC_001", 2],
        ["PAC_002", 1],
      ]);
    });
  }
);
