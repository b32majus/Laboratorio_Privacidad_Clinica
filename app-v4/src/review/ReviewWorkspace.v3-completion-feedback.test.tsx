import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  addManualDetection,
  applyDecision,
  createReviewSession,
  getProgress,
  type ReviewSession,
} from "./review-domain";
import { ReviewWorkspace } from "./ReviewWorkspace";

afterEach(cleanup);

const ORIGINAL = "Paciente Carmen Sánchez. Fecha: 05/01/2024. Localidad ficticia: ALHAMBRA.";
const NAME = ORIGINAL.indexOf("Carmen Sánchez");
const DATE = ORIGINAL.indexOf("05/01/2024");
const base = createReviewSession({
  originalText: ORIGINAL,
  sessionId: "d025-human-feedback",
  detections: [
    { type: "NOMBRE", start: NAME, end: NAME + 14, proposed: "PACIENTE-1" },
    { type: "FECHA", start: DATE, end: DATE + 10, proposed: "01/2024" },
  ],
});

function Harness({
  initial,
  current,
}: {
  initial: ReviewSession;
  current: { current: ReviewSession };
}) {
  const [value, setValue] = useState(initial);
  current.current = value;
  return (
    <ReviewWorkspace
      session={value}
      onDecide={(id, decision, extras) => {
        const next = applyDecision(value, id, decision, extras);
        current.current = next;
        setValue(next);
      }}
      onAddManual={vi.fn()}
    />
  );
}
const source = () => screen.getByRole("group", { name: "Texto del documento con hallazgos" });
const inspector = () => screen.getByRole("complementary", { name: "Inspector del hallazgo" });

describe("D025 UX · comunicar estado de cada palabra y final de revisión", () => {
  it("distingue visualmente Pendiente y Aceptada en el original sin cambiar ni duplicar texto", () => {
    const ref = { current: base };
    render(<Harness initial={base} current={ref} />);
    const pending = within(source()).getByRole("button", { name: /Carmen Sánchez/ });
    expect(pending).toHaveClass("sx-v3-source-status--pending");
    expect(source()).toHaveTextContent("Carmen Sánchez");
    expect(screen.getByText("Pendiente", { selector: ".sx-v3-review-legend-label" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Aceptar detección" }));
    const accepted = within(source()).getByRole("button", { name: /Carmen Sánchez/ });
    const next = within(source()).getByRole("button", { name: /05\/01\/2024/ });
    expect(accepted).toHaveClass("sx-v3-source-status--accepted");
    expect(accepted).toHaveAccessibleName(/Aceptada/);
    expect(next).toHaveClass("sx-v3-source-status--pending");
    expect(next).toHaveAccessibleName(/Pendiente/);
    const findings = screen.getByRole("list", { name: "Hallazgos" });
    expect(within(findings).getByRole("button", { name: /Carmen Sánchez/ })).toHaveClass(
      "sx-v3-finding-status--accepted"
    );
    expect(ref.current.decisions[base.detections[1].id]).toBeUndefined();
  });

  it("al terminar muestra aviso junto al antiguo botón Aceptar y no deja un botón que parece atascado", () => {
    const ref = { current: base };
    render(<Harness initial={base} current={ref} />);
    fireEvent.click(screen.getByRole("button", { name: "Aceptar detección" }));
    expect(screen.queryByRole("status", { name: "Revisión completada" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Aceptar detección" }));
    expect(getProgress(ref.current).pending).toBe(0);
    expect(getProgress(ref.current).canFinalize).toBe(true);
    const complete = within(inspector()).getByRole("status", { name: "Revisión completada" });
    expect(complete).toBeVisible();
    expect(complete).toHaveTextContent("Todas las propuestas revisadas");
    expect(complete).toHaveTextContent("Ver resultado");
    expect(within(inspector()).queryByRole("button", { name: "Aceptar detección" })).toBeNull();
    expect(screen.getByText(/^Sin pendientes\./)).toBeVisible();
    expect(within(inspector()).getByRole("button", { name: "Aplicar modificación" })).toBeEnabled();
    expect(within(source()).getByRole("button", { name: /05\/01\/2024/ })).toHaveClass(
      "sx-v3-source-status--accepted"
    );
  });

  it("no declara finalizado un documento sin propuestas y revoca el aviso si aparece un dato manual pendiente", () => {
    const empty = createReviewSession({
      originalText: ORIGINAL,
      sessionId: "d025-no-findings",
      detections: [],
    });
    const view = render(
      <ReviewWorkspace session={empty} onDecide={vi.fn()} onAddManual={vi.fn()} />
    );
    expect(screen.queryByRole("status", { name: "Revisión completada" })).toBeNull();
    view.rerender(<ReviewWorkspace session={base} onDecide={vi.fn()} onAddManual={vi.fn()} />);
    expect(screen.queryByRole("status", { name: "Revisión completada" })).toBeNull();
    const accepted = applyDecision(
      applyDecision(base, base.detections[0].id, "accepted"),
      base.detections[1].id,
      "accepted"
    );
    view.rerender(<ReviewWorkspace session={accepted} onDecide={vi.fn()} onAddManual={vi.fn()} />);
    expect(screen.getByRole("status", { name: "Revisión completada" })).toBeVisible();
    const pos = ORIGINAL.indexOf("ALHAMBRA");
    const withManual = addManualDetection(accepted, {
      start: pos,
      end: pos + 8,
      type: "UBICACION",
    });
    view.rerender(
      <ReviewWorkspace session={withManual} onDecide={vi.fn()} onAddManual={vi.fn()} />
    );
    expect(getProgress(withManual).pending).toBe(1);
    expect(screen.queryByRole("status", { name: "Revisión completada" })).toBeNull();
  });
});
