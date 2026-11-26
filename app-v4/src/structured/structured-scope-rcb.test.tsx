import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { createStructuredConfiguration } from "./configuration";
import { StructuredExceptionWorkspace } from "./StructuredExceptionWorkspace";
import { StructuredGroupReview } from "./StructuredGroupReview.c23";

afterEach(cleanup);
function grid(suffix: string) {
  const headers = [
    "NHC",
    "Nombre",
    ...Array.from({ length: 8 }, (_, i) => "NAD_mcf" + (i + 1)),
    ...Array.from({ length: 65 }, (_, i) => "VAR_" + (i + 1)),
  ];
  return createStructuredConfiguration(
    {
      headers,
      rows: [[suffix, "SYNTH_" + suffix, ...headers.slice(2).map(() => 1)]],
    },
    { selectedPatientIdColumn: "NHC" }
  );
}

describe("RC-B F-039 scope-bound advanced review", () => {
  it("does not carry selected columns or a prepared bulk action into a different grid", () => {
    const apply = vi.fn();
    const show = (suffix: string) => (
      <StructuredExceptionWorkspace
        configuration={grid(suffix)}
        exportReadiness={null}
        onOverrideClass={() => {}}
        onApplyBulkActions={apply}
      />
    );
    const { rerender } = render(show("FIRST"));
    const table = screen.getByRole("table", { name: "Tabla de trabajo por excepciones" });
    fireEvent.click(within(table).getByRole("checkbox", { name: "Seleccionar Nombre" }));
    fireEvent.change(screen.getByRole("combobox", { name: /Tratamiento para seleccionadas/i }), {
      target: { value: "remove" },
    });
    expect(screen.getByRole("button", { name: /Aplicar a 1 columna/i })).toBeEnabled();
    rerender(show("SECOND"));
    expect(screen.queryByRole("button", { name: /Aplicar a 1 columna/i })).not.toBeInTheDocument();
    expect(within(table).getByRole("checkbox", { name: "Seleccionar Nombre" })).not.toBeChecked();
    expect(apply).not.toHaveBeenCalled();
  });

  it("revokes pending group confirmation when a different grid replaces the current one", () => {
    const apply = vi.fn();
    const show = (suffix: string) => (
      <StructuredGroupReview
        configuration={grid(suffix)}
        onApplyBulkClasses={apply}
        onUndoBulkClasses={() => {}}
      />
    );
    const { rerender } = render(show("FIRST"));
    fireEvent.click(screen.getByRole("button", { name: /Familia NAD_/i }));
    fireEvent.click(screen.getByRole("button", { name: /Seleccionar candidatas/i }));
    fireEvent.change(screen.getByLabelText(/Clasificación que autorizas/i), {
      target: { value: "sensitive" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Confirmo que las columnas seleccionadas comparten/i })
    );
    expect(screen.getByRole("button", { name: /Confirmar clasificación/i })).toBeEnabled();
    rerender(show("SECOND"));
    const confirm = screen.getByRole("button", { name: /Confirmar clasificación/i });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(apply).not.toHaveBeenCalled();
  });
});
