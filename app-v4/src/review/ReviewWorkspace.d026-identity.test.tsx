import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import type { PrivacyPolicyId } from "../domain/job";
import { createReviewSession, applyDecision, type ReviewSession } from "./review-domain";
import { confirmTextIdentityGroup, undoTextIdentityGroup } from "./text-identity.d026";
import { confirmDirectDeletions } from "./text-exceptions.d026";
import { ReviewWorkspace } from "./ReviewWorkspace";
afterEach(cleanup);
const fixture = () => {
  const text = "NHC: 00012345. Nombre: Persona Alfa. NHC: 00067890. Nombre: Persona Beta. 47 años.";
  return createReviewSession({
    originalText: text,
    detections: ["NHC: 00012345", "Persona Alfa", "NHC: 00067890", "Persona Beta", "47 años"].map(
      (original, i) => ({
        type: i === 4 ? "EDAD" : i % 2 ? "NOMBRE" : "IDENTIFICADOR",
        subtype: i === 4 ? "edad" : i % 2 ? "paciente" : "nhc",
        start: text.indexOf(original),
        end: text.indexOf(original) + original.length,
        proposed: i === 4 ? "40–49 años" : i % 2 ? "Paciente 1" : "",
      })
    ),
  });
};
function Harness({
  initial,
  policy = "standard",
  refState,
}: {
  initial: ReviewSession;
  policy?: PrivacyPolicyId;
  refState: { current: ReviewSession };
}) {
  const [s, setS] = useState(initial);
  refState.current = s;
  return (
    <ReviewWorkspace
      session={s}
      clinicalExceptions
      policyId={policy}
      onDecide={(id, status, extras) => setS(applyDecision(s, id, status, extras))}
      onAddManual={() => {}}
      onConfirmDirectDeletions={(expected, ids) => setS(confirmDirectDeletions(s, expected, ids))}
      onConfirmIdentity={(expected, input, p, code) =>
        setS(confirmTextIdentityGroup(s, expected, input, p, code))
      }
      onUndoIdentity={(expected, code, p) => setS(undoTextIdentityGroup(s, expected, code, p))}
    />
  );
}
const panel = () => within(screen.getByRole("region", { name: "Vinculación de identidad" }));
const inspector = () =>
  within(screen.getByRole("complementary", { name: "Inspector del hallazgo" }));
function draft(s: ReviewSession, ref: number, name: string) {
  fireEvent.click(panel().getByRole("button", { name: "Vincular hallazgos" }));
  expect(panel().getByRole("combobox", { name: "NHC de referencia" })).toHaveValue("");
  fireEvent.change(panel().getByRole("combobox", { name: "NHC de referencia" }), {
    target: { value: s.detections[ref].id },
  });
  fireEvent.click(
    panel().getByRole("checkbox", { name: new RegExp(`^Seleccionar ${name} · posición`) })
  );
  fireEvent.click(panel().getByRole("button", { name: "Revisar vinculación" }));
}
describe("D026 D4b narrative identity UI", () => {
  it("previews, confirms only selected members, advances and undoes the group", () => {
    const s = fixture(),
      refState = { current: s };
    render(<Harness initial={s} refState={refState} />);
    draft(s, 0, "Persona Alfa");
    expect(refState.current).toBe(s);
    expect(panel().getByRole("group", { name: "Confirmar vinculación" })).toHaveTextContent(
      "PAC_001"
    );
    fireEvent.click(panel().getByRole("button", { name: "Confirmar vinculación" }));
    expect(refState.current.identityGroups).toHaveLength(1);
    expect(refState.current.decisions[s.detections[0].id]).toMatchObject({ replacement: "" });
    expect(refState.current.decisions[s.detections[1].id]).toMatchObject({
      replacement: "PAC_001",
    });
    expect(refState.current.decisions[s.detections[2].id]).toBeUndefined();
    expect(inspector().getByText("NHC: 00067890", { selector: "code" })).toBeInTheDocument();
    fireEvent.click(
      screen
        .getByRole("region", { name: "Tratamientos por categoría" })
        .querySelectorAll("li button")[0]
    );
    expect(inspector().getByText("Vinculado a PAC_001")).toBeInTheDocument();
    expect(
      inspector().queryByRole("button", { name: "Aplicar modificación" })
    ).not.toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Deshacer grupo PAC_001" }));
    expect(refState.current.identityGroups).toBeUndefined();
    expect(refState.current.decisions).toEqual({});
  });
  it("invalidates selection on category or policy change", () => {
    const s = fixture(),
      refState = { current: s };
    const { rerender } = render(<Harness initial={s} refState={refState} />);
    draft(s, 0, "Persona Alfa");
    fireEvent.click(screen.getByRole("button", { name: /Edad/ }));
    fireEvent.click(screen.getByRole("button", { name: /Identidad de paciente/ }));
    expect(
      panel().queryByRole("button", { name: "Confirmar vinculación" })
    ).not.toBeInTheDocument();
    draft(s, 0, "Persona Alfa");
    rerender(<Harness initial={s} refState={refState} policy="strict" />);
    expect(
      screen.queryByRole("region", { name: "Vinculación de identidad" })
    ).not.toBeInTheDocument();
    expect(refState.current).toBe(s);
  });
});
