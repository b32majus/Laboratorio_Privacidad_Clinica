import { describe, expect, it } from "vitest";
import { createRegistryEngine } from "./registry-engine";
import { createDateShiftState } from "./date-shift";
import { createReviewSessionFromProcessor } from "../../../js/domain/from-processor.js";
import {
  applyDecision,
  createReviewSession,
  getPendingDetections,
  type ReviewSession,
} from "../review/review-domain";
import { buildSafeOutput } from "../output/safe-output";
import { assessTextResidualRisk } from "../privacy-gate/residual-risk.d026";

const policies = ["standard", "strict", "external-ai", "longitudinal-research"] as const;
type Policy = (typeof policies)[number];

function reviewed(text: string, policyId: Policy) {
  const { result } = createRegistryEngine().process({
    text,
    policyId,
    context: {
      mode: "fresh",
      ...(policyId === "longitudinal-research"
        ? { options: { dateShift: createDateShiftState("rcd-synthetic") } }
        : {}),
    },
  });
  let session = createReviewSessionFromProcessor(result) as ReviewSession;
  for (const detection of getPendingDetections(session)) {
    session = applyDecision(session, detection.id, "accepted");
  }
  const safe = buildSafeOutput(session);
  return { result, safe, risk: assessTextResidualRisk(session, policyId, safe) };
}

describe.each(policies)("RC-B F-036/F-021 %s", (policyId) => {
  it("preserves a medication after the abbreviation for hours", () => {
    const text = "Pauta: 5 mg cada 12 h. Prednisona 2,5 mg cada 24 horas. No suspender.";
    const { result, safe, risk } = reviewed(text, policyId);
    expect(
      result.entities.some((e) => e.subtype === "hospital" && e.text.includes("Prednisona"))
    ).toBe(false);
    expect(safe.text).toContain("5 mg cada 12 h. Prednisona 2,5 mg cada 24 horas. No suspender.");
    expect(risk.checksPassed).toBe(true);
  });
  it("preserves clinical clauses following a labelled identity document", () => {
    const marker = "12345678-A";
    const clinical = "no presenta alergias. Dosis: 0,5 mg.";
    const { safe, risk } = reviewed("Documento: " + marker + "; " + clinical, policyId);
    expect(safe.text).not.toContain(marker);
    expect(safe.text).toContain(clinical);
    expect(risk.checksPassed).toBe(true);
  });
  it("preserves explicit hospital recognition as well as medication", () => {
    const text = "Derivado al Hospital Santa Aurora. Administrar 2,5 mg cada 8 h. No suspender.";
    const { safe, risk } = reviewed(text, policyId);
    expect(safe.text).not.toContain("Santa Aurora");
    expect(safe.text).toContain("Administrar 2,5 mg cada 8 h. No suspender.");
    expect(risk.checksPassed).toBe(true);
  });
});

describe.each(policies)("RC-B F-020 %s", (policyId) => {
  for (const [label, marker] of [
    ["NHC-", "99001234"],
    ["CIP-", "ABCD9900123456"],
  ] as const) {
    it("protects a labelled " + label + " without deleting the clinical clause", () => {
      const { safe, risk } = reviewed(label + " " + marker + ". Control estable.", policyId);
      expect(safe.text).not.toContain(marker);
      expect(safe.text).toContain("Control estable.");
      expect(risk.checksPassed).toBe(true);
    });
    it("residual gate refuses a missed " + label + " independently of detector output", () => {
      const session = createReviewSession({ originalText: label + " " + marker, detections: [] });
      const risk = assessTextResidualRisk(session, policyId, buildSafeOutput(session));
      expect(risk.checksPassed).toBe(false);
      expect(
        risk.findings.some((f) => f.code === "direct-signal" && f.severity === "blocker")
      ).toBe(true);
    });
  }
});

