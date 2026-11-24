import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { createStructuredConfiguration } from "./configuration";
import { applyExceptionTreatment } from "./exception-treatment.d026";
import { StructuredClinicalExceptions } from "./StructuredClinicalExceptions.d026";

afterEach(cleanup);
describe("D026 productive treatment selector", () => {
  it("shows the actual date operator and lets the reviewer remove or restore it", () => {
    function Harness() {
      const [configuration, setConfiguration] = useState(() =>
        createStructuredConfiguration({
          headers: ["Fecha_Visita", "Fecha_Nacimiento"],
          rows: [["2026-01-12", "1980-03-14"]],
        })
      );
      return (
        <StructuredClinicalExceptions
          configuration={configuration}
          policyId="standard"
          onTreatment={(index, treatment) =>
            setConfiguration((c) => applyExceptionTreatment(c, index, treatment))
          }
        />
      );
    }
    render(<Harness />);
    const select = () => screen.getByRole("combobox", { name: "Tratamiento Fecha_Visita" });
    expect(
      within(select()).getByRole("option", { name: "Conservar mes y año" })
    ).toBeInTheDocument();
    fireEvent.change(select(), { target: { value: "date-policy" } });
    expect(select()).toHaveValue("date-policy");
    fireEvent.change(select(), { target: { value: "remove" } });
    expect(select()).toHaveValue("remove");
    fireEvent.change(select(), { target: { value: "date-policy" } });
    expect(select()).toHaveValue("date-policy");
    expect(
      within(screen.getByRole("complementary", { name: "Vista previa y comprobación" })).getByText(
        "Conservar mes y año",
        { exact: true }
      )
    ).toBeInTheDocument();
  });

  it("generalizes locations through the actual selector without implying anonymity", () => {
    function Harness() {
      const [configuration, setConfiguration] = useState(() =>
        createStructuredConfiguration({
          headers: ["Centro", "Ciudad"],
          rows: [["Centro ficticio A", "Localidad ficticia A"]],
        })
      );
      return (
        <StructuredClinicalExceptions
          configuration={configuration}
          onTreatment={(index, treatment) =>
            setConfiguration((c) => applyExceptionTreatment(c, index, treatment))
          }
        />
      );
    }
    render(<Harness />);
    const selector = () => screen.getByRole("combobox", { name: "Tratamiento Centro" });
    const ack = screen.getByRole("checkbox", { name: /He revisado las detecciones/i });
    expect(
      within(selector()).getByRole("option", { name: "Generalizar categoría" })
    ).toBeInTheDocument();
    fireEvent.click(ack);
    fireEvent.change(selector(), { target: { value: "generalize-entity" } });
    expect(selector()).toHaveValue("generalize-entity");
    expect(ack).not.toBeChecked();
    expect(
      within(screen.getByRole("complementary", { name: "Vista previa y comprobación" })).getByText(
        "Generalizar categoría",
        { exact: true }
      )
    ).toBeInTheDocument();
    fireEvent.change(selector(), { target: { value: "pseudonymize" } });
    expect(selector()).toHaveValue("pseudonymize");
  });

  it.each(["strict", "external-ai", "longitudinal-research"] as const)(
    "disables the narrow band under %s, preserving a stale choice until corrected",
    (policyId) => {
      const configuration = applyExceptionTreatment(
        createStructuredConfiguration({ headers: ["Edad"], rows: [[47]] }),
        0,
        "age-band-5"
      );
      const choices: string[] = [];
      const onTreatment = (_index: number, action: string) => {
        choices.push(action);
      };
      const { rerender } = render(
        <StructuredClinicalExceptions
          configuration={configuration}
          policyId="standard"
          onTreatment={onTreatment}
        />
      );
      const select = () => screen.getByRole("combobox", { name: "Tratamiento Edad" });
      expect(
        within(select()).getByRole("option", { name: "Intervalo de edad de 5 años" })
      ).not.toBeDisabled();
      rerender(
        <StructuredClinicalExceptions
          configuration={configuration}
          policyId={policyId}
          onTreatment={onTreatment}
        />
      );
      expect(select()).toHaveValue("age-band-5");
      expect(
        within(
          screen.getByRole("complementary", { name: "Vista previa y comprobación" })
        ).getByText(/Intervalo de edad de 5 años.*No permitido/)
      ).toBeInTheDocument();
      expect(
        within(select()).getByRole("option", { name: /Intervalo de edad de 5 años.*No permitido/ })
      ).toBeDisabled();
      fireEvent.change(select(), { target: { value: "age-band-10" } });
      expect(choices).toEqual(["age-band-10"]);
    }
  );

  it("applies a canonical choice, updates the preview and invalidates acknowledgement", () => {
    function Harness() {
      const [configuration, setConfiguration] = useState(() =>
        createStructuredConfiguration({
          headers: ["Medico", "NAT_DNI", "Edad", "PCR"],
          rows: [["Profesional A", 1234, 47, 1]],
        })
      );
      return (
        <StructuredClinicalExceptions
          configuration={configuration}
          onTreatment={(index, treatment) =>
            setConfiguration((c) => applyExceptionTreatment(c, index, treatment))
          }
        />
      );
    }
    render(<Harness />);
    const region = within(screen.getByRole("region", { name: "Campos detectados" }));
    const select = () => region.getByRole("combobox", { name: "Tratamiento Medico" });
    const ack = screen.getByRole("checkbox", { name: /He revisado las detecciones/i });
    fireEvent.click(ack);
    fireEvent.change(select(), { target: { value: "pseudonymize" } });
    expect(select()).toHaveValue("pseudonymize");
    expect(ack).not.toBeChecked();
    fireEvent.change(select(), { target: { value: "remove" } });
    expect(select()).toHaveValue("remove");
    expect(
      within(screen.getByRole("complementary", { name: "Vista previa y comprobación" })).getByText(
        "Eliminar",
        { exact: true }
      )
    ).toBeInTheDocument();
    const age = region.getByRole("combobox", { name: "Tratamiento Edad" });
    fireEvent.change(age, { target: { value: "age-band-10" } });
    expect(region.getByRole("combobox", { name: "Tratamiento Edad" })).toHaveValue("age-band-10");
    expect(region.queryByText("Profesional A")).not.toBeInTheDocument();
  });
});
