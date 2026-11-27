import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { App } from "./App";
import { SYNTHETIC_EXAMPLES } from "./input/synthetic-examples";

afterEach(cleanup);

describe("D-025 · composición Entrada fiel a V3", () => {
  it("oculta los ejemplos por defecto y los revela bajo demanda junto al editor", () => {
    render(<App />);
    fireEvent.click(screen.getByText("Ver ejemplos de uso", { selector: "summary" }));
    const sidebar = screen.getByRole("region", { name: "Ejemplos de uso" });
    expect(sidebar).toBeVisible();
    expect(screen.getByRole("heading", { name: "Entrada de texto" })).toBeVisible();
    for (const example of SYNTHETIC_EXAMPLES) {
      expect(
        within(sidebar).getByRole("button", { name: `${example.label} ${example.description}` })
      ).toBeEnabled();
      expect(
        screen.getAllByRole("button", { name: `${example.label} ${example.description}` })
      ).toHaveLength(1);
    }
    const textarea = screen.getByLabelText("Pegar texto") as HTMLTextAreaElement;
    expect(textarea).toBeEnabled();
    expect(screen.getByText("Política para este trabajo")).toBeVisible();
    expect(screen.getByRole("button", { name: "Crear trabajo" })).toBeEnabled();
    expect(screen.getByText("Aún no hay trabajo")).toBeInTheDocument();
  });

  it("el ejemplo visible rellena el mismo borrador real, sin crear trabajo", () => {
    render(<App />);
    fireEvent.click(screen.getByText("Ver ejemplos de uso", { selector: "summary" }));
    const sidebar = screen.getByRole("region", { name: "Ejemplos de uso" });
    fireEvent.click(
      within(sidebar).getByRole("button", {
        name: `${SYNTHETIC_EXAMPLES[0].label} ${SYNTHETIC_EXAMPLES[0].description}`,
      })
    );
    expect(screen.getByLabelText("Pegar texto")).toHaveValue(SYNTHETIC_EXAMPLES[0].text);
    expect(screen.getByText("Aún no hay trabajo")).toBeInTheDocument();
  });

  it("el modo de archivo mantiene sus controles nativos y es distinto de la entrada de texto", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Archivos y tablas" }));
    expect(screen.getByRole("heading", { name: "Entrada de archivos" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Ejemplos de uso" })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/seleccionar archivos/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Pegar texto")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Texto clínico" }));
    expect(screen.getByRole("heading", { name: "Entrada de texto" })).toBeVisible();
  });
});
