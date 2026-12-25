import { describe, expect, it } from "vitest";
import {
  createStructuredConfiguration,
  overrideColumnClass,
  overrideColumnAction,
  selectPatientIdColumn,
} from "./configuration";
import { applyExceptionTreatment, availableExceptionTreatments } from "./exception-treatment.d026";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";

const grid = {
  headers: [
    "NHC",
    "ID_Paciente",
    "Nombre_Paciente",
    "NAT_DNI",
    "Medico",
    "Centro",
    "Ciudad",
    "Edad",
    "Fecha_Visita",
    "Observaciones",
    "Campo_extra",
  ],
  rows: [
    [
      "P001",
      1234,
      "Persona A",
      1234,
      "Profesional A",
      "Centro A",
      "Ciudad A",
      47,
      "2026-01-01",
      "Nota ficticia",
      1,
    ],
    [
      "P001",
      1234,
      "Persona A",
      1234,
      "Profesional A",
      "Centro A",
      "Ciudad A",
      48,
      "2026-02-01",
      "Nota ficticia",
      2,
    ],
  ],
};
const config = () => createStructuredConfiguration(grid);
const plan = (c: ReturnType<typeof config>) =>
  buildStructuredTransformPlan(c, { policyId: "standard", jobSeed: "d026-synthetic" });

describe("D026 B2.2a: canonical productive treatments", () => {
  it("exposes only treatments currently executable, no unrestricted KEEP or unsupported choices", () => {
    const c = config();
    expect(availableExceptionTreatments(c, 3)).toEqual(["remove"]);
    expect(availableExceptionTreatments(c, 4)).toEqual(["pseudonymize", "remove"]);
    expect(availableExceptionTreatments(c, 5)).toEqual([
      "pseudonymize",
      "generalize-entity",
      "remove",
    ]);
    expect(availableExceptionTreatments(c, 6)).toEqual([
      "pseudonymize",
      "generalize-entity",
      "remove",
    ]);
    expect(availableExceptionTreatments(c, 8)).toEqual(["date-policy", "care-year", "remove"]);
    expect(availableExceptionTreatments(c, 9)).toEqual(["process-as-text", "remove"]);
    expect(availableExceptionTreatments(c, 10)).toEqual(["remove"]);
    expect(availableExceptionTreatments(c, 7)).toEqual([
      "age-band-5",
      "age-band-10",
      "age-band-15",
      "age-band-20",
      "remove",
    ]);
  });
  it("removes direct identifiers and pseudonymizes entities through the canonical plan, immutably", () => {
    const c = config();
    const before = JSON.stringify(c);
    const next = applyExceptionTreatment(
      applyExceptionTreatment(c, 3, "remove"),
      4,
      "pseudonymize"
    );
    expect(next.columns[3].effectiveClass).toBe("identifier");
    expect(next.columns[4].effectiveClass).toBe("quasi-identifier");
    expect(plan(next).columns[3].disposition).toEqual({ kind: "remove" });
    expect(plan(next).columns[4].disposition).toEqual({ kind: "pseudonymize", prefix: "MED" });
    expect(JSON.stringify(c)).toBe(before);
    expect(next.exportReady).toBe(false);
    const removed = applyExceptionTreatment(next, 4, "remove");
    expect(removed.columns[4].effectiveClass).toBe("quasi-identifier");
    expect(plan(removed).columns[4].disposition).toEqual({ kind: "remove" });
  });
  it("uses the real output builder, not a preview-only label", () => {
    const base = createStructuredConfiguration({
      headers: ["NAT_DNI", "Medico", "Centro"],
      rows: [
        [1234, "Profesional A", "Centro A"],
        [5678, "Profesional A", "Centro B"],
      ],
    });
    const next = applyExceptionTreatment(
      applyExceptionTreatment(applyExceptionTreatment(base, 0, "remove"), 1, "pseudonymize"),
      2,
      "remove"
    );
    const result = prepareStructuredOutput(next, plan(next));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("expected synthetic output");
    expect(result.output.safe.headers).toEqual(["Medico"]);
    expect(result.output.safe.rows).toEqual([["MED_001"], ["MED_001"]]);
    expect(JSON.stringify(result.output.safe)).not.toMatch(/1234|5678|Profesional A|Centro A/);
  });
  it("routes dates and text to existing review operators, without allowing a raw date override", () => {
    const c = config();
    const next = applyExceptionTreatment(
      applyExceptionTreatment(c, 8, "date-policy"),
      9,
      "process-as-text"
    );
    expect(plan(next).columns[8].disposition).toEqual({ kind: "date-age", role: "visit-date" });
    expect(plan(next).columns[9].disposition).toEqual({ kind: "free-text" });
    expect(prepareStructuredOutput(next, plan(next)).status).toBe("blocked");
    expect(() => applyExceptionTreatment(c, 8, "keep" as never)).toThrow();
  });
  it("refuses contradictory locks and unsupported choices, permits explicit loss-only removal", () => {
    const c = selectPatientIdColumn(config(), "NHC");
    expect(availableExceptionTreatments(c, 0)).toEqual([]);
    expect(() => applyExceptionTreatment(c, 0, "remove")).toThrow();
    expect(() => applyExceptionTreatment(c, 3, "pseudonymize")).toThrow();
    expect(plan(applyExceptionTreatment(c, 10, "remove")).columns[10].disposition).toEqual({
      kind: "remove",
    });
    expect(() => applyExceptionTreatment(c, 99, "remove")).toThrow();
    const uncertain = createStructuredConfiguration({
      headers: ["Edad_variable_DNI"],
      rows: [[47]],
    });
    expect(availableExceptionTreatments(uncertain, 0)).toEqual(["remove"]);
    expect(plan(applyExceptionTreatment(uncertain, 0, "remove")).columns[0].disposition).toEqual({
      kind: "remove",
    });
    const reviewed = overrideColumnClass(c, 10, "insensitive");
    expect(availableExceptionTreatments(reviewed, 10)).toEqual(["remove"]);
  });
});

