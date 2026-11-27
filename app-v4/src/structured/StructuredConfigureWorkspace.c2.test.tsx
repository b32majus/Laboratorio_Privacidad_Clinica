import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import { createStructuredConfiguration } from "./configuration";
import type { StructuredGrid } from "./grid";
import { StructuredConfigureWorkspace } from "./StructuredConfigureWorkspace";
import { deriveStructuredSummary } from "./transformed-dataset";

/** D-025 C2: user-approved V3 structured composition; synthetic data only.
 * This is a presentation test. The V4 configuration/Privacy Gate stay the source of truth.
 */
const GRID: StructuredGrid = {
  headers: [
    "NHC",
    "Comentarios",
    "Fecha_Visita",
    ...Array.from({ length: 29 }, (_, i) => `COLUMNA_${i + 4}`),
  ],
  rows: [
    ["P-001", "Nota sintética A", "2026-10-01", ...Array.from({ length: 29 }, () => "dato")],
    ["P-001", "Nota sintética B", "2026-10-11", ...Array.from({ length: 29 }, () => "dato")],
    ["P-002", "Nota sintética C", "2026-10-14", ...Array.from({ length: 29 }, () => "dato")],
  ],
};
const config = createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" });
function renderC2() {
  const onPrefixChange = vi.fn();
  const onToggleVisitNumber = vi.fn();
  const onSelectPatientId = vi.fn();
  render(
    <StructuredConfigureWorkspace
      configuration={config}
      onSelectSheet={() => {}}
      onOverrideClass={() => {}}
      onOverrideAction={() => {}}
      onSelectPatientId={onSelectPatientId}
      outputOptions={{
        prefix: "PAC",
        prefixResolution: { status: "valid", prefix: "PAC" },
        prefixInvalid: null,
        addVisitNumber: true,
        visitAvailable: true,
        summary: deriveStructuredSummary(config),
        onPrefixChange,
        onToggleVisitNumber,
      }}
      exportReadiness={{ ready: false, reasons: ["Requiere revisión"] }}
    />
  );
  return { onPrefixChange, onToggleVisitNumber, onSelectPatientId };
}
afterEach(cleanup);

describe("D-025 C2 approved structured presentation", () => {
  it("shows patient identity, editable study ID and visit numbering as distinct explicit decisions", () => {
    const { onPrefixChange, onToggleVisitNumber, onSelectPatientId } = renderC2();
    expect(
      screen.getByRole("heading", { name: /Identificación del paciente y numeración de visitas/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Identificador de estudio/i })).toBeInTheDocument();
    expect(
      screen.getAllByRole("heading", { name: /Numeración de visitas/i }).length
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText(/Columna de identificación del paciente/i)).toHaveValue("NHC");
    const prefix = screen.getByLabelText(/Prefijo de ID de estudio/i);
    expect(prefix).toHaveValue("PAC");
    fireEvent.change(prefix, { target: { value: "HS1" } });
    expect(onPrefixChange).toHaveBeenCalledWith("HS1");
    expect(screen.getAllByText(/PAC_001/).length).toBeGreaterThan(0);
    const visits = screen.getByLabelText(/numeración de visitas/i);
    expect(visits).toBeChecked();
    fireEvent.click(visits);
    expect(onToggleVisitNumber).toHaveBeenCalledWith(false);
    fireEvent.change(screen.getByLabelText(/Columna de identificación del paciente/i), {
      target: { value: "" },
    });
    expect(onSelectPatientId).toHaveBeenCalledWith(null);
    expect(screen.getByText(/orden de las filas/i)).toBeInTheDocument();
  });
  it("preserves the 32-column comparison and separates derived ID from reviewer treatments", () => {
    renderC2();
    const table = screen.getByRole("table", { name: /lista de clasificación de columnas/i });
    expect(within(table).getAllByRole("row")).toHaveLength(33);
    expect(screen.queryByText("P-001")).not.toBeInTheDocument();
    fireEvent.click(within(table).getByRole("button", { name: "NHC" }));
    const inspector = screen.getByRole("complementary", { name: /inspector de columna/i });
    expect(
      within(inspector).queryByRole("option", {
        name: /Generar ID_ESTUDIO|ID de estudio.*derivado/i,
      })
    ).not.toBeInTheDocument();
    expect(
      within(inspector).getByText(
        /la autoridad de identificación del paciente deriva ID de estudio/i
      )
    ).toBeInTheDocument();
    expect(within(inspector).getByText(/¿Qué significa cada clasificación\?/i)).toBeInTheDocument();
    expect(within(inspector).getByText(/¿Qué hace cada tratamiento\?/i)).toBeInTheDocument();
  });
  it("explains narrative-cell review and shows canonical pending export rather than a simulated ready state", () => {
    renderC2();
    const table = screen.getByRole("table", { name: /lista de clasificación de columnas/i });
    fireEvent.click(within(table).getByRole("button", { name: "Comentarios" }));
    expect(screen.getAllByText(/Revisar el texto de las celdas/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/comentarios u observaciones/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/todas las propuestas revisadas/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Requiere revisión/i).length).toBeGreaterThan(0);
  });
  it("does not suggest PAC IDs when the typed study prefix has been refused", () => {
    render(
      <StructuredConfigureWorkspace
        configuration={config}
        onSelectSheet={() => {}}
        onOverrideClass={() => {}}
        onSelectPatientId={() => {}}
        outputOptions={{
          prefix: "=CMD",
          prefixResolution: { status: "invalid", reason: "El prefijo no es válido." },
          prefixInvalid: "El prefijo no es válido.",
          addVisitNumber: true,
          visitAvailable: true,
          summary: deriveStructuredSummary(config),
          onPrefixChange: () => {},
          onToggleVisitNumber: () => {},
        }}
      />
    );
    expect(
      screen.getByRole("alert", { name: /Prefijo de ID de estudio no válido/i })
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Ejemplo no disponible/)).toHaveLength(2);
    expect(screen.queryByText("PAC_001")).not.toBeInTheDocument();
  });
});

it("B2 · presents the stable patient code and optional visit number as separate columns", () => {
  const props = {
    clinicalExceptions: true,
    configuration: config,
    onSelectSheet: () => {},
    onOverrideClass: () => {},
    onSelectPatientId: () => {},
    outputOptions: {
      prefix: "PAC",
      prefixResolution: { status: "valid" as const, prefix: "PAC" },
      prefixInvalid: null,
      addVisitNumber: true,
      visitAvailable: true,
      summary: deriveStructuredSummary(config),
      onPrefixChange: () => {},
      onToggleVisitNumber: () => {},
    },
  };
  const view = render(<StructuredConfigureWorkspace {...props} />);
  const table = screen.getByRole("table", { name: "Ejemplo de columnas resultantes" });
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent)
  ).toEqual(["ID_ESTUDIO", "Visita_Num"]);
  expect(
    within(table)
      .getAllByRole("cell")
      .map((cell) => cell.textContent)
  ).toEqual(["PAC_001", "1", "PAC_001", "2", "PAC_002", "1"]);
  view.rerender(
    <StructuredConfigureWorkspace
      {...props}
      outputOptions={{ ...props.outputOptions, addVisitNumber: false }}
    />
  );
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent)
  ).toEqual(["ID_ESTUDIO"]);
  expect(
    within(table)
      .getAllByRole("cell")
      .map((cell) => cell.textContent)
  ).toEqual(["PAC_001", "PAC_001", "PAC_002"]);
});
