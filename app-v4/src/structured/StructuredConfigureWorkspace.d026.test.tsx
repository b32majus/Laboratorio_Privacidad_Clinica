import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { createStructuredConfiguration } from "./configuration";
import { StructuredConfigureWorkspace } from "./StructuredConfigureWorkspace";

afterEach(cleanup);

function prepare(wide: boolean) {
  const headers = [
    "NHC",
    "NAT_DNI",
    "Edad",
    "PCR",
    ...Array.from({ length: wide ? 493 : 2 }, (_, i) => "VAR_" + i),
  ];
  return createStructuredConfiguration({
    headers,
    rows: [headers.map((_, j) => (j === 0 ? "FICTICIO" : j === 1 ? 1234 : j === 2 ? 47 : 1))],
  });
}
function show(wide: boolean) {
  const configuration = prepare(wide);
  const onSelectPatientId = vi.fn();
  const onOverrideClass = vi.fn();
  const result = render(
    <StructuredConfigureWorkspace
      clinicalExceptions
      configuration={configuration}
      onSelectSheet={() => {}}
      onSelectPatientId={onSelectPatientId}
      onOverrideClass={onOverrideClass}
      exportReadiness={{ ready: false, reasons: ["Las columnas pendientes requieren revisión."] }}
    />
  );
  return { ...result, configuration, onSelectPatientId, onOverrideClass };
}

describe("D-026 B2b: real configuration composition without changing V4 authorities", () => {
  it.each([true, false])(
    "shows the advisory panel and one canonical identity panel for wide=%s",
    (wide) => {
      const { container, onSelectPatientId, configuration } = show(wide);
      expect(
        screen.getByRole("heading", { name: "Protege la identidad. Conserva el dato clínico." })
      ).toBeInTheDocument();
      const summary = screen.getByRole("region", { name: "Resumen del análisis" });
      expect(within(summary).getByText(String(configuration.columns.length))).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Campos detectados" })).toHaveTextContent(
        "NAT_DNI"
      );
      expect(container.querySelectorAll("#patient-id-column")).toHaveLength(1);
      fireEvent.change(screen.getByLabelText("Columna de identificación del paciente"), {
        target: { value: "NHC" },
      });
      expect(onSelectPatientId).toHaveBeenCalledWith("NHC");
      const advanced = screen
        .getByText("Revisión avanzada", { selector: "summary" })
        .closest("details")!;
      expect(advanced).not.toHaveAttribute("open");
      expect(advanced).toContainElement(
        wide
          ? advanced.querySelector(".sx-c22-workspace")
          : advanced.querySelector(".sx-v3-structured-grid")
      );
      expect(
        screen.getByRole("region", { name: "Resumen de la configuración estructurada" })
      ).toHaveTextContent(/Exportación estructurada preparada:\s*No/);
      fireEvent.click(screen.getByRole("checkbox", { name: /He revisado las detecciones/i }));
      expect(configuration.exportReady).toBe(false);
      expect(
        screen.getByRole("region", { name: "Resumen de la configuración estructurada" })
      ).toHaveTextContent(/Exportación estructurada preparada:\s*No/);
    }
  );
  it("resets the search, list and confirmation when configuration changes and explains uncertainty", () => {
    const { rerender } = show(false);
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar otras columnas" }), {
      target: { value: "VAR_0" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /He revisado las detecciones/i }));
    const configuration = createStructuredConfiguration({
      headers: ["Fecha", "VAR_0"],
      rows: [["2026-01-01", 1]],
    });
    rerender(
      <StructuredConfigureWorkspace
        clinicalExceptions
        configuration={configuration}
        onSelectSheet={() => {}}
        onSelectPatientId={() => {}}
        onOverrideClass={() => {}}
      />
    );
    expect(screen.getByRole("searchbox", { name: "Buscar otras columnas" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "Consultar todas" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(
      screen.getByRole("checkbox", { name: /He revisado las detecciones/i })
    ).not.toBeChecked();
    expect(screen.getByRole("region", { name: "Campos detectados" })).toHaveTextContent(
      "No se ha podido determinar qué representa la fecha."
    );
  });
  it("shows remaining columns only after an explicit browse or search", () => {
    show(true);
    const section = within(screen.getByRole("region", { name: "Completar la detección" }));
    expect(section.queryByRole("button", { name: "Añadir VAR_0" })).not.toBeInTheDocument();
    expect(section.queryByRole("button", { name: "Página siguiente" })).not.toBeInTheDocument();
    fireEvent.click(section.getByRole("button", { name: "Consultar todas" }));
    expect(section.getByRole("button", { name: "Añadir VAR_0" })).toBeInTheDocument();
    fireEvent.click(section.getByRole("button", { name: "Añadir VAR_0" }));
    expect(
      within(screen.getByRole("region", { name: "Campos detectados" })).getByText("VAR_0")
    ).toBeInTheDocument();
  });
});