describe.each(policies)("RC-B F-033/F-034 %s", (policyId) => {
  it.each(["LUCÍA ZAFIRO", "Lucía Zafiro".normalize("NFD"), "ÁLVARO MUÑOZ".normalize("NFD")])(
    "protects complete explicit name %s with original offsets",
    (name) => {
      const clinical = "Control estable. No suspender 2,5 mg.";
      const text = "Nombre: " + name + ". " + clinical;
      const { result, safe, risk } = reviewed(text, policyId);
      expect(
        result.entities.some(
          (e) => e.type === "NOMBRE" && text.slice(e.position.start, e.position.end) === name
        )
      ).toBe(true);
      expect(safe.text).toContain(clinical);
      for (const part of name.normalize("NFC").split(" ")) {
        expect(safe.text.normalize("NFC").toLowerCase()).not.toContain(part.toLowerCase());
      }
      expect(safe.text).not.toMatch(/\p{M}/u);
      expect(risk.checksPassed).toBe(true);
    }
  );
  it.each(["PAS-ZZ-0009876", "ZZ1239876"])("protects labelled passport %s", (marker) => {
    const clinical = "No presenta alergias. Dosis: 0,5 mg.";
    const { safe, risk } = reviewed("Pasaporte: " + marker + "; " + clinical, policyId);
    expect(safe.text).not.toContain(marker);
    expect(safe.text).toContain(clinical);
    expect(risk.checksPassed).toBe(true);
  });
  it.each([
    "Nombre: LUCÍA ZAFIRO",
    "Nombre: Lucía Zafiro".normalize("NFD"),
    "Pasaporte: PAS-ZZ-0009876",
  ])("independent residual gate blocks missed explicit identifier %s", (originalText) => {
    const session = createReviewSession({ originalText, detections: [] });
    expect(assessTextResidualRisk(session, policyId, buildSafeOutput(session)).checksPassed).toBe(
      false
    );
  });
});

describe.each(policies)("RC-B explicit-name negative control %s", (policyId) => {
  it("does not delete an ambiguous clinical heading following Paciente:", () => {
    const clinical = "Paciente: ESTADO GENERAL. No suspender 2,5 mg.";
    const { safe } = reviewed(clinical, policyId);
    expect(safe.text).toContain("ESTADO GENERAL");
    expect(safe.text).toContain("No suspender 2,5 mg.");
  });
  it("preserves a medication name label", () => {
    const clinical = "Nombre del fármaco: PREDNISONA. Dosis 2,5 mg.";
    const { safe, risk } = reviewed(clinical, policyId);
    expect(safe.text).toContain(clinical);
    expect(risk.checksPassed).toBe(true);
  });
});

describe.each(policies)("RC-B F-035/F-040 clinical context %s", (policyId) => {
  it.each([
    "Centro sanitario Santa Aurora",
    "Centro ficticio Santa Aurora",
    "Centro asistencial Santa Aurora",
  ])("protects explicit facility %s without consuming clinical facts", (center) => {
    const clinical = "confirmó ausencia de alergias. Mantener 2,5 mg.";
    const { safe, risk } = reviewed("Derivado al " + center + " " + clinical, policyId);
    expect(safe.text).not.toContain("Santa Aurora");
    expect(safe.text).toContain(clinical);
    expect(risk.checksPassed).toBe(true);
  });
  it.each(["confirmó", "indicó", "descartó", "prescribió"])(
    "preserves clinical verb %s after a professional",
    (verb) => {
      const clinical = verb + " ausencia de alergias.";
      const { safe, risk } = reviewed("El Dr. Álvaro Zafiro " + clinical, policyId);
      expect(safe.text).not.toContain("Zafiro");
      expect(safe.text).toContain(clinical);
      expect(risk.checksPassed).toBe(true);
    }
  );
  it("does not classify clinical uses of centro as a named facility", () => {
    const clinical = "Dolor en centro del tórax. Control estable.";
    expect(reviewed(clinical, policyId).safe.text).toContain(clinical);
  });
});

