import { afterEach, it, expect } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { createStructuredConfiguration } from "./configuration";
import { applyExceptionTreatment, applyBulkExceptionTreatment } from "./exception-treatment.d026";
import { StructuredClinicalExceptions } from "./StructuredClinicalExceptions.d026";
afterEach(cleanup);
it("groups a dense inventory, exposes pending and selected choices, and preserves individual treatment", () => {
  function Harness() {
    const [configuration, setConfiguration] = useState(() =>
      createStructuredConfiguration({
        headers: [
          "NHC",
          "DNI",
          "Telefono",
          "Email_Contacto",
          "Medico",
          "Centro",
          "Edad",
          "Fecha_Visita",
          "Fecha_Nacimiento",
          "Notas",
        ],
        rows: [
          [
            "00012345",
            "12345670A",
            "600123456",
            "ficticio@example.com",
            "Dra. Ficticia Luna",
            "Centro Norte",
            52,
            "2024-03-12",
            "1972-01-10",
            "Control de asma.",
          ],
        ],
      })
    );
    return (
      <StructuredClinicalExceptions
        configuration={configuration}
        policyId="standard"
        onBulkTreatment={(expected, indices, treatment) =>
          setConfiguration((c) =>
            c === expected ? applyBulkExceptionTreatment(c, indices, treatment) : c
          )
        }
        onTreatment={(index, treatment) =>
          setConfiguration((c) => applyExceptionTreatment(c, index, treatment))
        }
      />
    );
  }
  render(<Harness />);
  const region = within(screen.getByRole("region", { name: "Campos detectados" }));
  const group = region.getByText("Contacto y documentos", { exact: true }).closest("details")!;
  expect(group).not.toBeNull();
  expect(group).not.toHaveAttribute("open");
  expect(group.querySelector("summary")).toHaveTextContent("3 por confirmar");
  fireEvent.click(group.querySelector("summary")!);
  // JSDOM does not implement native details activation consistently; the open
  // attribute is only presentation state. The actual choice still uses UI.
  group.setAttribute("open", "");
  const field = within(group).getByRole("combobox", { name: "Tratamiento DNI" });
  fireEvent.change(field, { target: { value: "remove" } });
  expect(field).toHaveValue("remove");
  expect(group.querySelector("summary")).toHaveTextContent("2 por confirmar");
  expect(within(group).getByText("Tratamiento elegido", { exact: true })).toBeInTheDocument();
  expect(within(group).getAllByText("Por confirmar", { exact: true })).toHaveLength(2);
  fireEvent.click(within(group).getByRole("button", { name: "Confirmar eliminar en 2 columnas" }));
  expect(group.querySelector("summary")).toHaveTextContent("0 por confirmar");
  expect(within(group).getAllByText("Tratamiento elegido", { exact: true })).toHaveLength(3);
});

it("B2 · retains a manually resolved column after remount without offering raw KEEP for ambiguous text", () => {
  const base = createStructuredConfiguration({
    headers: ["Campo_extra", "Otra_fecha"],
    rows: [[42, "2024-03-12"]],
  });
  const configured = applyExceptionTreatment(base, 0, "remove");
  const view = render(
    <StructuredClinicalExceptions
      configuration={configured}
      onTreatment={() => {}}
      onOverrideClass={() => {}}
      onSetDateRole={() => {}}
    />
  );
  const fields = within(screen.getByRole("region", { name: "Campos detectados" }));
  expect(fields.getByRole("combobox", { name: "Tratamiento Campo_extra" })).toHaveValue("remove");
  expect(fields.queryByRole("button", { name: "Deshacer Campo_extra" })).not.toBeInTheDocument();
  view.unmount();
  render(
    <StructuredClinicalExceptions
      configuration={createStructuredConfiguration({ headers: ["Fecha"], rows: [["2024-03-12"]] })}
      onTreatment={() => {}}
      onOverrideClass={() => {}}
      onSetDateRole={() => {}}
    />
  );
  const type = screen.getByLabelText("Tipo de dato Fecha");
  expect(within(type).getByText("Dato clínico · conservar")).toBeDisabled();
  expect(within(type).getByText("Dato no sensible · conservar")).toBeDisabled();
});
