import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  applyDecision,
  createReviewSession,
  getFinalText,
  getProgress,
  type ReviewSession,
} from "./review-domain";
import { ReviewWorkspace } from "./ReviewWorkspace";

afterEach(cleanup);

const TOKENS = Array.from({ length: 24 }, (_, i) => `DATOS_${String(i + 1).padStart(2, "0")}`);
const SOURCE = TOKENS.join(" | ");
const session = createReviewSession({
  originalText: SOURCE,
  sessionId: "d025-24-real",
  detections: TOKENS.map((token, i) => ({
    type: "IDENTIFICADOR",
    start: SOURCE.indexOf(token),
    end: SOURCE.indexOf(token) + token.length,
    proposed: `ID-${i + 1}`,
  })),
});

function Harness({
  initial,
  current,
}: {
  initial: ReviewSession;
  current: { current: ReviewSession };
}) {
  const [review, setReview] = useState(initial);
  current.current = review;
  return (
    <ReviewWorkspace
      session={review}
      onDecide={(id, decision, extras) => {
        const next = applyDecision(review, id, decision, extras);
        current.current = next;
        setReview(next);
      }}
      onAddManual={vi.fn()}
    />
  );
}

function inspector() {
  return screen.getByRole("complementary", { name: "Inspector del hallazgo" });
}

describe("D-025 C2 · aceptar y avanzar en ReviewSession REAL", () => {
  it("con 24 datos reales, aceptar el primero selecciona el siguiente sin aceptarlo", () => {
    const ref = { current: session };
    render(<Harness initial={session} current={ref} />);
    expect(within(inspector()).getByText("DATOS_01", { selector: "code" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Aceptar propuesta" }));
    expect(within(inspector()).getByText("DATOS_02", { selector: "code" })).toBeInTheDocument();
    expect(getProgress(ref.current).accepted).toBe(1);
    expect(getProgress(ref.current).pending).toBe(23);
    expect(Object.keys(ref.current.decisions)).toHaveLength(1);
    const list = screen.getByRole("list", { name: "Hallazgos" });
    expect(within(list).getByRole("button", { name: /DATOS_02/ })).toHaveAttribute(
      "aria-current",
      "true"
    );
    expect(within(list).getByRole("button", { name: /DATOS_02/ })).toHaveTextContent("Pendiente");
  });

  it("24 aceptaciones son 24 actos humanos, sin decisión automática sobre el siguiente", () => {
    const ref = { current: session };
    render(<Harness initial={session} current={ref} />);
    const accept = screen.getByRole("button", { name: "Aceptar propuesta" });
    for (let i = 0; i < TOKENS.length; i++) {
      expect(within(inspector()).getByText(TOKENS[i], { selector: "code" })).toBeInTheDocument();
      expect(getProgress(ref.current).accepted).toBe(i);
      fireEvent.click(accept);
      expect(getProgress(ref.current).accepted).toBe(i + 1);
      expect(Object.keys(ref.current.decisions)).toHaveLength(i + 1);
    }
    expect(getProgress(ref.current).pending).toBe(0);
    expect(getProgress(ref.current).canFinalize).toBe(true);
    expect(within(inspector()).getByText("DATOS_24", { selector: "code" })).toBeInTheDocument();
    expect(getFinalText(ref.current)).toContain("ID-24");
    expect(screen.getByText(/^Sin pendientes\./)).toBeVisible();
  });

  it("un doble clic del ratón no acepta involuntariamente dos hallazgos consecutivos", () => {
    const ref = { current: session };
    render(<Harness initial={session} current={ref} />);
    const accept = screen.getByRole("button", { name: "Aceptar propuesta" });
    fireEvent.click(accept, { detail: 1 });
    expect(getProgress(ref.current).accepted).toBe(1);
    expect(within(inspector()).getByText("DATOS_02", { selector: "code" })).toBeInTheDocument();
    fireEvent.click(accept, { detail: 2 });
    expect(getProgress(ref.current).accepted).toBe(1);
    expect(ref.current.decisions[session.detections[1].id]).toBeUndefined();
    expect(within(inspector()).getByText("DATOS_02", { selector: "code" })).toBeInTheDocument();
  });

  it("permite activar otro botón con detail=2 sin confundirlo con un doble clic de aceptar", () => {
    const ref = { current: session };
    render(<Harness initial={session} current={ref} />);
    const list = screen.getByRole("list", { name: /^Hallazgos$/ });
    fireEvent.click(within(list).getByRole("button", { name: /DATOS_02/ }), { detail: 1 });
    const accept = screen.getByRole("button", { name: "Aceptar propuesta" });
    fireEvent.click(accept, { detail: 2 });
    expect(getProgress(ref.current).accepted).toBe(1);
    expect(ref.current.decisions[session.detections[1].id]?.status).toBe("accepted");
    fireEvent.click(accept, { detail: 3 });
    expect(getProgress(ref.current).accepted).toBe(1);
  });

  it("no transforma la pulsación repetida de Enter en otra aceptación ni oculta el anuncio accesible", () => {
    const ref = { current: session };
    render(<Harness initial={session} current={ref} />);
    const original = within(inspector()).getByText("DATOS_01", { selector: "code" });
    expect(original.parentElement).toHaveAttribute("aria-live", "polite");
    const accept = screen.getByRole("button", { name: "Aceptar propuesta" });
    expect(fireEvent.keyDown(accept, { key: "Enter", repeat: true })).toBe(false);
    expect(ref.current.decisions).toEqual({});
    fireEvent.click(accept, { detail: 1 });
    expect(
      within(inspector()).getByText("DATOS_02", { selector: "code" }).parentElement
    ).toHaveAttribute("aria-live", "polite");
    expect(getProgress(ref.current).accepted).toBe(1);
  });

  it("si el puente no confirma un guardado, no avanza ni acepta la siguiente entidad", () => {
    const onDecide = vi.fn();
    render(<ReviewWorkspace session={session} onDecide={onDecide} onAddManual={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Aceptar propuesta" }));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith(session.detections[0].id, "accepted", {});
    expect(within(inspector()).getByText("DATOS_01", { selector: "code" })).toBeInTheDocument();
    expect(session.decisions).toEqual({});
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo aplicar la decisión");
  });
});
