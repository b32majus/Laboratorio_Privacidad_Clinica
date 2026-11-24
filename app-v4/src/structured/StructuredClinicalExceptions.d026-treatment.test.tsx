import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { createStructuredConfiguration } from "./configuration";
import { applyExceptionTreatment } from "./exception-treatment.d026";
import { StructuredClinicalExceptions } from "./StructuredClinicalExceptions.d026";

afterEach(cleanup);
describe("D026 productive treatment selector", () => {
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
