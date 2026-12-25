import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  addManualDetection,
  createReviewSession,
  type ReviewSession,
  type ManualDetectionInput,
} from "./review-domain";
import { ReviewWorkspace } from "./ReviewWorkspace";

const SOURCE = "Historia sintética: dolor cutáneo leve. ID sanitario: 12345.";
const TARGET = "dolor cutáneo";
const START = SOURCE.indexOf(TARGET);
const initial = createReviewSession({
  originalText: SOURCE,
  sessionId: "d025-manual-contextual-synthetic",
  detections: [],
});

function Harness({ state }: { state: { current: ReviewSession } }) {
  const [session, setSession] = useState(initial);
  state.current = session;
  return (
    <ReviewWorkspace
      session={session}
      onDecide={() => {}}
      onAddManual={(input: ManualDetectionInput) => {
        const next = addManualDetection(session, input);
        state.current = next;
        setSession(next);
      }}
    />
  );
}

function selectSource() {
  const source = screen.getByRole("group", { name: "Texto del documento con hallazgos" });
  const textNode = source.querySelector<HTMLElement>("[data-source-start='0']")?.firstChild;
  if (!textNode) throw new Error("No source-anchored text node");
  const range = document.createRange();
  range.setStart(textNode, START);
  range.setEnd(textNode, START + TARGET.length);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  fireEvent.mouseUp(source);
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  cleanup();
});

describe("D025 C3 · clasificación contextual real, offsets V4 como autoridad", () => {
  it("solo muestra las cinco categorías tras selección válida de origen y no añade nada por elegir categoría", () => {
    const state = { current: initial };
    render(<Harness state={state} />);
    expect(screen.queryByRole("toolbar", { name: "Clasificar selección manual" })).toBeNull();
    selectSource();
    const toolbar = screen.getByRole("toolbar", { name: "Clasificar selección manual" });
    for (const name of ["Nombre", "ID", "Fecha", "Lugar", "Sospechoso"]) {
      expect(within(toolbar).getByRole("button", { name })).toBeEnabled();
    }
    expect(state.current.detections).toHaveLength(0);
    fireEvent.click(within(toolbar).getByRole("button", { name: "Nombre" }));
    expect(screen.queryByRole("toolbar", { name: "Clasificar selección manual" })).toBeNull();
    const form = screen.getByRole("form", { name: "Marcar dato" });
    expect(within(form).getByLabelText("Texto seleccionado")).toHaveTextContent(TARGET);
    expect(within(form).getByLabelText("Tipo de dato")).toHaveValue("NOMBRE");
    expect(state.current.detections).toHaveLength(0);
    expect(state.current.decisions).toEqual({});
    fireEvent.click(within(form).getByRole("button", { name: "Añadir dato marcado" }));
    expect(state.current.detections).toHaveLength(1);
    expect(state.current.detections[0]).toMatchObject({
      source: "manual",
      original: TARGET,
      start: START,
      end: START + TARGET.length,
      type: "NOMBRE",
      requiresReview: true,
    });
    expect(state.current.decisions).toEqual({});
  });

  it("selección fuera del documento o colapsada no ofrece marcado ni genera autoridad", () => {
    const state = { current: initial };
    render(<Harness state={state} />);
    const source = screen.getByRole("group", { name: "Texto del documento con hallazgos" });
    const outside = document.createElement("div");
    outside.textContent = "Fuera del original";
    document.body.appendChild(outside);
    try {
      const range = document.createRange();
      range.selectNodeContents(outside);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      fireEvent.mouseUp(source);
      expect(screen.queryByRole("toolbar", { name: "Clasificar selección manual" })).toBeNull();
      selectSource();
      expect(screen.getByRole("toolbar", { name: "Clasificar selección manual" })).toBeVisible();
      window.getSelection()?.removeAllRanges();
      fireEvent.mouseUp(source);
      expect(screen.queryByRole("toolbar", { name: "Clasificar selección manual" })).toBeNull();
      expect(state.current.detections).toHaveLength(0);
      expect(state.current.decisions).toEqual({});
    } finally {
      outside.remove();
    }
  });

  it("cancelar el formulario preclasificado no añade ni acepta datos", () => {
    const state = { current: initial };
    render(<Harness state={state} />);
    selectSource();
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Clasificar selección manual" })).getByRole(
        "button",
        { name: "Sospechoso" }
      )
    );
    const form = screen.getByRole("form", { name: "Marcar dato" });
    expect(within(form).getByLabelText("Tipo de dato")).toHaveValue("SOSPECHOSO");
    fireEvent.click(within(form).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("form", { name: "Marcar dato" })).toBeNull();
    expect(state.current.detections).toHaveLength(0);
    expect(state.current.decisions).toEqual({});
  });
});
