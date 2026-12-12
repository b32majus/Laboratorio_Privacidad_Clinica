import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useJobSession } from "../useJobSession";
import {
  createStructuredConfiguration,
  overrideColumnClass,
  overrideColumnAction,
  selectPatientIdColumn,
} from "./configuration";
import { applyExceptionTreatment } from "./exception-treatment.d026";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput, assessCanonicalStructuredRisk } from "./transformed-dataset";
import {
  confirmManualKeeps,
  manualKeepKind,
  pendingManualKeeps,
  transferManualKeeps,
} from "./manual-keep-confirmation.d026";
const scope = { jobId: "synthetic-confirmation", policyId: "standard" as const };
const plan = (
  c: ReturnType<typeof createStructuredConfiguration>,
  policyId = scope.policyId,
  jobSeed = scope.jobId
) => buildStructuredTransformPlan(c, { policyId, jobSeed });
const grid = {
  headers: ["NHC", "CampoLibre1", "Codigo_Episodio", "ID_Paciente", "Diagnostico"],
  rows: [
    ["P-001", "Carmen Sánchez", "EP-A", "ID-ALT-1", "Asma"],
    ["P-002", "Luis Pérez", "EP-B", "ID-ALT-2", "Asma"],
  ],
};
const start = () => createStructuredConfiguration(grid, { selectedPatientIdColumn: "NHC" });
const generic = () =>
  overrideColumnClass(
    applyExceptionTreatment(applyExceptionTreatment(start(), 2, "pseudonymize"), 3, "remove"),
    1,
    "insensitive"
  );
