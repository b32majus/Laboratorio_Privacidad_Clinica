import { describe, expect, it } from "vitest";

import {
  ReviewSessionError,
  applyDecision,
  createReviewSession,
  getFinalText,
  getProgress,
  type ReviewSession,
} from "../review/review-domain";
import {
  SafeOutputError,
  buildSafeOutput,
  isSafeOutput,
  serializeSafeOutput,
  type SafeOutput,
} from "./safe-output";

/**
 * Fail-closed adversarial oracle for Work Order T08 U1 (Safe Output
 * service). All fixtures are synthetic Spanish clinical-style text; no
 * real content anywhere.
 *
 * The structural invariant is proven structurally (own enumerable key set
 * + value-shape assertions), NOT by forbidden-word scans: a planted
 * audit-data violation must fail the same assertion the real output must
 * pass, so this oracle can genuinely disagree with the implementation.
 */

const SOURCE = "Nombre: Carmen Sánchez\nTeléfono 612345678. NHC 2024/089756.";
const NAME_START = SOURCE.indexOf("Carmen Sánchez");
const NAME_END = NAME_START + "Carmen Sánchez".length;
const PHONE_START = SOURCE.indexOf("612345678");
const PHONE_END = PHONE_START + "612345678".length;
const NHC_START = SOURCE.indexOf("2024/089756");
const NHC_END = NHC_START + "2024/089756".length;

/**
 * Session whose detections carry adversarial reviewer-note metadata and
 * whose requiresReview flags are explicitly set (mandatory decisions).
 */
function adversarialSession(): ReviewSession {
  return createReviewSession({
    originalText: SOURCE,
    detections: [
      {
        type: "NOMBRE",
        start: NAME_START,
        end: NAME_END,
        confidence: 0.95,
        proposed: "PACIENTE-1",
        reason: "regex NombrePropio",
        note: "nota interna de revisión: verificar apellidos",
        requiresReview: true,
      },
      {
        type: "IDENTIFICADOR",
        start: PHONE_START,
        end: PHONE_END,
        confidence: 0.6,
        proposed: "",
        note: "teléfono sintético sin código de país",
        requiresReview: true,
      },
      {
        type: "IDENTIFICADOR",
        start: NHC_START,
        end: NHC_END,
        confidence: 0.9,
        proposed: "ID-1",
        note: "NHC sintética del fixture",
        requiresReview: true,
      },
    ],
    sessionId: "safe-output-test-session",
  });
}

/** Fully decided session mixing accepted and modified decisions (with notes). */
function completedSession(): ReviewSession {
  const session = adversarialSession();
  let next = applyDecision(session, session.detections[0].id, "accepted");
  next = applyDecision(next, session.detections[1].id, "modified", {
    replacement: "TEL-REEMPLAZO",
    note: "sin código de país en la fuente",
  });
  next = applyDecision(next, session.detections[2].id, "accepted");
  return next;
}

