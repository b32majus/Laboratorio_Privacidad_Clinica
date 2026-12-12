import { confirmManualKeeps } from "../structured/manual-keep-confirmation.d026";
import {
  createStructuredConfiguration,
  overrideColumnAction,
  overrideColumnClass,
} from "../structured/configuration";
import { buildStructuredTransformPlan } from "../structured/transform-plan";
import {
  prepareStructuredOutput,
  assessCanonicalStructuredRisk,
} from "../structured/transformed-dataset";
import type { StructuredFreeTextState } from "../structured/free-text";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, it, expect } from "vitest";
import { useJobSession } from "../useJobSession";
import { deriveOutputAuthorization } from "./output-authorization.d026";
import { replaceFreeTextCellSession } from "../structured/free-text";
import { createReviewSession, applyDecision } from "../review/review-domain";
afterEach(cleanup);
async function setup() {
  const { result } = renderHook(() => useJobSession());
  act(() =>
    result.current.create({ type: "files", files: [{ name: "sintetico.xlsx", extension: "xlsx" }] })
  );
  act(() => result.current.navigate("configure"));
  act(() =>
    result.current.installStructuredGrid({
      headers: ["NHC", "DLQI", "Notas"],
      rows: [
        ["FICTICIO_001", 12, "Paciente de 47 años."],
        ["FICTICIO_002", 0, "Paciente de 64 años."],
      ],
    })
  );
  act(() => result.current.selectStructuredPatientId("NHC"));
  act(() => result.current.overrideStructuredColumnAction(2, "process-as-text"));
  act(() => {
    expect(result.current.confirmClinicalPreservation(result.current.structured!, [1], [])).toBe(
      true
    );
  });
  act(() => result.current.navigate("review"));
  await act(async () => {
    await result.current.runStructuredFreeTextReview();
  });
  return result;
}
describe("F3 clinical cell authority", () => {
  it("keeps confirmed columns while reviewing two different cells; rejects stale cell and undo revokes", async () => {
    const r = await setup(),
      cells = r.current.structuredFreeText!.cells;
    if (!cells[0].ok || !cells[1].ok) throw Error("fixture");
    const a = cells[0].session,
      b = cells[1].session,
      da = a.detections.find((d) => d.type === "EDAD")!,
      db = b.detections.find((d) => d.type === "EDAD")!;
    expect(r.current.structured!.plan.columns[1].disposition.kind).toBe(
      "preserve-clinical-pending"
    );
    act(() => r.current.confirmNarrativeExactClinical(b, db.id, "exact-age", "standard"));
    expect(r.current.structuredFreeText!.cells).toBe(cells);
    act(() => r.current.confirmNarrativeExactClinical(a, da.id, "exact-age", "standard"));
    const first = r.current.structuredFreeText!.cells[0];
    act(() => r.current.selectFreeTextCell(1));
    act(() => r.current.confirmNarrativeAgeBand(b, db.id, 5, "standard"));
    expect(r.current.structuredFreeText!.cells[0]).toBe(first);
    const scope = r.current.structured!,
      job = r.current.job!;
    expect(scope.preparation.status).toBe("ready");
    expect(deriveOutputAuthorization(job, { kind: "structured", ...scope }).authorized).toBe(true);
    if (scope.preparation.status !== "ready") throw Error("fixture");
    expect(scope.preparation.output.safe.rows).toEqual([
      ["PAC_001", 1, 12, "Paciente de 47 años."],
      ["PAC_002", 1, 0, "Paciente de 60–64 años."],
    ]);
    const second = r.current.structuredFreeText!.cells[1];
    if (!second.ok) throw Error("fixture");
    act(() => r.current.resetTextDecision(second.session, db.id));
    expect(r.current.job!.outputs.safeOutputReady).toBe(false);
    expect(deriveOutputAuthorization(job, { kind: "structured", ...scope }).authorized).toBe(false);
    act(() => r.current.decide(db.id, "restored"));
    expect(r.current.job!.outputs.safeOutputReady).toBe(false);
    expect(r.current.structured!.plan.columns[1].disposition.kind).toBe(
      "preserve-clinical-pending"
    );
    act(() => r.current.navigate("configure"));
    act(() => r.current.undoClinicalPreservation(r.current.structured!));
    expect(r.current.structured!.preparation.status).toBe("blocked");
  });
  it("rejects a foreign cell session at the domain boundary", async () => {
    const r = await setup(),
      state = r.current.structuredFreeText!;
    expect(() =>
      replaceFreeTextCellSession(
        state,
        2,
        0,
        createReviewSession({ originalText: "Paciente de 64 años.", detections: [] })
      )
    ).toThrow();
  });
  it("reprocessing explicitly discards prior decisions, retains column confirmations", async () => {
    const r = await setup(),
      old = r.current.structuredFreeText!;
    const c = old.cells[0];
    if (!c.ok) throw Error("fixture");
    act(() =>
      r.current.confirmNarrativeExactClinical(
        c.session,
        c.session.detections[0].id,
        "exact-age",
        "standard"
      )
    );
    await act(async () => {
      await r.current.runStructuredFreeTextReview();
    });
    expect(r.current.job!.processing).toBe("succeeded");
    expect(r.current.structuredFreeText).not.toBe(old);
    expect(r.current.structured!.plan.columns[1].disposition.kind).toBe(
      "preserve-clinical-pending"
    );
    expect(r.current.job!.outputs.safeOutputReady).toBe(false);
  });
  it("blocks a narrative original reintroduced in a different retained column", () => {
    const original = "Persona Alfa",
      text = "Paciente: " + original + ".";
    const configuration = overrideColumnAction(
      overrideColumnClass(
        createStructuredConfiguration({
          headers: ["NHC", "Notas", "Variable"],
          rows: [["FICTICIO_001", text, "Referencia " + original]],
        }),
        2,
        "insensitive"
      ),
      1,
      "process-as-text"
    );
    expect(
      confirmManualKeeps(configuration, [2], { jobId: "synthetic", policyId: "standard" })
    ).toBe(true);
    const plan = buildStructuredTransformPlan(configuration, {
      policyId: "standard",
      jobSeed: "synthetic",
    });
    const review = createReviewSession({
      originalText: text,
      detections: [
        { type: "NOMBRE", start: 10, end: 10 + original.length, proposed: "PACIENTE_1" },
      ],
    });
    const session = applyDecision(review, review.detections[0].id, "accepted");
    const state: StructuredFreeTextState = {
      kind: "structured-free-text-state",
      jobId: "synthetic",
      policyId: "standard",
      cells: [
        {
          ok: true,
          cell: { columnIndex: 1, rowIndex: 0, header: "Notas", original: text },
          session,
        },
      ],
    };
    const prep = prepareStructuredOutput(configuration, plan, { freeText: state });
    expect(prep.status).toBe("ready");
    const report = assessCanonicalStructuredRisk(configuration, plan, prep);
    expect(report?.checksPassed).toBe(false);
    expect(report?.findings).toContainEqual({
      code: "direct-original-retained",
      severity: "blocker",
      count: 1,
    });
    expect(
      prepareStructuredOutput(configuration, plan, { freeText: { ...state, jobId: "foreign" } })
        .status
    ).toBe("blocked");
  });
});
