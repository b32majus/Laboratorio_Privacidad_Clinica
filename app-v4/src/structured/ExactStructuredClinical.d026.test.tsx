import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { useJobSession } from "../useJobSession";
import { StructuredClinicalExceptions } from "./StructuredClinicalExceptions.d026";
import { computeStructuredOutput } from "./transformed-dataset";
import { currentClinicalPreservationDecision } from "./clinical-preservation-decision.d026";
import { validateExactStructuredTreatment } from "./exact-clinical.d026";
import { derivePrivacyGateView } from "../privacy-gate/privacyGateModel";
import { deriveOutputAuthorization } from "../privacy-gate/output-authorization.d026";
afterEach(cleanup);
describe("D026 E3b structured exact clinical selections", () => {
  it("composes age, date and clinical decisions, undoes only the selected treatment, and keeps output blocked", () => {
    const { result } = renderHook(() => useJobSession());
    act(() =>
      result.current.create({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] })
    );
    act(() => result.current.navigate("configure"));
    act(() =>
      result.current.installStructuredGrid({
        headers: ["Edad", "Fecha_Visita", "Fecha_Nacimiento", "DLQI"],
        rows: [
          [45, "2024-01-01", "1980-01-01", 10],
          [46, "2025-01-01", "1980-01-01", 0],
        ],
      })
    );
    const draw = () => (
      <StructuredClinicalExceptions
        configuration={result.current.structured!.configuration}
        policyId={result.current.job!.policyId}
        onTreatment={result.current.chooseStructuredExceptionTreatment}
        clinicalPreservation={{
          scope: result.current.structured!,
          decision: result.current.clinicalPreservation,
          onConfirm: result.current.confirmClinicalPreservation,
          onInvalidate: result.current.invalidateClinicalPreservation,
          onUndoClinical: result.current.undoClinicalPreservation,
          exactDecisions: result.current.exactStructuredDecisions,
          onConfirmExact: result.current.confirmExactStructuredClinical,
          onUndoExact: result.current.undoExactStructuredClinical,
        }}
      />
    );
    const v = render(draw());
    const original = result.current.structured!;
    expect(
      within(screen.getByLabelText("Tratamiento Fecha_Nacimiento")).queryByRole("option", {
        name: "Conservar fecha exacta",
      })
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("Tratamiento Edad"), { target: { value: "exact-age" } });
    v.rerender(draw());
    const first = result.current.structured!,
      ageReceipt = result.current.exactStructuredDecisions[0];
    expect(first.plan.columns[0].disposition).toMatchObject({
      kind: "preserve-exact-pending",
      treatment: "exact-age",
    });
    fireEvent.change(screen.getByLabelText("Tratamiento Fecha_Visita"), {
      target: { value: "exact-care-date" },
    });
    v.rerender(draw());
    const panel = within(screen.getByRole("region", { name: "Conservación clínica" }));
    fireEvent.click(panel.getByRole("button", { name: "Seleccionar todas las compatibles" }));
    fireEvent.click(panel.getByRole("checkbox", { name: /Confirmo que las variables/ }));
    fireEvent.click(panel.getByRole("button", { name: "Confirmar conservación clínica" }));
    v.rerender(draw());
    const combined = result.current.structured!;
    expect(combined.plan.columns.map((c) => c.disposition.kind)).toEqual([
      "preserve-exact-pending",
      "preserve-exact-pending",
      expect.any(String),
      "preserve-clinical-pending",
    ]);
    expect(combined.configuration).toBe(original.configuration);
    expect(result.current.exactStructuredDecisions).toHaveLength(2);
    expect(validateExactStructuredTreatment(first, ageReceipt)).toBe(false);
    expect(validateExactStructuredTreatment(combined, ageReceipt)).toBe(true);
    expect(combined.preparation).toMatchObject({ status: "blocked", output: null });
    expect(
      deriveOutputAuthorization(result.current.job!, { kind: "structured", ...combined }).authorized
    ).toBe(false);
    expect(
      derivePrivacyGateView(result.current.job!, null, null, combined).structured?.reasons.join(" ")
    ).toContain("Conservación exacta");
    expect(() =>
      computeStructuredOutput(combined.configuration, { ...combined.plan, dispositionsReady: true })
    ).toThrow();
    fireEvent.change(screen.getByLabelText("Tratamiento Edad"), { target: { value: "" } });
    v.rerender(draw());
    expect(result.current.exactStructuredDecisions.map((r) => r.columnIndex)).toEqual([1]);
    expect(result.current.clinicalPreservation).not.toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "Deshacer conservación clínica" }));
    v.rerender(draw());
    expect(result.current.clinicalPreservation).toBeNull();
    expect(result.current.exactStructuredDecisions.map((r) => r.columnIndex)).toEqual([1]);
    const stale = result.current.structured!;
    act(() => result.current.updatePolicy("strict"));
    v.rerender(draw());
    expect(result.current.exactStructuredDecisions).toEqual([]);
    expect(
      within(screen.getByLabelText("Tratamiento Edad")).queryByRole("option", {
        name: "Conservar edad exacta",
      })
    ).toBeNull();
    act(() => {
      expect(result.current.confirmExactStructuredClinical(stale, 0, "exact-age")).toBe(false);
    });
  });
});

