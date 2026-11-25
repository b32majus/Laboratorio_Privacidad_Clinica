import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { createStructuredConfiguration } from "./configuration";
import { StructuredClinicalExceptions } from "./StructuredClinicalExceptions.d026";

const headers = [
  "NHC",
  "Edad",
  "NAT_DNI",
  "PCR",
  "Observaciones",
  ...Array.from({ length: 492 }, (_, i) => "VAR_" + i),
];
const rows = Array.from({ length: 4 }, (_, i) =>
  headers.map((_, j) =>
    j === 0
      ? "FICTICIO" + i
      : j === 1
        ? 45
        : j === 2
          ? 1234
          : j === 4
            ? "NOTA_SINTETICA_NO_MOSTRAR"
            : j % 2
  )
);
const make = () => createStructuredConfiguration({ headers, rows });
afterEach(cleanup);

describe("D-026 B2a: advisory review panel", () => {
  it("shows actual counts and only detected columns, without raw cell values or export permission", () => {
    const config = make();
    const before = JSON.stringify(config);
    render(<StructuredClinicalExceptions configuration={config} />);
    const summary = within(screen.getByRole("region", { name: "Resumen del análisis" }));
    expect(summary.getByText("497")).toBeInTheDocument();
    expect(summary.getByText("4")).toBeInTheDocument();
    expect(summary.getByText("493")).toBeInTheDocument();
    const detections = within(screen.getByRole("region", { name: "Campos detectados" }));
    for (const h of ["NHC", "Edad", "NAT_DNI", "Observaciones"])
      expect(detections.getByText(h)).toBeInTheDocument();
    expect(detections.queryByText("PCR")).not.toBeInTheDocument();
    expect(screen.queryByText(/NOTA_SINTETICA_NO_MOSTRAR|FICTICIO0/)).not.toBeInTheDocument();
    expect(screen.getByText(/no equivale a.*segur/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /descargar|exportar/i })).not.toBeInTheDocument();
    expect(JSON.stringify(config)).toBe(before);
  });
  it("searches the entire remaining inventory, adds and undoes a manual exception", () => {
    render(<StructuredClinicalExceptions configuration={make()} />);
    const search = screen.getByRole("searchbox", { name: "Buscar otras columnas" });
    fireEvent.change(search, { target: { value: "VAR_491" } });
    fireEvent.click(screen.getByRole("button", { name: "Añadir VAR_491" }));
    expect(
      within(screen.getByRole("region", { name: "Campos detectados" })).getByText("VAR_491")
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Resumen del análisis" })).getByText("5")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Deshacer VAR_491" }));
    expect(
      within(screen.getByRole("region", { name: "Campos detectados" })).queryByText("VAR_491")
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Añadir VAR_491" })).toBeInTheDocument();
  });
  it("keeps acknowledgement advisory, invalidates it on add/undo and a new grid", () => {
    const c = make();
    const { rerender } = render(<StructuredClinicalExceptions configuration={c} />);
    const ack = () => screen.getByRole("checkbox", { name: /He revisado las detecciones/i });
    fireEvent.click(ack());
    expect(ack()).toBeChecked();
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar otras columnas" }), {
      target: { value: "PCR" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Añadir PCR" }));
    expect(ack()).not.toBeChecked();
    fireEvent.click(ack());
    fireEvent.click(screen.getByRole("button", { name: "Deshacer PCR" }));
    expect(ack()).not.toBeChecked();
    fireEvent.click(ack());
    rerender(
      <StructuredClinicalExceptions
        configuration={createStructuredConfiguration({
          headers: ["NHC", "Otro"],
          rows: [["FICTICIO", 2]],
        })}
      />
    );
    expect(ack()).not.toBeChecked();
    expect(screen.queryByText("NAT_DNI")).not.toBeInTheDocument();
  });
  it("bounds displayed search matches and pages them without losing access to any column", () => {
    render(<StructuredClinicalExceptions configuration={make()} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar otras columnas" }), {
      target: { value: "VAR_" },
    });
    const buttons = () => screen.getAllByRole("button", { name: /^Añadir VAR_/ });
    expect(buttons().length).toBeLessThanOrEqual(50);
    expect(buttons().length).toBeGreaterThan(0);
    const first = buttons()[0].textContent;
    fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
    expect(buttons()[0].textContent).not.toBe(first);
  });
});