describe.each(policies)("RC-C F-020/F-034 qualifiers %s", (policyId) => {
  it.each([
    ["CIP autonómico: ", "4600012345"],
    ["CIP AUTONOMICO: ", "ABCD4600012345"],
    ["Pasaporte ficticio: ", "PAS-FICT-0001234"],
    ["Número de pasaporte: ", "ZZ-1234567"],
    ["Pasaporte número: ", "ZZ/1234567"],
  ])("protects the complete labelled value after %s", (label, marker) => {
    const clinical = "Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL.";
    const { safe, risk } = reviewed(label + marker + ". " + clinical, policyId);
    expect(safe.text).not.toContain(marker);
    expect(safe.text).toContain(clinical);
    expect(risk.checksPassed).toBe(true);
  });
  it.each([
    "CIP autonómico: 4600012345",
    "Pasaporte ficticio: PAS-FICT-0001234",
    "Número de pasaporte: ZZ-1234567",
    "Pasaporte número: ZZ/1234567",
  ])("blocks a missed qualified identifier independently of detections: %s", (originalText) => {
    const session = createReviewSession({ originalText, detections: [] });
    const risk = assessTextResidualRisk(session, policyId, buildSafeOutput(session));
    expect(risk.checksPassed).toBe(false);
    expect(risk.findings.some((f) => f.code === "direct-signal" && f.severity === "blocker")).toBe(
      true
    );
  });
  it("does not capture ordinary clinical prose after a documentary word", () => {
    const clinical =
      "Pasaporte pendiente de revisión. Control estable. Budesonida 200 mcg cada 12 horas.";
    expect(reviewed(clinical, policyId).safe.text).toContain(clinical);
  });
});

describe.each(policies)("RC-C F-030 %s", (policyId) => {
  it("removes empty health identity fields, preserving the complete clinical witness", () => {
    const clinical =
      "Diagnóstico: asma bronquial. Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL.";
    const { safe, risk } = reviewed(
      "Número de historia: 88-112233. CIP autonómico: 4600012345.\n" + clinical,
      policyId
    );
    expect(safe.text.trim()).toBe(clinical);
    expect(risk.checksPassed).toBe(true);
  });
  it("removes a chain of deleted documentary fields without losing the retained location or clinical clauses", () => {
    const clinical =
      "Diagnóstico: asma bronquial. Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL.";
    const { safe, risk } = reviewed(
      "DNI ficticio 00000000T; NIE ficticio X0000000T; pasaporte ficticio PAS-FICT-0001234; teléfono 600123456; dirección Calle Falsa 123, 28080 Madrid.\n" +
        clinical,
      policyId
    );
    // F-030 permits the repaired field-label colon; the location remains.
    expect(safe.text).toMatch(/^dirección:? /);
    expect(safe.text).not.toMatch(/(?:ficticio|teléfono)\s*[;.]/i);
    expect(safe.text).toContain(clinical);
    expect(risk.checksPassed).toBe(true);
  });
});

describe.each(policies)("RC-C OBS-RCC-02 %s", (policyId) => {
  it.each([
    "Avenida de los Olmos 45, 3.º B",
    "Calle Zafiro 45, 2.ª planta",
    "Calle Zafiro 45, portal 2, 4.° A",
    "Calle Zafiro 45, piso 3.º, puerta B",
  ])("covers the dwelling component without capturing the following sentence: %s", (address) => {
    const clinical = "Grado 3.º de gravedad. Budesonida 200 mcg cada 12 horas. No suspender.";
    const text = "Domicilio: " + address + ". " + clinical;
    const { result, safe, risk } = reviewed(text, policyId);
    expect(
      result.entities.some(
        (e) => e.subtype === "direccion" && text.slice(e.position.start, e.position.end) === address
      )
    ).toBe(true);
    expect(safe.text).toContain(clinical);
    expect(safe.text).not.toContain(address);
    expect(safe.text).not.toMatch(/(?:[ºª°] B|[ºª°] planta|[ºª°] A|puerta B)/);
    expect(risk.checksPassed).toBe(true);
  });
  it("does not join a clinical ordinal to a prior address sentence", () => {
    const clinical = "3.º grado de bloqueo. Dosis 2,5 mg. No suspender.";
    const { result, safe } = reviewed("Domicilio: Calle Zafiro 45. " + clinical, policyId);
    expect(result.entities.some((e) => e.subtype === "direccion" && e.text.includes("grado"))).toBe(
      false
    );
    expect(safe.text).toContain(clinical);
  });
});