describe("Astra A02 · explicit bulk precision scope", () => {
  it.each([
    ["standard", [1, 2, 3]],
    ["external-ai", [1]],
    ["strict", []],
    ["longitudinal-research", []],
  ] as const)("shows and verifies the exact scope under %s", (policyId, indices) => {
    const { result } = renderHook(() => useJobSession());
    act(() =>
      result.current.create(
        { type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] },
        policyId
      )
    );
    act(() => result.current.navigate("configure"));
    act(() =>
      result.current.installStructuredGrid({
        headers: ["NHC", "Edad", "Fecha_Visita", "Fecha_Alta", "Peso_Kg"],
        rows: [["SINT-P01", 45, "2024-01-01", "2024-01-03", 70]],
      })
    );
    act(() => result.current.selectStructuredPatientId("NHC"));
    const scope = result.current.structured!;
    // A mismatched scope must not change anything, even when some exacts
    // are eligible (or when a restricted policy permits none).
    act(() =>
      expect(result.current.applyRecommendedClinicalTreatments(scope, [], [99])).toBe(false)
    );
    expect(result.current.structured).toBe(scope);
    expect(result.current.exactStructuredDecisions).toEqual([]);
    const draw = () => (
      <StructuredClinicalExceptions
        configuration={result.current.structured!.configuration}
        policyId={policyId}
        onTreatment={result.current.chooseStructuredExceptionTreatment}
        clinicalPreservation={{
          scope: result.current.structured!,
          decision: result.current.clinicalPreservation,
          onConfirm: result.current.confirmClinicalPreservation,
          onApplyRecommendations: result.current.applyRecommendedClinicalTreatments,
          onInvalidate: result.current.invalidateClinicalPreservation,
          exactDecisions: result.current.exactStructuredDecisions,
          onConfirmExact: result.current.confirmExactStructuredClinical,
        }}
      />
    );
    const v = render(draw());
    const disclosure = screen.queryByLabelText("Datos que se conservarán exactos");
    if (indices.length) {
      expect(disclosure).toBeInTheDocument();
      for (const i of indices)
        expect(within(disclosure!).getByText(scope.configuration.grid.headers[i])).toBeVisible();
      expect(within(disclosure!).queryByText("Fecha_Nacimiento")).toBeNull();
    } else expect(disclosure).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: indices.length
          ? "Aplicar propuestas recomendadas y confirmar datos exactos indicados"
          : "Aplicar propuestas recomendadas",
      })
    );
    v.rerender(draw());
    expect(result.current.exactStructuredDecisions.map((r) => r.columnIndex)).toEqual([...indices]);
    expect(screen.queryByText("No se pudo completar la confirmación.")).toBeNull();
  });
});