it("B2 · applies a complete compatible selection atomically and rejects incompatible or repeated columns", async () => {
  const { applyBulkExceptionTreatment } = await import("./exception-treatment.d026");
  const c = selectPatientIdColumn(config(), "NHC");
  const before = JSON.stringify(c);
  const next = applyBulkExceptionTreatment(c, [4, 5, 6], "pseudonymize");
  expect(next).toEqual(
    [4, 5, 6].reduce((s, i) => applyExceptionTreatment(s, i, "pseudonymize"), c)
  );
  expect(() => applyBulkExceptionTreatment(c, [4, 0], "pseudonymize")).toThrow();
  expect(() => applyBulkExceptionTreatment(c, [4, 4], "pseudonymize")).toThrow();
  expect(() => applyBulkExceptionTreatment(c, [], "remove")).toThrow();
  expect(JSON.stringify(c)).toBe(before);
});

it("B2.6 · preserves only recognized clinical services through explicit quasi-identifier treatment", () => {
  const c = createStructuredConfiguration({
    headers: ["Servicio_Clinico", "Centro", "Medico"],
    rows: [
      ["Reumatología", "Centro A", "Persona A"],
      ["Dermatología", "Centro B", "Persona B"],
    ],
  });
  expect(availableExceptionTreatments(c, 0)).toEqual(["keep", "remove"]);
  expect(availableExceptionTreatments(c, 1)).not.toContain("keep");
  expect(availableExceptionTreatments(c, 2)).not.toContain("keep");
  const next = [1, 2].reduce(
    (current, index) => applyExceptionTreatment(current, index, "remove"),
    applyExceptionTreatment(c, 0, "keep")
  );
  const result = prepareStructuredOutput(next, plan(next));
  expect(result.status).toBe("ready");
  if (result.status !== "ready") throw Error("not ready");
  expect(result.output.safe.rows).toEqual([["Reumatología"], ["Dermatología"]]);
  for (const v of ["Carmen Sánchez", "12345678Z", "=A1", "Reumatología - Hospital X"]) {
    const bad = createStructuredConfiguration({ headers: ["Servicio"], rows: [[v]] });
    expect(availableExceptionTreatments(bad, 0)).not.toContain("keep");
    expect(() => applyExceptionTreatment(bad, 0, "keep")).toThrow();
  }
});

