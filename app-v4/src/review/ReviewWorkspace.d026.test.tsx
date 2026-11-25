import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { createReviewSession, applyDecision, type ReviewSession } from "./review-domain";
import { confirmDirectDeletions } from "./text-exceptions.d026";
import { ReviewWorkspace } from "./ReviewWorkspace";
afterEach(cleanup);
const fixture = () =>
  createReviewSession({
    sessionId: "d026-text-synthetic",
    originalText: "AAA BBB CCC DDD",
    detections: [
      { type: "NOMBRE", subtype: "paciente", start: 0, end: 3, proposed: "Paciente 1" },
      { type: "IDENTIFICADOR", subtype: "dni", start: 4, end: 7, proposed: "" },
      { type: "IDENTIFICADOR", subtype: "email", start: 8, end: 11, proposed: "" },
      { type: "SOSPECHOSO", start: 12, end: 15, lowConfidence: true, proposed: "[dato]" },
    ],
  });
function Harness({
  initial,
  refState,
}: {
  initial: ReviewSession;
  refState: { current: ReviewSession };
}) {
  const [s, setS] = useState(initial);
  refState.current = s;
  return (
    <ReviewWorkspace
      clinicalExceptions
      session={s}
      onDecide={(id, status, extras) => setS(applyDecision(s, id, status, extras))}
      onAddManual={() => {}}
      onConfirmDirectDeletions={(expected, ids) => setS(confirmDirectDeletions(s, expected, ids))}
      onResetDecision={(expected, id) => {
        if (s === expected) setS(applyDecision(s, id, "pending"));
      }}
    />
  );
}
const inspector = () =>
  within(screen.getByRole("complementary", { name: "Inspector del hallazgo" }));
const treatment = () => within(screen.getByRole("region", { name: "Tratamientos por categoría" }));
describe("D026 real text review", () => {
  it("requires selected and confirmed direct deletions, advances to another category, and undoes a single decision", () => {
    const s = fixture(),
      refState = { current: s };
    render(<Harness initial={s} refState={refState} />);
    expect(inspector().getByText("BBB", { selector: "code" })).toBeInTheDocument();
    expect(treatment().getByRole("checkbox", { name: "Seleccionar BBB" })).not.toBeChecked();
    expect(treatment().getByRole("button", { name: "Revisar selección" })).toBeDisabled();
    fireEvent.click(treatment().getByRole("checkbox", { name: "Seleccionar BBB" }));
    fireEvent.click(treatment().getByRole("checkbox", { name: "Seleccionar CCC" }));
    fireEvent.click(treatment().getByRole("button", { name: "Revisar selección" }));
    expect(Object.keys(refState.current.decisions)).toHaveLength(0);
    fireEvent.click(treatment().getByRole("button", { name: "Confirmar 2 eliminaciones" }));
    expect(Object.keys(refState.current.decisions)).toHaveLength(2);
    expect(inspector().getByText("AAA", { selector: "code" })).toBeInTheDocument();
    expect(refState.current.decisions[s.detections[0].id]).toBeUndefined();
    fireEvent.click(inspector().getByRole("button", { name: "Aceptar detección" }));
    expect(inspector().getByText("DDD", { selector: "code" })).toBeInTheDocument();
    fireEvent.click(inspector().getByRole("button", { name: "Eliminar fragmento" }));
    expect(screen.getByRole("status", { name: "Revisión completada" })).toHaveTextContent(
      "Todas las propuestas revisadas"
    );
    fireEvent.click(screen.getByRole("button", { name: /Contacto y documentos/ }));
    fireEvent.click(inspector().getByRole("button", { name: "Deshacer decisión" }));
    expect(refState.current.decisions[s.detections[1].id]).toBeUndefined();
    expect(screen.queryByRole("status", { name: "Revisión completada" })).not.toBeInTheDocument();
  });
  it("cancels unconfirmed group selection when the user changes category", () => {
    const s = fixture(),
      refState = { current: s };
    render(<Harness initial={s} refState={refState} />);
    fireEvent.click(treatment().getByRole("checkbox", { name: "Seleccionar BBB" }));
    fireEvent.click(treatment().getByRole("button", { name: "Revisar selección" }));
    fireEvent.click(screen.getByRole("button", { name: /Identidad de paciente/ }));
    fireEvent.click(screen.getByRole("button", { name: /Contacto y documentos/ }));
    expect(
      treatment().queryByRole("button", { name: /Confirmar \d eliminaciones/ })
    ).not.toBeInTheDocument();
    expect(treatment().getByRole("checkbox", { name: "Seleccionar BBB" })).not.toBeChecked();
    expect(refState.current.decisions).toEqual({});
  });
});