/** Structural assertion the real output must pass and planted leaks must fail. */
function assertStructuralSafeOutput(value: unknown): void {
  const failures: string[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("structural violation: Safe Output must be a plain object");
  }
  const keys = Object.keys(value).sort();
  const allowed = ["kind", "text"];
  if (keys.length !== allowed.length || keys.some((k, i) => k !== allowed[i])) {
    failures.push(
      `own enumerable keys must be exactly ${JSON.stringify(allowed)}, got ${JSON.stringify(keys)}`
    );
  }
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(v)) {
      failures.push(`value at "${key}" is array-shaped (possible mapping table)`);
    } else if (typeof v === "object" && v !== null) {
      failures.push(`value at "${key}" is object-shaped (possible metadata container)`);
    } else if (typeof v !== "string") {
      failures.push(`value at "${key}" must be a string, got ${typeof v}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`structural violation: ${failures.join("; ")}`);
  }
}

describe("fail-closed gate while mandatory review is pending", () => {
  it("throws the authority's typed error with code MANDATORY_REVIEW_PENDING", () => {
    const session = adversarialSession(); // nothing decided yet
    expect(getProgress(session).canFinalize).toBe(false);
    try {
      buildSafeOutput(session);
      throw new Error("expected buildSafeOutput to throw while review is pending");
    } catch (error) {
      expect(error).toBeInstanceOf(ReviewSessionError);
      expect((error as ReviewSessionError).code).toBe("MANDATORY_REVIEW_PENDING");
    }
  });

  it("stays blocked with exactly one pending detection remaining", () => {
    const session = adversarialSession();
    const oneLeft = applyDecision(
      applyDecision(session, session.detections[0].id, "accepted"),
      session.detections[1].id,
      "accepted"
    );
    expect(getProgress(oneLeft).pending).toBe(1);
    expect(() => buildSafeOutput(oneLeft)).toThrowError(ReviewSessionError);
  });
});

describe("completed session: exact canonical final text", () => {
  it("output.text is byte-equal to the session's canonical final text", () => {
    const session = completedSession();
    const output = buildSafeOutput(session);
    expect(output.text).toBe(getFinalText(session));
    // Transformed spans no longer carry their original values.
    expect(output.text).not.toContain("Carmen Sánchez");
    expect(output.text).not.toContain("2024/089756");
  });

  it("returns a frozen plain object with the minimal shape", () => {
    const output = buildSafeOutput(completedSession());
    expect(Object.isFrozen(output)).toBe(true);
    assertStructuralSafeOutput(output);
    expect(output.kind).toBe("safe-output");
  });
});

describe("restored / keep-original decisions are honored", () => {
  it("keeps the exact restored span while other spans stay transformed", () => {
    const session = adversarialSession();
    // Restore the name span; transform the other two.
    let next = applyDecision(session, session.detections[0].id, "restored");
    next = applyDecision(next, session.detections[1].id, "modified", {
      replacement: "TEL-REEMPLAZO",
    });
    next = applyDecision(next, session.detections[2].id, "accepted");
    expect(getProgress(next).restored).toBe(1);

    const output = buildSafeOutput(next);
    expect(output.text).toBe(getFinalText(next));
    // The explicitly restored original span remains, byte-exact, in place.
    expect(output.text.slice(NAME_START, NAME_END)).toBe("Carmen Sánchez");
    expect(output.text.startsWith("Nombre: Carmen Sánchez\n")).toBe(true);
    // Everything else is still transformed.
    expect(output.text).not.toContain("612345678");
    expect(output.text).toContain("TEL-REEMPLAZO");
  });
});

describe("structural invariant: no audit data can reach the Safe Output", () => {
  it("adversarial notes/metadata never appear in the output's own shape", () => {
    // Completed session whose detections AND decisions carry reviewer notes.
    const session = completedSession();
    const output = buildSafeOutput(session);

    // Own enumerable shape is exactly the allowed key set.
    expect(new Set(Object.keys(output))).toEqual(new Set(["kind", "text"]));
    // No value is array- or object-shaped: no mapping tables, no metadata.
    for (const value of Object.values(output)) {
      expect(Array.isArray(value)).toBe(false);
      expect(typeof value === "object" && value !== null).toBe(false);
    }
    // And the shared structural assertion passes on the real output.
    assertStructuralSafeOutput(output);
  });

  it("the oracle can disagree: a planted audit-data fixture fails the same assertion", () => {
    const session = completedSession();
    const finalText = getFinalText(session);
    // Deliberately broken fixture: audit data mapped into the output object.
    const broken = {
      kind: "safe-output",
      text: finalText,
      originalText: SOURCE,
      mappings: [{ original: "Carmen Sánchez", replacement: "PACIENTE-1" }],
      reviewerNotes: ["nota interna de revisión: verificar apellidos"],
      detectionCount: 3,
    };
    expect(() => assertStructuralSafeOutput(broken)).toThrowError(/structural violation/);
    // The broken shape is also rejected by the structural guard.
    expect(isSafeOutput(broken)).toBe(false);
  });
});

describe("deterministic TXT serialization", () => {
  it("is deterministic and byte-exact with the final text", () => {
    const output = buildSafeOutput(completedSession());
    const first = serializeSafeOutput(output);
    const second = serializeSafeOutput(output);
    expect(first).toBe(second);
    expect(first).toBe(output.text);
    expect(first).toContain("PACIENTE-1");
    expect(first).not.toContain(SOURCE);
  });

  it("fails closed on values that are not structurally valid Safe Output", () => {
    const session = completedSession();
    const output = buildSafeOutput(session);
    const broken = { ...output, mappings: [{ original: "x", replacement: "y" }] };
    expect(() => serializeSafeOutput(broken as unknown as SafeOutput)).toThrowError(
      SafeOutputError
    );
    expect(() => serializeSafeOutput(undefined as unknown as SafeOutput)).toThrowError(
      SafeOutputError
    );
  });
});

/**
 * Corrective C1 oracle session: one manual detection over a planted
 * synthetic sensitive value, with NO proposal (proposed === undefined).
 * Through `accepted` this detection must never complete the review.
 */
function manualNoProposalSession(): ReviewSession {
  const text = `Informe: SECRETO-123 al final.`;
  const start = text.indexOf("SECRETO-123");
  return createReviewSession({
    originalText: text,
    sessionId: "c1-manual-no-proposal",
    detections: [
      {
        type: "SOSPECHOSO",
        start,
        end: start + "SECRETO-123".length,
        source: "manual",
        requiresReview: true,
      },
    ],
  });
}

describe("corrective C1: accepted cannot complete a detection without a proposal", () => {
  const PLANTED = "SECRETO-123";

  it("accepted throws and Safe Output stays unbuildable (fail-closed)", () => {
    const session = manualNoProposalSession();
    const id = session.detections[0].id;
    expect(session.detections[0].proposed).toBeUndefined();
    expect(() => applyDecision(session, id, "accepted")).toThrowError(ReviewSessionError);
    try {
      applyDecision(session, id, "accepted");
      throw new Error("expected applyDecision accepted to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ReviewSessionError);
      expect((error as ReviewSessionError).code).toBe("INVALID_DECISION");
    }
    // The rejected call recorded nothing: the review cannot complete...
    expect(getProgress(session).canFinalize).toBe(false);
    // ...so no completed Safe Output can exist, serialized or not.
    expect(() => buildSafeOutput(session)).toThrowError(ReviewSessionError);
    expect(() => serializeSafeOutput(buildSafeOutput(session))).toThrowError();
  });

  it("legitimate path: modified replacement removes the planted value from the serialized Safe Output", () => {
    const session = manualNoProposalSession();
    const id = session.detections[0].id;
    const next = applyDecision(session, id, "modified", { replacement: "[REEMPLAZO]" });
    expect(getProgress(next).canFinalize).toBe(true);
    const serialized = serializeSafeOutput(buildSafeOutput(next));
    expect(serialized).not.toContain(PLANTED);
    expect(serialized).toContain("[REEMPLAZO]");
  });

  it("legitimate path: restored keeps the value as an explicit, visible completed decision", () => {
    const session = manualNoProposalSession();
    const id = session.detections[0].id;
    const next = applyDecision(session, id, "restored", { note: "contexto clínico" });
    const progress = getProgress(next);
    expect(progress.canFinalize).toBe(true);
    expect(progress.restored).toBe(1);
    expect(progress.restoredDetections.map((d) => d.id)).toEqual([id]);
    // Explicit preservation stays visible; it is never a silent drop.
    const output = buildSafeOutput(next);
    expect(serializeSafeOutput(output)).toContain(PLANTED);
  });
});

describe("isSafeOutput structural guard", () => {
  it("accepts a real output and rejects non-output shapes", () => {
    const output = buildSafeOutput(completedSession());
    expect(isSafeOutput(output)).toBe(true);
    expect(isSafeOutput({ kind: "safe-output" })).toBe(false);
    expect(isSafeOutput({ kind: "safe-output", text: 42 })).toBe(false);
    expect(isSafeOutput({ kind: "confidential-audit", text: "t" })).toBe(false);
    expect(isSafeOutput(null)).toBe(false);
    expect(isSafeOutput(["safe-output"])).toBe(false);
    expect(isSafeOutput("safe-output")).toBe(false);
  });
});

describe("F-030 scope-bound contact deletion", () => {
  it.each([
    [
      "Correo: synthetic@example.invalid. No suspender 2,5 mg.",
      "synthetic@example.invalid",
      "email",
      "No suspender 2,5 mg.",
    ],
    [
      "Control estable. +34 600123456. No suspender.",
      "600123456",
      "telefono",
      "Control estable. No suspender.",
    ],
  ])(
    "removes an empty contact clause, not its neighbouring clinical facts",
    (text, original, subtype, expected) => {
      const start = text.indexOf(original);
      const session = createReviewSession({
        originalText: text,
        detections: [
          { type: "IDENTIFICADOR", subtype, start, end: start + original.length, proposed: "" },
        ],
      });
      const reviewed = applyDecision(session, session.detections[0].id, "accepted");
      expect(buildSafeOutput(reviewed).text).toBe(expected);
      expect(
        buildSafeOutput(applyDecision(session, session.detections[0].id, "restored")).text
      ).toBe(text);
    }
  );
  it("does not clean pre-existing empty labels or neighbouring dosage and duration", () => {
    const text =
      "Correo: . Dosis 2,5 mg. No suspender. Contacto synthetic@example.invalid; 3 días.";
    const marker = "synthetic@example.invalid";
    const start = text.indexOf(marker);
    const session = createReviewSession({
      originalText: text,
      detections: [
        {
          type: "IDENTIFICADOR",
          subtype: "email",
          start,
          end: start + marker.length,
          proposed: "",
        },
      ],
    });
    expect(buildSafeOutput(applyDecision(session, session.detections[0].id, "accepted")).text).toBe(
      "Correo: . Dosis 2,5 mg. No suspender. Contacto ; 3 días."
    );
  });
});

describe("RC-C F-030 decision-local identity field cleanup", () => {
  it.each([
    ["Diabetes tipo 2. DNI 87654321X", "Diabetes tipo 2."],
    ["DNI: 87654321X.", ""],
    ["No consta DNI 87654321X", "No consta DNI "],
    ["DNI 87654321X en revisión", "DNI  en revisión"],
  ])("composes deleted terminal fields safely: %s", (text, expected) => {
    const start = text.indexOf("87654321X");
    const session = createReviewSession({
      originalText: text,
      detections: [{ type: "IDENTIFICADOR", subtype: "dni", start, end: start + 9, proposed: "" }],
    });
    const id = session.detections[0].id;
    const accepted = applyDecision(session, id, "accepted");
    expect(buildSafeOutput(accepted).text).toBe(expected);
    expect(buildSafeOutput(applyDecision(accepted, id, "restored")).text).toBe(text);
  });
  it("preserves a restored field and never deletes a pre-existing empty label", () => {
    const text =
      "DNI ficticio 00000000T; NIE ficticio X0000000T; Dosis 2,5 mg. CIP: . No suspender.";
    const fields = ["00000000T", "X0000000T"];
    let session = createReviewSession({
      originalText: text,
      detections: fields.map((original, i) => ({
        type: "IDENTIFICADOR",
        subtype: i === 0 ? "dni" : "nie",
        start: text.indexOf(original),
        end: text.indexOf(original) + original.length,
        proposed: "",
      })),
    });
    for (const detection of session.detections)
      session = applyDecision(session, detection.id, "accepted");
    expect(buildSafeOutput(session).text).toBe("Dosis 2,5 mg. CIP: . No suspender.");
    session = applyDecision(session, session.detections[1].id, "restored");
    expect(buildSafeOutput(session).text).toBe(
      "NIE ficticio X0000000T; Dosis 2,5 mg. CIP: . No suspender."
    );
  });
  it("does not remove a neighbouring clinical clause or an unrelated documentary word", () => {
    const text = "No consta DNI ficticio 00000000T; se mantiene tratamiento 2,5 mg.";
    const original = "00000000T";
    const start = text.indexOf(original);
    const session = createReviewSession({
      originalText: text,
      detections: [
        {
          type: "IDENTIFICADOR",
          subtype: "dni",
          start,
          end: start + original.length,
          proposed: "",
        },
      ],
    });
    expect(buildSafeOutput(applyDecision(session, session.detections[0].id, "accepted")).text).toBe(
      "No consta DNI ficticio ; se mantiene tratamiento 2,5 mg."
    );
  });
});

describe("RC-D F-030 decision-local composition", () => {
  it.each([
    {
      text: "Número de historia: 88-112233. CIP autonómico: 4600012345.\nDiagnóstico: asma.",
      values: ["88-112233", "4600012345"],
      types: ["IDENTIFICADOR", "IDENTIFICADOR"],
      subtypes: ["nhc", "tarjeta_sanitaria"],
      proposals: ["", ""],
      expected: "Diagnóstico: asma.",
    },
    {
      text: "Fecha de nacimiento 14/02/1975. Visita 19/11/2026. Sin fiebre.",
      values: ["14/02/1975", "19/11/2026"],
      types: ["FECHA", "FECHA"],
      subtypes: ["fecha_completa", "fecha_completa"],
      proposals: ["", "Visita 1 (hace 1 semana)"],
      expected: "Visita 1 (hace 1 semana). Sin fiebre.",
    },
    {
      text: "Domicilio: Avenida Falsa 45, 28080 Madrid. Mismo domicilio.",
      values: ["Avenida Falsa 45", "28080", "Madrid"],
      types: ["UBICACION", "IDENTIFICADOR", "UBICACION"],
      subtypes: ["direccion", "codigo_postal", "ciudad"],
      proposals: ["Zona Geografica", "", "Zona Geografica"],
      expected: "Domicilio: Zona Geografica. Mismo domicilio.",
    },
    {
      text: "dirección Calle Falsa 123. Sin fiebre.",
      values: ["Calle Falsa 123"],
      types: ["UBICACION"],
      subtypes: ["direccion"],
      proposals: ["Zona Geografica"],
      expected: "dirección: Zona Geografica. Sin fiebre.",
    },
  ])(
    "normalizes only composed artifacts: $text",
    ({ text, values, types, subtypes, proposals, expected }) => {
      const original = createReviewSession({
        originalText: text,
        detections: values.map((value, i) => ({
          start: text.indexOf(value),
          end: text.indexOf(value) + value.length,
          type: types[i],
          subtype: subtypes[i],
          proposed: proposals[i],
        })),
      });
      let session = original;
      for (const d of session.detections) session = applyDecision(session, d.id, "accepted");
      expect(buildSafeOutput(session).text).toBe(expected);
      for (const d of session.detections) session = applyDecision(session, d.id, "restored");
      expect(buildSafeOutput(session).text).toBe(text);
    }
  );
  it("does not normalize duplicated original words or a manual replacement", () => {
    const text = "Visita Visita 2. Control estable. Visita 19/11/2026.";
    const value = "19/11/2026";
    const start = text.indexOf(value);
    const original = createReviewSession({
      originalText: text,
      detections: [
        {
          start,
          end: start + value.length,
          type: "FECHA",
          subtype: "fecha_completa",
          proposed: "Visita 3",
        },
      ],
    });
    expect(
      buildSafeOutput(applyDecision(original, original.detections[0].id, "accepted")).text
    ).toBe("Visita Visita 2. Control estable. Visita 3.");
    expect(
      buildSafeOutput(
        applyDecision(original, original.detections[0].id, "modified", {
          replacement: "Visita personalizada",
        })
      ).text
    ).toBe("Visita Visita 2. Control estable. Visita Visita personalizada.");
  });
});