describe.each(policies)("RC-D F-020 linguistic family %s", (policyId) => {
  const clinical = "No refiere dolor. Budesonida 200 mcg cada 12 horas.";
  const labels = [
    "Tarjeta sanitaria",
    "Número de tarjeta sanitaria",
    "CIP",
    "SIP",
    "TIS",
    "TSI",
    "TS",
  ];
  const qualifiers = [
    "autonómica",
    "autonómico",
    "AUTONOMICA",
    "AUTONOMICO",
    "autonómica".normalize("NFD"),
    "autonómico".normalize("NFD"),
  ];
  it.each(labels)(
    "protects the complete explicit family for %s, with six qualifier forms and separators",
    (label) => {
      for (const qualifier of qualifiers) {
        for (const separator of [": ", "- ", " "]) {
          const marker = "5918273640";
          const originalText = label + " " + qualifier + separator + marker;
          const { result, safe, risk } = reviewed(originalText + ". " + clinical, policyId);
          expect(
            result.entities.some((e) => e.subtype === "tarjeta_sanitaria" && e.text === marker),
            originalText
          ).toBe(true);
          expect(safe.text, originalText).not.toContain(marker);
          expect(safe.text, originalText).toContain(clinical);
          expect(risk.checksPassed, originalText).toBe(true);
          const missed = createReviewSession({ originalText, detections: [] });
          const independent = assessTextResidualRisk(missed, policyId, buildSafeOutput(missed));
          expect(
            independent.findings.some(
              (f) => f.code === "direct-signal" && f.severity === "blocker"
            ),
            originalText
          ).toBe(true);
        }
      }
    }
  );
  it("preserves a clinical number after an unrelated mention", () => {
    const text =
      "Tarjeta sanitaria autonómica pendiente de renovación. Hb 12,4 g/dL. No refiere dolor.";
    expect(reviewed(text, policyId).safe.text).toContain(text);
  });
});

describe.each(policies)("RC-D RCC-DATE-01 semantic witnesses %s", (policyId) => {
  const clinical = "Diagnóstico: asma. Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL.";
  it.each([
    "Nacida el 14/02/1975.",
    "Nacido el 14/02/1975.",
    "F. nac.: 14/02/1975.",
    "Ingreso 03/02/2024. Alta 09/02/2024.",
    "Ingreso 03/02/2024 y alta 09/02/2024.",
  ])("does not fabricate a visit from an explicit non-visit event: %s", (source) => {
    const { safe, risk } = reviewed(source + " " + clinical, policyId);
    expect(safe.text).not.toMatch(/Visita\s+\d/i);
    expect(safe.text).toContain(clinical);
    expect(risk.checksPassed).toBe(true);
  });
});

describe.each(policies)("RC-D RCC-ID-02 explicit identity codes %s", (policyId) => {
  const clinical = "Diagnóstico: asma. Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL.";
  it.each([
    ["Centro ficticio ", "CENTRO_C1-T110"],
    ["Profesional ficticio ", "MED_C1-T110"],
    ["Paciente identificado como ", "CLIN_C1-T111"],
    ["Código de centro: ", "CS-98765"],
    ["Identificador del profesional: ", "MED_98765"],
    ["ID de paciente: ", "PX/012345"],
    ["Número de colegiado: ", "987654"],
    ["CÓDIGO DEL PACIENTE: ".normalize("NFD"), "PAX-123456"],
  ] as const)("protects %s %s without associating identities", (label, marker) => {
    const originalText = label + marker + "; identidad no confirmada. " + clinical;
    const { result, safe, risk } = reviewed(originalText, policyId);
    expect(result.entities.some((e) => e.type === "IDENTIFICADOR" && e.text === marker)).toBe(true);
    expect(safe.text).not.toContain(marker);
    expect(safe.text).toContain("identidad no confirmada. " + clinical);
    expect(risk.checksPassed).toBe(true);
    const missed = createReviewSession({ originalText, detections: [] });
    const independent = assessTextResidualRisk(missed, policyId, buildSafeOutput(missed));
    expect(
      independent.findings.some((f) => f.code === "direct-signal" && f.severity === "blocker")
    ).toBe(true);
  });
  it.each([
    "Texto clínico: &lt;em&gt;CLIN_C1-T114&lt;/em&gt;.",
    "Código de diagnóstico: J45.9.",
    "Código de procedimiento: PROC-1234.",
    "Centro del tórax. Sin fiebre.",
    "Paciente identificado como estable. No suspender 2,5 mg.",
    "Profesional ficticio pendiente de revisión.",
  ])("does not infer identity from a clinical/generic context: %s", (source) => {
    const { result, safe } = reviewed(source, policyId);
    expect(result.entities.some((e) => e.subtype === "codigo_identidad")).toBe(false);
    expect(safe.text).toContain(source);
  });
});
