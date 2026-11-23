import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { createReviewSession } from "./review-domain";
import { ReviewWorkspace } from "./ReviewWorkspace";

afterEach(cleanup);
const ORIGINAL = "Paciente: Carmen Sánchez. Teléfono 612345678. Fecha: 05/01/2024.";
const NAME = ORIGINAL.indexOf("Carmen Sánchez");
const PHONE = ORIGINAL.indexOf("612345678");
const DATE = ORIGINAL.indexOf("05/01/2024");
function makeSession() {
  return createReviewSession({
    originalText: ORIGINAL,
    sessionId: "d025-v3-layout",
    detections: [
      { type: "NOMBRE", start: NAME, end: NAME + 14, proposed: "PACIENTE-1" },
      { type: "TELEFONO", start: PHONE, end: PHONE + 9, proposed: "" },
      { type: "FECHA", start: DATE, end: DATE + 10, proposed: "01/2024" },
    ],
  });
}

describe("D025 C · Revisión V3, sobre autoridad V4", () => {
  it("muestra un solo panel de hallazgos, documento y decisiones con las pestañas móviles aprobadas", () => {
    const s = makeSession();
    render(<ReviewWorkspace session={s} onDecide={vi.fn()} onAddManual={vi.fn()} />);
    const workspace = screen.getByRole("region", { name: "Espacio de revisión" });
    const layout = workspace.querySelector(".sx-v3-review-layout");
    expect(layout).toBeInTheDocument();
    expect(
      layout?.querySelector(".sx-v3-review-aside [aria-label='Lista de hallazgos']")
    ).toBeTruthy();
    expect(layout?.querySelector(".sx-v3-review-main [aria-label='Documento']")).toBeTruthy();
    expect(
      layout?.querySelector(".sx-v3-review-main [aria-label='Inspector del hallazgo']")
    ).toBeTruthy();
    expect(screen.getAllByRole("list", { name: "Hallazgos" })).toHaveLength(1);
    expect(screen.getAllByRole("complementary", { name: "Inspector del hallazgo" })).toHaveLength(
      1
    );
    expect(
      screen.getByRole("group", { name: "Texto del documento con hallazgos" })
    ).toHaveTextContent("Carmen Sánchez");
    const tabs = screen.getByRole("group", { name: "Vista móvil de revisión" });
    const document = within(tabs).getByRole("button", { name: "Documento" });
    const findings = within(tabs).getByRole("button", { name: /Hallazgos/ });
    expect(document).toHaveAttribute("aria-pressed", "true");
    expect(findings).toHaveTextContent("3");
    expect(workspace).toHaveTextContent("Pendientes de revisar: 3.");
    expect(s.decisions).toEqual({});
  });

  it("si hay borrador sin guardar, el rechazo desde Hallazgos muestra el aviso y conserva la entidad", () => {
    const session = makeSession();
    const decide = vi.fn();
    render(<ReviewWorkspace session={session} onDecide={decide} onAddManual={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Sustitución"), { target: { value: "NO GUARDAR" } });
    const tabs = screen.getByRole("group", { name: "Vista móvil de revisión" });
    fireEvent.click(within(tabs).getByRole("button", { name: /Hallazgos/ }));
    fireEvent.click(
      within(screen.getByRole("list", { name: "Hallazgos" })).getByRole("button", {
        name: /612345678/,
      })
    );
    const layout = screen
      .getByRole("region", { name: "Espacio de revisión" })
      .querySelector(".sx-v3-review-layout");
    expect(layout).toHaveAttribute("data-mobile-view", "document");
    const inspector = screen.getByRole("complementary", { name: "Inspector del hallazgo" });
    expect(inspector).toHaveFocus();
    expect(inspector).toHaveTextContent("Carmen Sánchez");
    expect(screen.getByRole("alert")).toHaveTextContent("borrador sin guardar");
    expect(screen.getByLabelText("Sustitución")).toHaveValue("NO GUARDAR");
    expect(decide).not.toHaveBeenCalled();
    expect(session.decisions).toEqual({});
  });

  it("desde Documento permite volver al panel Hallazgos con foco y sin decidir", () => {
    const session = makeSession();
    const decide = vi.fn();
    render(<ReviewWorkspace session={session} onDecide={decide} onAddManual={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Volver a hallazgos" }));
    const layout = screen
      .getByRole("region", { name: "Espacio de revisión" })
      .querySelector(".sx-v3-review-layout");
    expect(layout).toHaveAttribute("data-mobile-view", "findings");
    expect(screen.getByRole("region", { name: "Lista de hallazgos" })).toHaveFocus();
    expect(decide).not.toHaveBeenCalled();
  });

  it("pestañas y selección usan el mismo hallazgo canónico sin aprobarlo", () => {
    const session = makeSession();
    const decide = vi.fn();
    render(<ReviewWorkspace session={session} onDecide={decide} onAddManual={vi.fn()} />);
    const tabs = screen.getByRole("group", { name: "Vista móvil de revisión" });
    const findings = within(tabs).getByRole("button", { name: /Hallazgos/ });
    const document = within(tabs).getByRole("button", { name: "Documento" });
    fireEvent.click(findings);
    const layout = screen
      .getByRole("region", { name: "Espacio de revisión" })
      .querySelector(".sx-v3-review-layout");
    expect(findings).toHaveAttribute("aria-pressed", "true");
    expect(layout).toHaveAttribute("data-mobile-view", "findings");
    fireEvent.click(
      within(screen.getByRole("list", { name: "Hallazgos" })).getByRole("button", {
        name: /612345678/,
      })
    );
    expect(layout).toHaveAttribute("data-mobile-view", "document");
    expect(document).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("complementary", { name: "Inspector del hallazgo" })).toHaveTextContent(
      "612345678"
    );
    expect(decide).not.toHaveBeenCalled();
    expect(session.decisions).toEqual({});
  });
});