afterEach(cleanup);
describe("D026 human-confirmed original preservation", () => {
  it("blocks generic textual KEEP before informed confirmation, then honors it with a warning", () => {
    const c = generic();
    expect(manualKeepKind(c, 1)).toBe("generic-text");
    expect(pendingManualKeeps(c, scope)).toEqual([1]);
    expect(plan(c).columns[1].disposition).toMatchObject({
      kind: "unsupported",
      reason: "manual-keep-confirmation-required",
    });
    expect(prepareStructuredOutput(c, plan(c)).status).toBe("blocked");
    expect(confirmManualKeeps(c, [1], scope)).toBe(true);
    const p = plan(c),
      out = prepareStructuredOutput(c, p);
    expect(out.status).toBe("ready");
    if (out.status !== "ready") throw Error("not ready");
    expect(out.output.safe.rows[0]).toContain("Carmen Sánchez");
    expect(assessCanonicalStructuredRisk(c, p, out)?.checksPassed).toBe(true);
    expect(assessCanonicalStructuredRisk(c, p, out)?.findings).toContainEqual({
      code: "manual-keep-confirmed",
      severity: "warning",
      count: 1,
    });
  });
  it("only exempts a confirmed clinical episode, not selected identity or another recognized patient ID", () => {
    let c = overrideColumnClass(start(), 1, "identifier");
    c = overrideColumnClass(c, 2, "insensitive");
    c = overrideColumnClass(c, 3, "insensitive");
    expect(manualKeepKind(c, 2)).toBe("episode");
    expect(confirmManualKeeps(c, [0, 2], scope)).toBe(false);
    expect(confirmManualKeeps(c, [3], scope)).toBe(false);
    expect(plan(c).blockingColumns).toContain(2);
    expect(confirmManualKeeps(c, [2], scope)).toBe(true);
    let p = plan(c),
      out = prepareStructuredOutput(c, p);
    expect(out.status).toBe("ready");
    expect(assessCanonicalStructuredRisk(c, p, out)?.checksPassed).toBe(false);
    const next = applyExceptionTreatment(c, 3, "remove");
    transferManualKeeps(c, next, scope);
    p = plan(next);
    out = prepareStructuredOutput(next, p);
    expect(out.status).toBe("ready");
    if (out.status !== "ready") throw Error("not ready");
    expect(out.output.safe.rows[0]).toContain("EP-A");
    expect(out.output.safe.rows[0]).not.toContain("P-001");
    expect(assessCanonicalStructuredRisk(next, p, out)?.checksPassed).toBe(true);
  });
  it("never waives independent direct signals or a protected original also present in an episode", () => {
    for (const value of ["12345678Z", "persona@example.invalid", "P-001"]) {
      let c = createStructuredConfiguration(
        { headers: ["NHC", "Codigo_Episodio"], rows: [["P-001", value]] },
        { selectedPatientIdColumn: "NHC" }
      );
      c = overrideColumnClass(c, 1, "insensitive");
      expect(confirmManualKeeps(c, [1], scope)).toBe(true);
      const p = plan(c),
        out = prepareStructuredOutput(c, p);
      expect(out.status).toBe("ready");
      expect(assessCanonicalStructuredRisk(c, p, out)?.checksPassed).toBe(false);
    }
    const c = overrideColumnClass(
      createStructuredConfiguration({
        headers: ["CampoLibre1"],
        rows: [["persona@example.invalid"]],
      }),
      0,
      "insensitive"
    );
    expect(confirmManualKeeps(c, [0], scope)).toBe(false);
    expect(plan(c).blockingColumns).toContain(0);
  });
  it("binds confirmation to purpose, job, patient authority and unchanged column decisions", () => {
    const c = generic();
    expect(confirmManualKeeps(c, [1], scope)).toBe(true);
    expect(pendingManualKeeps(c, { ...scope, policyId: "strict" })).toEqual([1]);
    expect(pendingManualKeeps(c, { ...scope, jobId: "another" })).toEqual([1]);
    const changed = overrideColumnClass(c, 1, "sensitive");
    transferManualKeeps(c, changed, scope);
    expect(pendingManualKeeps(changed, scope)).toEqual([1]);
    const changedPatient = selectPatientIdColumn(c, null);
    transferManualKeeps(c, changedPatient, scope);
    expect(pendingManualKeeps(changedPatient, scope)).toEqual([1]);
    const unrelated = overrideColumnAction(c, 2, "remove");
    transferManualKeeps(c, unrelated, scope);
    expect(pendingManualKeeps(unrelated, scope)).toEqual([]);
  });
  it("session cancels without mutation; retains compatible confirmations and re-prompts after purpose change", () => {
    const { result } = renderHook(() => useJobSession());
    act(() =>
      result.current.create({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] })
    );
    act(() => result.current.navigate("configure"));
    act(() =>
      result.current.installStructuredGrid({
        headers: ["NHC", "CampoLibre1", "Codigo_Episodio"],
        rows: [["P-001", "Carmen Sánchez", "EP-A"]],
      })
    );
    act(() => result.current.selectStructuredPatientId("NHC"));
    const before = result.current.structured;
    const cancel = vi.fn(() => false);
    act(() => result.current.overrideStructuredColumn(1, "insensitive", cancel));
    expect(cancel).toHaveBeenCalledOnce();
    expect(result.current.structured).toBe(before);
    const accept = vi.fn((columns: readonly { index: number }[]) => columns.length > 0);
    act(() => result.current.overrideStructuredColumn(1, "insensitive", accept));
    expect(accept).toHaveBeenCalledOnce();
    act(() => result.current.overrideStructuredColumn(2, "insensitive", accept));
    expect(accept).toHaveBeenCalledTimes(2);
    expect(accept.mock.calls[1][0].map((c: { index: number }) => c.index)).toEqual([2]);
    expect(result.current.job?.outputs.safeOutputReady).toBe(true);
    act(() => result.current.updatePolicy("strict"));
    expect(result.current.job?.outputs.safeOutputReady).toBe(false);
    act(() => result.current.updatePolicy("standard"));
    expect(result.current.job?.outputs.safeOutputReady).toBe(false);
    act(() => result.current.reconfirmManualKeeps(accept));
    expect(result.current.job?.outputs.safeOutputReady).toBe(true);
  });
});
