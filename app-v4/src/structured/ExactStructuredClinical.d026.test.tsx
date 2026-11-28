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