it("B2.7 · transforms birth dates to year through canonical Safe and Confidential, not substring extraction", () => {
  const c = createStructuredConfiguration(
    {
      headers: ["NHC", "Fecha_Nacimiento"],
      rows: [
        ["00012345", "1978-06-14"],
        ["00067890", "21/11/1982"],
        ["00012345", null],
      ],
    },
    { selectedPatientIdColumn: "NHC" }
  );
  expect(availableExceptionTreatments(c, 1)).toContain("birth-year");
  const next = applyExceptionTreatment(c, 1, "birth-year");
  expect(plan(next).columns[1].disposition).toEqual({
    kind: "date-age",
    role: "birth-date",
    precision: "year",
  });
  const result = prepareStructuredOutput(next, plan(next));
  expect(result.status).toBe("ready");
  if (result.status !== "ready") throw Error("not ready");
  expect(result.output.safe.rows).toEqual([
    ["PAC_001", "1978"],
    ["PAC_002", "1982"],
    ["PAC_001", null],
  ]);
  expect(result.output.confidential.columns.find((c) => c.columnIndex === 1)?.entries).toEqual([
    { original: "1978-06-14", transformed: "1978" },
    { original: "21/11/1982", transformed: "1982" },
    { original: "", transformed: null },
  ]);
  for (const policyId of ["external-ai", "longitudinal-research"] as const) {
    expect(
      prepareStructuredOutput(
        next,
        buildStructuredTransformPlan(next, { policyId, jobSeed: "synthetic" })
      ).status
    ).toBe("blocked");
  }
  const month = applyExceptionTreatment(next, 1, "date-policy");
  expect(plan(month).columns[1].disposition).toEqual({ kind: "date-age", role: "birth-date" });
  expect(plan(applyExceptionTreatment(month, 1, "birth-year")).columns[1].disposition).toEqual({
    kind: "date-age",
    role: "birth-date",
    precision: "year",
  });
  expect(plan(applyExceptionTreatment(next, 1, "remove")).columns[1].disposition).toEqual({
    kind: "remove",
  });
  expect(plan(selectPatientIdColumn(next, "Fecha_Nacimiento")).columns[1].disposition).toEqual({
    kind: "study-id",
  });
  const malformed = createStructuredConfiguration({
    headers: ["Fecha_Nacimiento"],
    rows: [["31/02/1978"]],
  });
  expect(availableExceptionTreatments(malformed, 0)).not.toContain("birth-year");
});

it("B2 · clinical service without recognized label uses local review or removal, never pseudonymization", () => {
  const c = createStructuredConfiguration({
    headers: ["Servicio", "Planta", "Cama", "Codigo_Postal", "Diagnostico", "Alergias"],
    rows: [["Unidad especial ficticia", 2, 17, "41001", "Asma", "Penicilina"]],
  });
  expect(availableExceptionTreatments(c, 0)).toEqual(["process-as-text", "remove"]);
  for (const i of [1, 2, 3]) expect(availableExceptionTreatments(c, i)).toEqual(["remove"]);
  for (const i of [4, 5])
    expect(availableExceptionTreatments(c, i)).toEqual(["process-as-text", "remove"]);
  const next = [0, 4, 5].reduce(
    (current, i) => applyExceptionTreatment(current, i, "process-as-text"),
    c
  );
  for (const i of [0, 4, 5]) expect(plan(next).columns[i].disposition.kind).toBe("free-text");
  expect(prepareStructuredOutput(next, plan(next)).status).toBe("blocked");
});

