import { confirmManualKeeps } from "../structured/manual-keep-confirmation.d026";
import { describe, it, expect } from "vitest";
import { createStructuredConfiguration } from "../structured/configuration";
import { buildStructuredTransformPlan } from "../structured/transform-plan";
import { prepareStructuredOutput } from "../structured/transformed-dataset";
import { assessStructuredResidualRisk } from "./residual-risk.d026";
describe("D026 E4c full coverage for a wide synthetic table", () => {
  it("inspects 497 columns and 200 linked patients, including contamination in the last cell", () => {
    const headers = ["NHC", ...Array.from({ length: 496 }, (_, i) => "Variable_" + i)];
    const rows = Array.from({ length: 200 }, (_, i) => [
      "FICTICIO_" + String(i).padStart(5, "0"),
      ...Array.from({ length: 496 }, () => "Control estable"),
    ]);
    const overrides = Object.fromEntries(
      headers.slice(1).map((_, i) => [i + 1, "insensitive" as const])
    );
    const start = performance.now();
    const configuration = createStructuredConfiguration(
      { headers, rows },
      { selectedPatientIdColumn: "NHC", overrides }
    );
    expect(
      confirmManualKeeps(
        configuration,
        headers.slice(1).map((_, i) => i + 1),
        { jobId: "large-synthetic", policyId: "standard" }
      )
    ).toBe(true);
    const plan = buildStructuredTransformPlan(configuration, {
      policyId: "standard",
      jobSeed: "large-synthetic",
    });
    const prep = prepareStructuredOutput(configuration, plan);
    if (prep.status !== "ready") throw Error("fixture: " + prep.reasons.join(";"));
    const beforeRisk = performance.now();
    const clean = assessStructuredResidualRisk(configuration, plan, prep.output.safe);
    console.info(
      "LARGE_TABLE",
      JSON.stringify({
        setupMs: Math.round(beforeRisk - start),
        riskMs: Math.round(performance.now() - beforeRisk),
        coverage: clean.coverage,
        findings: clean.findings,
      })
    );
    expect(clean.coverage).toEqual({
      unit: "cells",
      total: 497 * 201,
      inspected: 497 * 201,
      complete: true,
    });
    expect(clean.checksPassed).toBe(true);
    const altered = {
      ...prep.output.safe,
      rows: prep.output.safe.rows.map((row, i) =>
        i === 199 ? [...row.slice(0, -1), "Nota: FICTICIO_00199."] : row
      ),
    };
    const contaminated = assessStructuredResidualRisk(configuration, plan, altered);
    expect(contaminated.coverage.complete).toBe(true);
    expect(contaminated.findings).toContainEqual({
      code: "direct-original-retained",
      severity: "blocker",
      count: 1,
    });
  }, 60000);
});
