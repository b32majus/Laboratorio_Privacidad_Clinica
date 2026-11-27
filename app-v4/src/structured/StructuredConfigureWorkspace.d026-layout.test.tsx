import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { createStructuredConfiguration } from "./configuration";
import { StructuredConfigureWorkspace } from "./StructuredConfigureWorkspace";

afterEach(cleanup);

function setup() {
  const configuration = createStructuredConfiguration({
    headers: ["NHC", "ID_Paciente", "DNI", "Edad", "Fecha_Visita", "Observaciones", "PCR"],
    rows: [["FICTICIO", 1234, "12345678Z", 47, "2026-01-01", "NOTA_FICTICIA", 1]],
  });
  const onSelectPatientId = vi.fn();
  const rendered = render(
    <StructuredConfigureWorkspace
      clinicalExceptions
      configuration={configuration}
      onSelectSheet={() => {}}
      onSelectPatientId={onSelectPatientId}
      onOverrideClass={() => {}}
      exportReadiness={{ ready: false, reasons: ["Las columnas pendientes requieren revisión."] }}
    />
  );
  return { ...rendered, configuration, onSelectPatientId };
}

describe("D026 B2.1 visual fidelity contract", () => {
  it("renders compact identity and a real two-column layout with the canonical gate summary in the aside", () => {
    const { container, onSelectPatientId } = setup();
    expect(
      screen.getByRole("heading", { name: "Protege la identidad. Conserva el dato clínico." })
    ).toBeInTheDocument();
    const identity = screen.getByRole("region", {
      name: "Autoridad de identificación del paciente",
    });
    expect(identity).toHaveClass("sx-d026-identity");
    expect(container.querySelectorAll("#patient-id-column")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Columna de identificación del paciente"), {
      target: { value: "NHC" },
    });
    expect(onSelectPatientId).toHaveBeenCalledWith("NHC");
    const layout = container.querySelector(".sx-d026-layout")!;
    expect(layout).toContainElement(screen.getByRole("region", { name: "Campos detectados" }));
    expect(layout).toContainElement(screen.getByRole("region", { name: "Completar la detección" }));
    const aside = screen.getByRole("complementary", { name: "Vista previa y comprobación" });
    expect(layout).toContainElement(aside);
    expect(aside).toContainElement(
      screen.getByRole("region", { name: "Resumen de la configuración estructurada" })
    );
    expect(aside).toHaveTextContent(/Exportación estructurada preparada:\s*No/);
    expect(
      within(aside).getByText(/seudonimizado sigue siendo dato personal/i)
    ).toBeInTheDocument();
    expect(screen.queryByText("NOTA_FICTICIA")).not.toBeInTheDocument();
  });
  it("does not show stale unknown-column warnings after canonical clinical preparation", () => {
    const configuration = createStructuredConfiguration({
      headers: ["DLQI", "Edad"],
      rows: [[12, 45]],
    });
    expect(configuration.columnsRequiringReview.length).toBeGreaterThan(0);
    render(
      <StructuredConfigureWorkspace
        clinicalExceptions
        configuration={configuration}
        onSelectSheet={() => {}}
        onSelectPatientId={() => {}}
        onOverrideClass={() => {}}
        exportReadiness={{ ready: true, reasons: [], pendingColumns: 0 }}
      />
    );
    const summary = screen.getByRole("region", {
      name: "Resumen de la configuración estructurada",
    });
    expect(summary).toHaveTextContent(/Columnas que requieren revisión:\s*0/);
    expect(summary).toHaveTextContent(/Exportación estructurada preparada:\s*Sí/);
    expect(within(summary).queryByRole("alert")).toBeNull();
  });
  it("uses comparable rows with separated field information and treatment, preserves the manual path", () => {
    const { container } = setup();
    const row = container.querySelector(".sx-d026-signal-row")!;
    expect(row.querySelector(".sx-d026-signal-info")).not.toBeNull();
    expect(row.querySelector(".sx-d026-signal-controls")).not.toBeNull();
    const section = within(screen.getByRole("region", { name: "Completar la detección" }));
    fireEvent.change(section.getByRole("searchbox", { name: "Buscar otras columnas" }), {
      target: { value: "PCR" },
    });
    fireEvent.click(section.getByRole("button", { name: "Añadir PCR" }));
    expect(
      within(screen.getByRole("region", { name: "Campos detectados" })).getByText("PCR")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Revisión avanzada", { selector: "summary" }).closest("details")
    ).not.toHaveAttribute("open");
  });
});

it("B2 · surfaces the canonical missing primary identity reuse reason by the selector", () => {
  const reason = "La reutilización de identidad no tiene una fuente principal válida.";
  const configuration = createStructuredConfiguration({
    headers: ["NHC", "ID_Paciente"],
    rows: [["SYNTH_1", "SYNTH_A"]],
  });
  render(
    <StructuredConfigureWorkspace
      clinicalExceptions
      configuration={configuration}
      onSelectSheet={() => {}}
      onSelectPatientId={() => {}}
      onOverrideClass={() => {}}
      exportReadiness={{ ready: false, reasons: [reason] }}
    />
  );
  const identity = screen.getByRole("region", { name: "Autoridad de identificación del paciente" });
  expect(within(identity).getByRole("alert")).toHaveTextContent(reason);
  expect(
    screen.getByRole("region", { name: "Resumen de la configuración estructurada" })
  ).toHaveTextContent(reason);
});
