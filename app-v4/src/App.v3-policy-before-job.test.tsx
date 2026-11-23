import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { App } from "./App";

afterEach(cleanup);

const NOTE = "Paciente: Carmen Sánchez. Analítica del 05/01/2024.";

describe("D-025 · elección de política antes de crear un trabajo", () => {
  it("permite ver las cuatro políticas, elegir una y cancelar sin crear trabajo", () => {
    render(<App />);
    const select = screen.getByRole("button", { name: "Elegir política" });
    expect(select).toBeVisible();
    fireEvent.click(select);
    const dialog = screen.getByRole("dialog", { name: /cómo utilizarás el resultado/i });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(4);
    for (const name of ["Estándar", "IA externa", "Investigación longitudinal", "Estricta"]) {
      expect(within(dialog).getByRole("radio", { name: new RegExp(name, "i") })).toBeVisible();
    }
    fireEvent.click(within(dialog).getByRole("radio", { name: /IA externa/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Aún no hay trabajo")).toBeVisible();
    expect(screen.getByText(/política para este trabajo/i)).toBeVisible();
    expect(screen.getByText("Estándar", { selector: ".sx-v3-policy-name" })).toBeVisible();
  });

  it("crea con IA externa de manera atómica, y el motor procesa esa política desde el primer intento", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Elegir política" }));
    const dialog = screen.getByRole("dialog", { name: /cómo utilizarás el resultado/i });
    fireEvent.click(within(dialog).getByRole("radio", { name: /IA externa/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Usar esta política" }));
    expect(screen.getByText("IA externa", { selector: ".sx-v3-policy-name" })).toBeVisible();
    expect(screen.getByLabelText("Política de privacidad:")).toHaveValue("external-ai");

    fireEvent.change(screen.getByLabelText("Pegar texto"), { target: { value: NOTE } });
    fireEvent.click(screen.getByRole("button", { name: "Crear trabajo" }));
    const select = screen.getByLabelText("Política de privacidad:") as HTMLSelectElement;
    expect(select).toHaveValue("external-ai");
    await waitFor(
      () => expect(screen.getByRole("list", { name: "Hallazgos" })).toBeInTheDocument(),
      { timeout: 15_000 }
    );
    const date = within(screen.getByRole("list", { name: "Hallazgos" })).getByRole("button", {
      name: /FECHA/,
    });
    fireEvent.click(date);
    const inspector = screen.getByRole("complementary", { name: "Inspector del hallazgo" });
    const title = within(inspector).getByText("Sustitución propuesta");
    expect(title.parentElement?.querySelector("dd")).toHaveTextContent("01/2024");
  });

  it("Borrar sesión restablece la política antes de crear y no conserva el borrador", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Elegir política" }));
    const dialog = screen.getByRole("dialog", { name: /cómo utilizarás el resultado/i });
    fireEvent.click(within(dialog).getByRole("radio", { name: /Investigación longitudinal/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Usar esta política" }));
    expect(
      screen.getByText("Investigación longitudinal", { selector: ".sx-v3-policy-name" })
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Borrar sesión" }));
    expect(screen.getByText("Estándar", { selector: ".sx-v3-policy-name" })).toBeVisible();
    expect(screen.getByText("Aún no hay trabajo")).toBeVisible();
  });

  it("cerrar haciendo clic fuera del diálogo descarta la selección sin crear trabajo", () => {
    render(<App />);
    const trigger = screen.getByRole("button", { name: "Elegir política" });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: /cómo utilizarás el resultado/i });
    fireEvent.click(within(dialog).getByRole("radio", { name: /IA externa/i }));
    const overlay = dialog.parentElement;
    expect(overlay).not.toBeNull();
    fireEvent.mouseDown(overlay!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Estándar", { selector: ".sx-v3-policy-name" })).toBeVisible();
    expect(trigger).toHaveFocus();
  });

  it("no traslada un borrador antiguo de política a un nuevo trabajo", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Elegir política" }));
    const dialog = screen.getByRole("dialog", { name: /cómo utilizarás el resultado/i });
    fireEvent.click(within(dialog).getByRole("radio", { name: /Estricta/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Usar esta política" }));
    expect(screen.getByText("Estricta", { selector: ".sx-v3-policy-name" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Nuevo trabajo" }));
    expect(screen.getByText("Estándar", { selector: ".sx-v3-policy-name" })).toBeVisible();
  });
});