it("Astra A03 · a configuration change retains only compatible drafts, never old authorization", () => {
  const { result } = renderHook(() => useJobSession());
  act(() =>
    result.current.create({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] })
  );
  act(() => result.current.navigate("configure"));
  act(() =>
    result.current.installStructuredGrid({
      headers: ["NHC", "Edad", "Fecha_Visita", "Peso_Kg", "Tension_Arterial"],
      rows: [
        ["SINT-P01", 45, "2024-01-01", 70, "120/80"],
        ["SINT-P02", 46, "2024-01-02", 72, "12345678Z"],
      ],
    })
  );
  act(() => result.current.selectStructuredPatientId("NHC"));
  act(() =>
    expect(
      result.current.applyRecommendedClinicalTreatments(result.current.structured!, [], [1, 2])
    ).toBe(true)
  );
  const before = result.current.structured!;
  const old = result.current.exactStructuredDecisions[0];
  const priorClinical = result.current.clinicalPreservation!;
  expect(priorClinical.columns.map((c) => c.columnIndex)).toEqual([3]);
  act(() => result.current.chooseStructuredExceptionTreatment(4, "remove"));
  const changed = result.current.structured!;
  expect(result.current.exactStructuredDecisions).toEqual([]);
  expect(result.current.clinicalPreservation).toBeNull();
  expect(result.current.clinicalReconfirmationChoices.map((c) => c.index).sort()).toEqual([
    1, 2, 3,
  ]);
  expect(validateExactStructuredTreatment(before, old)).toBe(false);
  expect(validateExactStructuredTreatment(changed, old)).toBe(false);
  expect(
    deriveOutputAuthorization(result.current.job!, { kind: "structured", ...changed }).authorized
  ).toBe(false);
  act(() =>
    expect(result.current.applyRecommendedClinicalTreatments(changed, [], [1], "reconfirm")).toBe(
      false
    )
  );
  expect(result.current.structured).toBe(changed);
  act(() =>
    expect(
      result.current.applyRecommendedClinicalTreatments(changed, [], [1, 2], "reconfirm")
    ).toBe(true)
  );
  expect(result.current.clinicalReconfirmationChoices).toEqual([]);
  expect(result.current.exactStructuredDecisions.map((c) => c.columnIndex)).toEqual([1, 2]);
  expect(result.current.exactStructuredDecisions[0]).not.toBe(old);
  expect(result.current.structured!.configuration.columns[4].effectiveAction).toBe("remove");
  act(() => result.current.chooseStructuredExceptionTreatment(1, "age-band-10"));
  expect(result.current.clinicalReconfirmationChoices.map((c) => c.index).sort()).toEqual([2, 3]);
  act(() => result.current.updatePolicy("strict"));
  expect(result.current.clinicalReconfirmationChoices).toEqual([]);
  expect(result.current.exactStructuredDecisions).toEqual([]);
});

it("Astra residual · failed combined confirmation preserves all original choices and receipts", () => {
  const { result } = renderHook(() => useJobSession());
  act(() =>
    result.current.create({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] })
  );
  act(() => result.current.navigate("configure"));
  act(() =>
    result.current.installStructuredGrid({
      headers: ["NHC", "Edad", "Peso_Kg", "DNI", "Diagnostico"],
      rows: [["SINT-P01", 45, 70, "12345678Z", "Asma"]],
    })
  );
  act(() => result.current.selectStructuredPatientId("NHC"));
  act(() =>
    expect(result.current.confirmClinicalPreservation(result.current.structured!, [2], [])).toBe(
      true
    )
  );
  act(() =>
    expect(
      result.current.confirmExactStructuredClinical(result.current.structured!, 1, "exact-age")
    ).toBe(true)
  );
  const before = result.current.structured!,
    job = result.current.job!,
    clinical = result.current.clinicalPreservation!,
    exact = result.current.exactStructuredDecisions;
  // The pending ordinary recommendations change DNI and Diagnostico. An
  // excluded member of the previous clinical receipt makes the combined
  // receipt invalid: nothing may be published, including the ordinary edits.
  act(() => expect(result.current.applyRecommendedClinicalTreatments(before, [2], [])).toBe(false));
  expect(result.current.structured).toBe(before);
  expect(result.current.job).toBe(job);
  expect(result.current.clinicalPreservation).toBe(clinical);
  expect(result.current.exactStructuredDecisions).toBe(exact);
  expect(currentClinicalPreservationDecision(before, clinical)).toBe(clinical);
  expect(validateExactStructuredTreatment(before, exact[0])).toBe(true);
  expect(result.current.clinicalReconfirmationChoices).toEqual([]);
  act(() => expect(result.current.applyRecommendedClinicalTreatments(before, [], [])).toBe(true));
  const next = result.current.structured!;
  expect(next.configuration.columns[3].effectiveAction).toBe("remove");
  expect(next.configuration.columns[4].effectiveAction).toBe("process-as-text");
  expect(currentClinicalPreservationDecision(before, clinical)).toBeNull();
  expect(validateExactStructuredTreatment(before, exact[0])).toBe(false);
  expect(validateExactStructuredTreatment(next, result.current.exactStructuredDecisions[0])).toBe(
    true
  );
  expect(next.preparation.status).toBe("blocked");
});
