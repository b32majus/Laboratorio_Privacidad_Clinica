import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import {
  applyStructuredBulkClasses,
  createStructuredConfiguration,
  undoStructuredBulkClasses,
  type StructuredBulkClassUndoEntry,
  type ColumnClass,
} from "./configuration";
import { StructuredConfigureWorkspace } from "./StructuredConfigureWorkspace";
import type { StructuredGrid } from "./grid";

/** Source template belongs in app-v4/src/structured/StructuredConfigureWorkspace.c23.test.tsx. */
const HEADERS = [
  "NHC",
  "Nombre",
  "Fecha_Visita",
  ...Array.from({ length: 8 }, (_, i) => "NAD_mcf" + (i + 1)),
  "NAD_FECHA_CONTROL",
  "NAD_ID_PACIENTE",
  "NAD_NOTA_LIBRE",
  ...Array.from({ length: 5 }, (_, i) => "NAT_mcf" + (i + 1)),
  "NAT_FECHA_NACIMIENTO",
  ...Array.from({ length: 65 }, (_, i) => "VARIABLE_T1_" + String(i + 1)),
];
const GRID: StructuredGrid = {
  headers: HEADERS,
  rows: Array.from({ length: 12 }, (_, i) =>
    HEADERS.map((h, j) => {
      if (h === "NHC") return "FICTICIO_" + (i % 3);
      if (h === "Nombre") return "Persona inventada";
      if (/FECHA/.test(h)) return "2026-02-04";
      if (/NOTA_LIBRE/.test(h)) return "Comentario ficticio confidencial";
      return j > 2 && /^(NAD|NAT)_mcf/.test(h) ? (i + j) % 2 : "dato ilustrativo";
    })
  ),
};
function Harness() {
  const [configuration, setConfiguration] = useState(() =>
    createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" })
  );
  return (
    <StructuredConfigureWorkspace
      configuration={configuration}
      onSelectSheet={() => {}}
      onOverrideClass={() => {}}
      onSelectPatientId={() => {}}
      onApplyBulkClasses={(indices: readonly number[], groupClass: ColumnClass) =>
        setConfiguration((current) => applyStructuredBulkClasses(current, indices, groupClass))
      }
      onUndoBulkClasses={(entries: readonly StructuredBulkClassUndoEntry[]) =>
        setConfiguration((current) => undoStructuredBulkClasses(current, entries))
      }
      exportReadiness={{
        ready: configuration.exportReady,
        reasons: configuration.groupClassifiedIndices.length
          ? ["La clasificación por grupos necesita evaluar el riesgo agregado."]
          : [],
      }}
    />
  );
}
afterEach(cleanup);
describe("C2.3 grouped column review React (approved mock)", () => {
  it("preserves the C2.2 table, reveals suggested families, and leaves exclusions outside bulk", () => {
    render(<Harness />);
    expect(
      screen.getByRole("heading", { name: /Preparar Excel por excepciones/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("table", { name: /Tabla de trabajo por excepciones/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Resolver pendientes por grupos de columnas/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Familia NAD_/i })).toBeInTheDocument();
    expect(screen.getByText(/3 excepciones apartadas/i)).toBeInTheDocument();
    expect(screen.queryByText("Comentario ficticio confidencial")).not.toBeInTheDocument();
    expect(screen.getAllByText(/no equivale|no significa|no demuestra/i).length).toBeGreaterThan(0);
  });
  it("requires explicit selected members, chosen class, and acknowledgement; classification is reversible", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Familia NAD_/i }));
    const confirm = screen.getByRole("button", { name: /Confirmar clasificación/i });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Seleccionar candidatas/i }));
    expect(screen.getByText(/8 columnas seleccionadas/i)).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Clasificación que autorizas/i), {
      target: { value: "sensitive" },
    });
    expect(screen.getByText(/CONSERVAR/i)).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Confirmo que las columnas seleccionadas comparten/i })
    );
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(screen.getByText(/8 columnas clasificadas/i)).toBeInTheDocument();
    expect(screen.getByText(/riesgo agregado/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Deshacer última decisión del grupo/i }));
    expect(screen.getByText(/deshecha|deshecho/i)).toBeInTheDocument();
  });
  it("remembers and undoes each family's last group decision separately", () => {
    render(<Harness />);
    const classify = (family: string, count: number) => {
      fireEvent.click(
        screen.getByRole("button", { name: new RegExp("Familia " + family + "_", "i") })
      );
      fireEvent.click(screen.getByRole("button", { name: /Seleccionar candidatas/i }));
      expect(
        screen.getByText(new RegExp(count + " columnas seleccionadas", "i"))
      ).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText(/Clasificación que autorizas/i), {
        target: { value: "sensitive" },
      });
      fireEvent.click(
        screen.getByRole("checkbox", { name: /Confirmo que las columnas seleccionadas comparten/i })
      );
      fireEvent.click(screen.getByRole("button", { name: /Confirmar clasificación/i }));
    };
    classify("NAD", 8);
    classify("NAT", 5);
    fireEvent.click(screen.getByRole("button", { name: /Familia NAD_/i }));
    const undo = screen.getByRole("button", { name: /Deshacer última decisión del grupo/i });
    expect(undo).toBeEnabled();
    fireEvent.click(undo);
    expect(screen.getByText(/Decisión del grupo deshecha/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Familia NAT_/i }));
    expect(
      screen.getByRole("button", { name: /Deshacer última decisión del grupo/i })
    ).toBeEnabled();
  });
  it("does not allow blanket classification of heterogeneous remainder", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Otras columnas/i }));
    expect(screen.getByText(/no pertenecen a una familia|no hay una familia/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Confirmar clasificación/i })
    ).not.toBeInTheDocument();
  });
});
