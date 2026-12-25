import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import { createStructuredConfiguration } from "./configuration";
import type { StructuredGrid } from "./grid";
import { StructuredConfigureWorkspace } from "./StructuredConfigureWorkspace";
import { deriveStructuredSummary } from "./transformed-dataset";

const HEADERS = [
  "NHC",
  "Nombre",
  "DNI",
  "Direccion",
  "Fecha_Visita",
  "Observaciones",
  "Centro",
  ...Array.from({ length: 73 }, (_, i) => `VARIABLE_T1_${i + 8}`),
];
const GRID: StructuredGrid = {
  headers: HEADERS,
  rows: Array.from({ length: 27 }, (_, i) =>
    HEADERS.map((_, j) =>
      j === 0
        ? `P-${i % 2}`
        : j === 1
          ? "Ana Ficticia"
          : j === 2
            ? "12345678Z"
            : j === 3
              ? "Calle Ejemplo"
              : j === 4
                ? "2026-10-15"
                : j === 5
                  ? "Comentario ficticio"
                  : j === 6
                    ? "Hospital demo"
                    : `dato_${j}`
    )
  ),
};
const config = createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" });
function setup() {
  const bulk = vi.fn();
  const prefix = vi.fn();
  render(
    <StructuredConfigureWorkspace
      configuration={config}
      onSelectSheet={() => {}}
      onOverrideClass={() => {}}
      onOverrideAction={() => {}}
      onApplyBulkActions={bulk}
      onSelectPatientId={() => {}}
      outputOptions={{
        prefix: "PAC",
        prefixResolution: { status: "valid", prefix: "PAC" },
        prefixInvalid: null,
        addVisitNumber: true,
        visitAvailable: true,
        summary: deriveStructuredSummary(config),
        onPrefixChange: prefix,
        onToggleVisitNumber: () => {},
      }}
      exportReadiness={{ ready: false, reasons: ["Quedan decisiones pendientes"] }}
    />
  );
  return { bulk, prefix };
}
afterEach(cleanup);

describe("D025 C2.2 exception-first React surface", () => {
  it("starts with prioritized exceptions; can search and page all columns without rendering every row", () => {
    setup();
    expect(
      screen.getByRole("heading", { name: /Preparar Excel por excepciones/i })
    ).toBeInTheDocument();
    const table = screen.getByRole("table", { name: /Tabla de trabajo por excepciones/i });
    const initial = within(table).getAllByRole("row").length - 1;
    expect(initial).toBeGreaterThan(0);
    expect(initial).toBeLessThan(80);
    expect(screen.getByRole("button", { name: /Prioritarias/i })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    fireEvent.click(screen.getByRole("button", { name: /Todas \(80\)/i }));
    expect(within(table).getAllByRole("row")).toHaveLength(51);
    fireEvent.click(screen.getByRole("button", { name: /Siguiente página de columnas/i }));
    expect(screen.getByText(/51–80 de 80/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: /Buscar columna/i }), {
      target: { value: "DNI" },
    });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByRole("button", { name: "DNI" })).toBeInTheDocument();
    expect(screen.getByText(/80 columnas/i)).toBeInTheDocument();
  });
  it("masks patient values by default and only reveals a bounded local slice", () => {
    setup();
    fireEvent.change(screen.getByRole("searchbox", { name: /Buscar columna/i }), {
      target: { value: "Nombre" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Nombre" }));
    expect(screen.queryByText("Ana Ficticia")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Mostrar valores de esta columna/i }));
    const preview = screen.getByRole("table", { name: /Muestra local de la columna/i });
    expect(within(preview).getAllByRole("row")).toHaveLength(21);
    expect(within(preview).getAllByText("Ana Ficticia").length).toBe(20);
    fireEvent.click(screen.getByRole("button", { name: /Siguientes 20 filas/i }));
    expect(within(preview).getAllByRole("row")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: /Ocultar valores/i }));
    expect(screen.queryByText("Ana Ficticia")).not.toBeInTheDocument();
  });
  it("keeps bulk explicit and bounded by V4, without silently treating remaining columns as safe", () => {
    const { bulk } = setup();
    const table = screen.getByRole("table", { name: /Tabla de trabajo por excepciones/i });
    fireEvent.click(screen.getByRole("button", { name: /Identificadores/i }));
    const patient = within(table).getByRole("checkbox", { name: /Seleccionar NHC/i });
    expect(patient).toBeDisabled();
    fireEvent.click(within(table).getByRole("checkbox", { name: /Seleccionar Nombre/i }));
    // A selected group survives filtering/search; otherwise a 400-column
    // workbook would force the user to locate all members on a single page.
    fireEvent.change(screen.getByRole("searchbox", { name: /Buscar columna/i }), {
      target: { value: "DNI" },
    });
    fireEvent.click(within(table).getByRole("checkbox", { name: /Seleccionar DNI/i }));
    expect(screen.getByText(/2 columnas seleccionadas/i)).toBeInTheDocument();
    const action = screen.getByRole("combobox", { name: /Tratamiento para seleccionadas/i });
    fireEvent.change(action, { target: { value: "remove" } });
    fireEvent.click(screen.getByRole("button", { name: /Aplicar a 2 columnas/i }));
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(bulk).toHaveBeenCalledWith([1, 2], "remove");
    expect(screen.getByText(/sin tratamiento propuesto no significa seguro/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Quedan decisiones pendientes/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Descargar Safe/i })).not.toBeInTheDocument();
  });
});
