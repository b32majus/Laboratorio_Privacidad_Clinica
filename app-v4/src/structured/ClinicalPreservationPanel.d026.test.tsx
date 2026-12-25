import { afterEach, describe, expect, it } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useJobSession } from "../useJobSession";
import { StructuredClinicalExceptions } from "./StructuredClinicalExceptions.d026";
const grid = {
  headers: ["DLQI", "IMC", "Campo_Extra", "NHC"],
  rows: [
    [12, 24, 1, "SINT_1"],
    [0, 23, 0, "SINT_2"],
  ],
};
afterEach(cleanup);
function setup() {
  const { result } = renderHook(() => useJobSession());
  act(() =>
    result.current.create({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] })
  );
  act(() => result.current.navigate("configure"));
  act(() => result.current.installStructuredGrid(grid));
  const draw = () => (
    <StructuredClinicalExceptions
      configuration={result.current.structured!.configuration}
      policyId={result.current.job!.policyId}
      clinicalPreservation={{
        scope: result.current.structured!,
        decision: result.current.clinicalPreservation,
        onConfirm: result.current.confirmClinicalPreservation,
        onInvalidate: result.current.invalidateClinicalPreservation,
      }}
    />
  );
  return { result, draw };
}
describe("D026 E2b production bridge and visible preservation selection", () => {
  it("selects compatible columns collectively, excludes one, confirms explicitly, undoes without enabling Safe", () => {
    const { result, draw } = setup();
    const view = render(draw());
    const panel = within(screen.getByRole("region", { name: "Conservación clínica" }));
    const confirm = () => panel.getByRole("button", { name: "Confirmar conservación clínica" });
    expect(confirm()).toBeDisabled();
    expect(panel.queryByText("Campo_Extra")).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "Seleccionar todas las compatibles" }));
    fireEvent.click(panel.getByRole("checkbox", { name: /^IMC/ }));
    expect(panel.getByText("1 seleccionadas de 2 compatibles.")).toBeInTheDocument();
    fireEvent.click(panel.getByRole("checkbox", { name: /Confirmo que las variables/ }));
    fireEvent.click(confirm());
    view.rerender(draw());
    expect(result.current.clinicalPreservation?.columns).toEqual([
      { columnIndex: 0, schemaId: "dlqi" },
    ]);
    expect(panel.getByRole("status")).toHaveTextContent("pendiente de comprobación");
    expect(result.current.structured?.configuration.columns[0].effectiveClass).toBe("unknown");
    expect(result.current.structured?.plan.columns[0].disposition.kind).toBe(
      "preserve-clinical-pending"
    );
    expect(result.current.structured?.plan.columns[1].disposition.kind).toBe("unsupported");
    expect(result.current.structured?.preparation.reasons.join(" ")).toContain(
      "Conservación clínica confirmada"
    );

    expect(result.current.job?.outputs.safeOutputReady).toBe(false);
    fireEvent.click(panel.getByRole("button", { name: "Deshacer conservación clínica" }));
    view.rerender(draw());
    expect(result.current.clinicalPreservation).toBeNull();
    expect(result.current.structured?.plan.columns[0].disposition.kind).toBe("unsupported");
    expect(confirm()).toBeDisabled();
  });
  it("invalidates manual marks, source, options and policy; stale callbacks cannot confirm", () => {
    const { result, draw } = setup();
    const view = render(draw());
    let scope = result.current.structured!;
    act(() => {
      expect(result.current.confirmClinicalPreservation(scope, [0, 1], [])).toBe(true);
    });
    view.rerender(draw());
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar otras columnas" }), {
      target: { value: "DLQI" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Añadir DLQI" }));
    view.rerender(draw());
    expect(result.current.clinicalPreservation).toBeNull();
    act(() => {
      expect(result.current.confirmClinicalPreservation(scope, [0], [])).toBe(false);
    });
    const panel = within(screen.getByRole("region", { name: "Conservación clínica" }));
    expect(panel.queryByRole("checkbox", { name: /^DLQI/ })).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "Seleccionar todas las compatibles" }));
    fireEvent.click(panel.getByRole("checkbox", { name: /Confirmo que las variables/ }));
    fireEvent.click(panel.getByRole("button", { name: "Confirmar conservación clínica" }));
    view.rerender(draw());
    expect(result.current.clinicalPreservation?.columns).toEqual([
      { columnIndex: 1, schemaId: "bmi" },
    ]);
    act(() => result.current.setStructuredStudyIdPrefix("HS1"));
    expect(result.current.clinicalPreservation).toBeNull();
    act(() => {
      expect(result.current.confirmClinicalPreservation(scope, [0], [])).toBe(false);
    });
    scope = result.current.structured!;
    act(() => {
      expect(result.current.confirmClinicalPreservation(scope, [1], [])).toBe(true);
    });
    act(() => result.current.updatePolicy("strict"));
    expect(result.current.clinicalPreservation).toBeNull();
    act(() => {
      expect(result.current.confirmClinicalPreservation(scope, [1], [])).toBe(false);
    });
    scope = result.current.structured!;
    act(() => {
      expect(result.current.confirmClinicalPreservation(scope, [1], [])).toBe(true);
    });
    act(() => result.current.installStructuredGrid({ headers: ["DLQI"], rows: [[4]] }));
    expect(result.current.clinicalPreservation).toBeNull();
    act(() => {
      expect(result.current.confirmClinicalPreservation(scope, [1], [])).toBe(false);
    });
    act(() => result.current.clear());
    expect(result.current.clinicalPreservation).toBeNull();
  });
});