it("B2 · preserves episode grouping and transforms multiple care dates without changing the birth anchor", () => {
  const c = createStructuredConfiguration(
    {
      headers: [
        "NHC",
        "Codigo_Episodio",
        "Fecha_Visita",
        "Fecha_Alta",
        "Fecha_Ingreso",
        "Fecha_Nacimiento",
      ],
      rows: [
        ["SYNTH_1", "EP-ONE", "2024-03-10", "2024-04-05", "2024-02-28", "1970-03-01"],
        ["SYNTH_1", "EP-ONE", "2024-05-11", "2024-06-12", "2024-05-10", "1970-03-01"],
        ["SYNTH_2", "EP-TWO", "2024-07-13", "2024-07-15", "2024-07-10", "1980-04-01"],
      ],
    },
    { selectedPatientIdColumn: "NHC" }
  );
  let next = applyExceptionTreatment(c, 1, "pseudonymize");
  for (const index of [2, 3, 4]) next = applyExceptionTreatment(next, index, "date-policy");
  next = applyExceptionTreatment(next, 5, "birth-year");
  const p = plan(next);
  expect(p.columns[3].disposition).toEqual({
    kind: "date-age",
    role: "visit-date",
    independent: true,
  });
  const out = prepareStructuredOutput(next, p);
  expect(out.status).toBe("ready");
  if (out.status !== "ready") throw Error("not ready");
  expect(out.output.safe.rows.map((r) => r.slice(2))).toEqual([
    ["2024-03", "2024-04", "2024-02", "1970"],
    ["2024-05", "2024-06", "2024-05", "1970"],
    ["2024-07", "2024-07", "2024-07", "1980"],
  ]);
  expect(out.output.safe.rows[0][1]).toBe(out.output.safe.rows[1][1]);
  expect(out.output.safe.rows[0][1]).not.toBe(out.output.safe.rows[2][1]);
  expect(out.output.safe.rows[0][1]).not.toBe("EP-ONE");
  const year = applyExceptionTreatment(next, 3, "care-year");
  expect(plan(year).columns[3].disposition).toEqual({
    kind: "date-age",
    role: "visit-date",
    precision: "year",
    independent: true,
  });
  expect(
    prepareStructuredOutput(
      year,
      buildStructuredTransformPlan(year, {
        jobSeed: "synthetic",
        policyId: "longitudinal-research",
      })
    ).status
  ).toBe("blocked");
});

it("Astra A01 · a doubtful clinical measurement cannot disappear on an implicit removal", () => {
  const c = createStructuredConfiguration(
    {
      headers: ["NHC", "Tension_Arterial"],
      rows: [
        ["SINT-P001", "120/80"],
        ["SINT-P001", "125/80"],
        ["SINT-P002", "12345678Z"],
      ],
    },
    { selectedPatientIdColumn: "NHC" }
  );
  expect(c.columns[1].effectiveAction).toBe("remove");
  expect(c.columns[1].actionSource).toBe("proposed");
  expect(plan(c).blockingColumns).toContain(1);
  expect(prepareStructuredOutput(c, plan(c)).status).toBe("blocked");
  const confirmed = applyExceptionTreatment(c, 1, "remove");
  expect(plan(confirmed).columns[1].disposition.kind).toBe("remove");
  const result = prepareStructuredOutput(confirmed, plan(confirmed));
  expect(result.status).toBe("ready");
  if (result.status !== "ready") throw new Error("not ready");
  expect(result.output.safe.headers).not.toContain("Tension_Arterial");
  expect(result.output.confidential.columns.find((col) => col.columnIndex === 1)?.entries).toEqual([
    { original: "120/80", transformed: null },
    { original: "125/80", transformed: null },
    { original: "12345678Z", transformed: null },
  ]);
});

describe("Astra residual: advanced classification is not a review receipt", () => {
  it.each(["sensitive", "insensitive", "quasi-identifier"] as const)(
    "blocks raw clinical KEEP under %s, even for a late labelled identifier",
    (classification) => {
      const rows = Array.from({ length: 40 }, (_, i) => [
        "P-" + i,
        i === 37 ? "Paciente: Persona Ficticia." : "Asma",
      ]);
      const original = createStructuredConfiguration(
        { headers: ["NHC", "Diagnostico"], rows },
        { selectedPatientIdColumn: "NHC" }
      );
      expect(original.columns[1].requiresReview).toBe(true);
      let c = overrideColumnClass(original, 1, classification);
      if (classification === "quasi-identifier") c = overrideColumnAction(c, 1, "keep");
      expect(c.columns[1].requiresReview).toBe(true);
      expect(plan(c).columns[1].disposition).toMatchObject({
        kind: "unsupported",
        reason: "clinical-treatment-required",
      });
      expect(prepareStructuredOutput(c, plan(c)).status).toBe("blocked");
      const routed = applyExceptionTreatment(c, 1, "process-as-text");
      expect(plan(routed).columns[1].disposition.kind).toBe("free-text");
      expect(prepareStructuredOutput(routed, plan(routed)).status).toBe("blocked");
    }
  );
  it("does not grant a raw clinical KEEP merely because the explicit class is changed", () => {
    const c = createStructuredConfiguration({ headers: ["Diagnostico"], rows: [["Asma"]] });
    const changed = overrideColumnClass(c, 0, "insensitive");
    expect(changed.columns[0].requiresReview).toBe(true);
    expect(plan(changed).columns[0].disposition.kind).toBe("unsupported");
  });
});
