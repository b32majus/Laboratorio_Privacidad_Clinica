import { boundBatchFixture } from "./batch-test-fixtures.d026";
import { bindSingleOutputAvailability } from "./output-authorization.d026";
import { beginProcessing, completeProcessing } from "../domain/job";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";

import {
  beginItemProcessing,
  beginItemRead,
  createJob,
  recordItemProcessed,
  recordItemRead,
  recordItemReviewCompletion,
  removeBatchItem,
  setPolicy,
  withReviewState,
  type Job,
} from "../domain/job";
import {
  applyDecision,
  canFinalize,
  createReviewSession,
  getProgress,
  type ReviewSession,
} from "../review/review-domain";
import { createStructuredConfiguration } from "../structured/configuration";
import type { StructuredGrid } from "../structured/grid";
import { buildStructuredTransformPlan } from "../structured/transform-plan";
import { prepareStructuredOutput } from "../structured/transformed-dataset";
import { batchFailedItemsMessage } from "./privacyGateModel";
import { PrivacyGate } from "./PrivacyGate";

/**
 * Oracles for the Privacy Gate factual view (Work Order T08 U3; SPEC §6).
 *
 * The gate is driven around a REAL ReviewSession + Job and every assertion
 * derives from domain state (progress, pending detections, job outputs),
 * never from private component internals. Fixtures are synthetic clinical
 * text; no real content anywhere.
 *
 * D-006 claims gate: the rendered output must never contain a privacy
 * score, a safe percentage, an anonymity claim, GDPR certification or any
 * other certification wording — the gate reports factual state only.
 */
const FORBIDDEN_CLAIMS = /privacy score|safe percentage|anonym\w*|gdpr|certif\w*/i;

const SOURCE = "Nombre: Carmen Sánchez. Teléfono 612345678.";
const NAME_START = SOURCE.indexOf("Carmen Sánchez");
const NAME_END = NAME_START + "Carmen Sánchez".length;
const PHONE_START = SOURCE.indexOf("612345678");
const PHONE_END = PHONE_START + "612345678".length;

function buildJob(): Job {
  return createJob({ type: "pasted-text", text: SOURCE });
}

/**
 * Deterministic two-detection session built through the real domain API.
 * FECHA is a non-direct detection type: aggregate decision counts over the
 * session must stay neutrally worded for it (corrective C2).
 */
function buildSession(): ReviewSession {
  return createReviewSession({
    originalText: SOURCE,
    sessionId: "privacy-gate-test",
    detections: [
      {
        type: "NOMBRE",
        start: NAME_START,
        end: NAME_END,
        confidence: 0.95,
        proposed: "PACIENTE-1",
      },
      {
        type: "IDENTIFICADOR",
        start: PHONE_START,
        end: PHONE_END,
        confidence: 0.9,
        proposed: "ID-1",
      },
    ],
  });
}

/** Deterministic session whose only detections are non-direct FECHA spans. */
function buildFechaSession(): ReviewSession {
  const source = "Fecha de nacimiento: 12/03/1984. Fecha de visita: 02/06/2024.";
  const first = source.indexOf("12/03/1984");
  const second = source.indexOf("02/06/2024");
  return createReviewSession({
    originalText: source,
    sessionId: "privacy-gate-fecha-test",
    detections: [
      {
        type: "FECHA",
        start: first,
        end: first + "12/03/1984".length,
        confidence: 0.9,
        proposed: "[FECHA-1]",
      },
      {
        type: "FECHA",
        start: second,
        end: second + "02/06/2024".length,
        confidence: 0.9,
        proposed: "[FECHA-2]",
      },
    ],
  });
}

function renderGate(
  job: Job,
  review: ReviewSession | null,
  batchSessions?: Readonly<Record<number, ReviewSession>> | null
) {
  return render(<PrivacyGate job={job} review={review} batchSessions={batchSessions} />);
}

/**
 * Mirror of the state-bridge write (useJobSession.withDerivedReviewState):
 * output availability is derived from the review in the same atomic step.
 * The real bridge write is exercised end-to-end by the App flow tests.
 */
function withBridgeOutputs(job: Job, review: ReviewSession): Job {
  const base = Object.freeze({
    ...job,
    source: Object.freeze({ type: "pasted-text" as const, text: review.originalText }),
    review: Object.freeze({ complete: canFinalize(review) }),
  });
  const processed = completeProcessing(beginProcessing(base));
  return Object.freeze({ ...processed, outputs: bindSingleOutputAvailability(processed, review) });
}

afterEach(cleanup);

describe("PrivacyGate (T08 U3)", () => {
  it("renders the explicit blocked message with the pending count while mandatory decisions are pending", () => {
    const job = buildJob();
    const review = buildSession(); // both detections pending
    renderGate(job, review);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "La descarga segura está bloqueada mientras 2 decisiones de revisión obligatorias están pendientes."
    );
    // Fail-closed availability: nothing is ready while a decision is pending.
    expect(screen.getByText("Salida segura:")).toBeInTheDocument();
    expect(screen.getByText("No preparada")).toBeInTheDocument();
  });

  it("renders factual treated counts for a completed review with accepted and modified decisions", () => {
    const job = buildJob();
    let review = buildSession();
    review = applyDecision(review, review.detections[0].id, "accepted");
    review = applyDecision(review, review.detections[1].id, "modified", {
      replacement: "[TELEFONO]",
    });
    renderGate(withBridgeOutputs(job, review), review);

    // No blocked state once every mandatory decision is complete.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    const summary = screen.getByRole("group", { name: /resumen de la revisión/i });
    expect(summary).toHaveTextContent("Sustituciones aceptadas: 1");
    expect(summary).toHaveTextContent("Sustituciones modificadas: 1");
    expect(summary).toHaveTextContent("Hallazgos manuales: 0");

    // Availability derived from the job's outputs (written by the bridge).
    expect(screen.getByText("Preparada")).toBeInTheDocument();
  });

  it(
    "keeps treated-count wording neutral for a completed non-direct type (FECHA): " +
      "no direct-identifier classification claim anywhere (corrective C2)",
    () => {
      const job = buildJob();
      let review = buildFechaSession();
      review = applyDecision(review, review.detections[0].id, "accepted");
      review = applyDecision(review, review.detections[1].id, "modified", {
        replacement: "[FECHA-2-EDITADA]",
      });
      const { container } = renderGate(withBridgeOutputs(job, review), review);

      const summary = screen.getByRole("group", { name: /resumen de la revisión/i });
      // Neutral, factual aggregate wording: counts over ALL detection types.
      expect(summary).toHaveTextContent("Hallazgos tratados:");
      expect(summary).toHaveTextContent("Sustituciones aceptadas: 1");
      expect(summary).toHaveTextContent("Sustituciones modificadas: 1");

      // The direct-identifier classification claim must be gone from the
      // whole rendered output, not only from the summary list.
      expect(container.textContent ?? "").not.toMatch(/direct identifier|identificador directo/i);

      expect(screen.getByText("Preparada")).toBeInTheDocument();
    }
  );

  it("shows a kept-original warning per restored detection, phrased as a completed decision, not leakage", () => {
    const job = buildJob();
    let review = buildSession();
    review = applyDecision(review, review.detections[0].id, "accepted");
    review = applyDecision(review, review.detections[1].id, "restored");
    renderGate(withBridgeOutputs(job, review), review);

    const warnings = screen.getByRole("list", { name: /avisos de originales conservados/i });
    expect(warnings).toHaveTextContent("kept-original");
    // Exact factual wording: the original was deliberately kept by reviewer
    // decision — restored is a legitimate completed decision, never framed
    // as correspondence leakage.
    expect(warnings).toHaveTextContent(
      "el texto original se conservó deliberadamente por decisión del revisor (restaurado)"
    );
    expect(warnings.textContent).not.toMatch(/leak/i);

    // The decision is complete, but direct original retention blocks Safe.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Preparada")).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Evaluación del resultado y riesgo residual" })
    ).toHaveTextContent("Hallazgos que requieren resolución");
  });

  it("shows the privacy policy used", () => {
    const job = setPolicy(buildJob(), "strict");
    renderGate(job, buildSession());
    expect(screen.getByText("Política de privacidad usada:")).toBeInTheDocument();
    expect(screen.getByText("Estricta")).toBeInTheDocument();
  });

  it("surfaces job errors factually when the job carries them", () => {
    const base = buildJob();
    const job = {
      ...base,
      errors: [
        { code: "extraction-failed", message: "Extraction failed for a synthetic document." },
      ],
    } as Job;
    renderGate(job, buildSession());
    const errors = screen.getByRole("list", { name: /errores del trabajo/i });
    expect(errors).toHaveTextContent("extraction-failed");
    expect(errors).toHaveTextContent("Extraction failed for a synthetic document.");
  });

  it("never renders score, percentage, anonymity, GDPR or certification claims (D-006 claims gate)", () => {
    const job = buildJob();
    let review = buildSession();
    review = applyDecision(review, review.detections[0].id, "restored");
    review = applyDecision(review, review.detections[1].id, "accepted");
    const { container } = renderGate(job, review);
    expect(container.textContent ?? "").not.toMatch(FORBIDDEN_CLAIMS);
  });
});

/**
 * T14 #18 WU-C: the candidate queue is reported factually by the gate. Only
 * the review authority (`getProgress`) supplies the facts; the row is a
 * neutral count and never a score or a safety claim.
 */
describe("PrivacyGate — low-confidence candidate facts (T14 #18 WU-C)", () => {
  const CANDIDATE_SOURCE = "Fisioterapeuta Nélida Otxoa realizó la sesión.";
  const CANDIDATE_SPAN = "Fisioterapeuta Nélida Otxoa";

  function candidateSession(): ReviewSession {
    const start = CANDIDATE_SOURCE.indexOf(CANDIDATE_SPAN);
    return createReviewSession({
      originalText: CANDIDATE_SOURCE,
      sessionId: "privacy-gate-candidate-test",
      detections: [
        {
          type: "NOMBRE",
          start,
          end: start + CANDIDATE_SPAN.length,
          confidence: 0.45,
          proposed: "Profesional Sanitario 1",
          reason: "REVISION_MANUAL",
          lowConfidence: true,
        },
      ],
    });
  }

  it("reports the factual candidate total and pending count once the review completes", () => {
    let review = candidateSession();
    review = applyDecision(review, review.detections[0].id, "restored");
    const { container } = renderGate(withBridgeOutputs(buildJob(), review), review);

    const summary = screen.getByRole("group", { name: /resumen de la revisión/i });
    expect(summary).toHaveTextContent("Candidatos de baja confianza:");
    expect(summary).toHaveTextContent("1 en total, 0 pendientes");
    // Factual counts only: no score, safe percentage, anonymity or certification.
    expect(container.textContent ?? "").not.toMatch(FORBIDDEN_CLAIMS);
  });

  it("renders no candidate row for a session without candidates (pre-T14 gate unchanged)", () => {
    let review = buildSession();
    review = applyDecision(review, review.detections[0].id, "accepted");
    review = applyDecision(review, review.detections[1].id, "accepted");
    const { container } = renderGate(withBridgeOutputs(buildJob(), review), review);
    expect(screen.getByRole("group", { name: /resumen de la revisión/i })).toBeInTheDocument();
    expect(container.textContent ?? "").not.toMatch(/baja confianza/i);
  });
});

/**
 * T17 #21 WU-C1 (SD-9): document-batch facts. The Job is the single authority
 * for item state; the active review session is `null` in these oracles, so a
 * null session must never break the gate. Fixtures are synthetic; no real
 * content anywhere.
 */
function buildBatchJob(names: readonly string[] = ["informe-a.txt", "informe-b.txt"]): Job {
  return createJob({
    type: "files",
    files: names.map((name) => ({ name, extension: "txt" })),
  });
}

/** Read one item successfully (queued → queued with held text). */
function readOk(job: Job, index: number, text: string): Job {
  return recordItemRead(beginItemRead(job, index), index, { ok: true, extractedText: text });
}

/** Fail one item's read with a typed adapter message (queued → error). */
function readFail(job: Job, index: number, message: string): Job {
  return recordItemRead(beginItemRead(job, index), index, {
    ok: false,
    error: { code: "pdf-no-text-layer", message },
  });
}

/** Drive one healthy item to its completed review state. */
function completeItem(job: Job, index: number, text: string): Job {
  const processed = recordItemProcessed(
    beginItemProcessing(readOk(job, index, text), index),
    index
  );
  return recordItemReviewCompletion(processed, index, true);
}

/** Item 0 failed, item 1 completed: review complete with one failed item. */
function failedBatchJob(): Job {
  const withFailure = readFail(buildBatchJob(), 0, "El PDF no tiene capa de texto.");
  const completed = completeItem(withFailure, 1, "Contenido sintético B.");
  return withReviewState(completed, { complete: true });
}

/** Both items read and queued: review incomplete, two pending items. */
function pendingBatchJob(): Job {
  return readOk(readOk(buildBatchJob(), 0, "Contenido sintético A."), 1, "Contenido sintético B.");
}

/** Both items completed: review complete, no failed items. */
function completedBatchJob(): Job {
  const first = completeItem(buildBatchJob(), 0, "Contenido sintético A.");
  const both = completeItem(first, 1, "Contenido sintético B.");
  return withReviewState(both, { complete: true });
}

/**
 * A finalizable per-item session (zero pending mandatory detections) for the
 * batch Confidential availability correspondence fixtures (CORA-89-01).
 */
function completedBatchSession(sessionId: string): ReviewSession {
  return createReviewSession({
    originalText: "Contenido sintético del documento.",
    detections: [],
    sessionId,
  });
}

/** A per-item session whose mandatory review decision is still pending. */
function pendingBatchSession(sessionId: string): ReviewSession {
  const name = "Carmen Sánchez";
  const start = SOURCE.indexOf(name);
  return createReviewSession({
    originalText: SOURCE,
    sessionId,
    detections: [
      {
        type: "NOMBRE",
        start,
        end: start + name.length,
        confidence: 0.95,
        proposed: "PACIENTE-1",
      },
    ],
  });
}

/**
 * Stale batch-output mirror fixture: forces BOTH mirrored output flags false
 * regardless of review completion. The Privacy Gate no longer trusts this
 * mirror for a batch (CORA-87-02): its Safe-summary readiness comes from the
 * shared {@link batchSafeSummaryReady} authority, so a stale mirror cannot
 * make the gate disagree with the Result or the serializer.
 */
function withBatchOutputs(job: Job): Job {
  return {
    ...job,
    outputs: { safeOutputReady: false, confidentialAuditReady: false },
  } as Job;
}

/**
 * #78 correction F1 boundary: EVERY item of the batch failed its read and was
 * then deliberately removed. The mirror of the bridge write
 * (`withDerivedBatchReviewState`) keeps `review.complete` false — no
 * evaluable item exists — and both output flags false (fail-closed).
 */
function allRemovedBatchJob(): Job {
  const failed = readFail(
    readFail(buildBatchJob(), 0, "El PDF no tiene capa de texto."),
    1,
    "El PDF no tiene capa de texto."
  );
  const removed = removeBatchItem(removeBatchItem(failed, 0), 1);
  return withBatchOutputs(withReviewState(removed, { complete: false }));
}

describe("PrivacyGate — document batch facts (T17 #21 WU-C1, SD-9)", () => {
  it("lists every batch item with a visible status and the failed item's message", () => {
    renderGate(failedBatchJob(), null);

    const list = screen.getByRole("list", { name: /estado de los documentos del lote/i });
    expect(list).toHaveTextContent("informe-a.txt");
    expect(list).toHaveTextContent("Error");
    expect(list).toHaveTextContent("El PDF no tiene capa de texto.");
    expect(list).toHaveTextContent("informe-b.txt");
    expect(list).toHaveTextContent("Completado");

    const counts = screen.getByRole("group", { name: /recuentos de documentos del lote/i });
    expect(counts).toHaveTextContent("Pendientes: 0");
    expect(counts).toHaveTextContent("Completados: 1");
    expect(counts).toHaveTextContent("Con error activo: 1");
    expect(counts).toHaveTextContent("Retirados: 0");
  });

  it("names the failed file and the remedy in the blocked copy", () => {
    renderGate(failedBatchJob(), null);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent('"informe-a.txt"');
    expect(alert).toHaveTextContent("El PDF no tiene capa de texto.");
    expect(alert).toHaveTextContent("Vuelve a la revisión y elige «Retirar del lote»");
  });

  it("blocks with the pending count across non-error items while review is incomplete", () => {
    renderGate(pendingBatchJob(), null);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "La descarga segura está bloqueada mientras 2 decisiones de revisión obligatorias están pendientes."
    );
    const list = screen.getByRole("list", { name: /estado de los documentos del lote/i });
    expect(list).toHaveTextContent("En cola");
    // No failed-items copy when there are no error items.
    expect(
      screen.queryByText(/no se pudo procesar|no se pudieron procesar/i)
    ).not.toBeInTheDocument();
  });

  it("never claims a factual error item for a pending, failure-free batch checkpoint", () => {
    // The exact defect (audit #62 F3): pending review decisions with no failed
    // item make `actionRequired` true while batch `outputBlocked` stays false,
    // so the checkpoint must not select the error-specific sentence.
    renderGate(pendingBatchJob(), null);

    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent("Necesita atención");
    expect(checkpoint).not.toHaveTextContent("Preparado");
    // No factual error is present, so none may be claimed.
    expect(checkpoint).not.toHaveTextContent(/error/i);
    expect(checkpoint).not.toHaveTextContent(/factual error item|error registrado/i);
    // The real cause — pending review decisions — is what the body reports.
    expect(checkpoint).toHaveTextContent(/decisiones de revisión obligatorias/i);

    // The separate factual pending-review alert is unchanged and still shown.
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "La descarga segura está bloqueada mientras 2 decisiones de revisión obligatorias están pendientes."
    );
  });

  it("never asserts review completion when every item of an all-failed batch was removed (#78 correction F1 boundary)", () => {
    const job = allRemovedBatchJob();
    // The authoritative review fact: no evaluable item exists, so the review
    // is NOT complete — the gate may never claim the opposite.
    expect(job.review.complete).toBe(false);

    renderGate(job, null);

    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    // Never the completion badge while view.complete is false.
    expect(checkpoint).toHaveTextContent("Necesita atención");
    expect(checkpoint).not.toHaveTextContent("Preparado");
    expect(checkpoint).not.toHaveTextContent(
      "Todas las decisiones de revisión obligatorias están registradas"
    );
    // The body states the factual boundary reason…
    expect(checkpoint).toHaveTextContent(
      /No queda ningún documento del lote disponible para revisión/i
    );
    expect(checkpoint).toHaveTextContent(/se retiraron deliberadamente/i);
    // …and never re-blocks on the already-resolved failures.
    expect(checkpoint).not.toHaveTextContent(/no se pudo procesar|no se pudieron procesar/i);

    // The removed items stay factual history: counted as failed, marked
    // removed, not hidden and not completed.
    const counts = screen.getByRole("group", { name: /recuentos de documentos del lote/i });
    expect(counts).toHaveTextContent("Con error activo: 0");
    expect(counts).toHaveTextContent("Retirados: 2");
    expect(counts).toHaveTextContent("Pendientes: 0");
    expect(counts).toHaveTextContent("Completados: 0");
    const items = screen.getByRole("list", { name: /estado de los documentos del lote/i });
    expect(items).toHaveTextContent("Retirado del lote");

    // Downloads remain unavailable as before: both output surfaces stay
    // closed for the batch (no evaluable item means the Safe summary is not
    // ready; Confidential has no accepted batch format).
    expect(screen.getByText("No disponible")).toBeInTheDocument();
    expect(
      screen.getByText(/La salida segura de un lote de documentos todavía no está lista/)
    ).toBeInTheDocument();
  });

  it("reflects the shared Safe-summary readiness for a fully reviewed error-free batch while Confidential mirrors the same shared fact", () => {
    // CORA-89-01: the Confidential "Available" fact is the ONE shared
    // batch-Confidential availability authority, so this oracle must supply
    // the COMPLETE current finalizable session set — a ready Job alone no
    // longer presents the batch Confidential artifact as available.
    const sessions = {
      0: createReviewSession({ originalText: "Contenido sintético A.", detections: [] }),
      1: createReviewSession({ originalText: "Contenido sintético B.", detections: [] }),
    };
    renderGate(boundBatchFixture(completedBatchJob(), sessions), null, sessions);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/no se pudo procesar|no se pudieron procesar/i)
    ).not.toBeInTheDocument();
    const counts = screen.getByRole("group", { name: /recuentos de documentos del lote/i });
    expect(counts).toHaveTextContent("Con error activo: 0");
    // CORA-87-02: a completed error-free batch authorizes the Safe summary
    // (the same shared readiness authority the Result and serializer use).
    // #89: the batch Confidential Audit flag is the SAME synchronized
    // availability mirror, so the Gate states the same availability fact;
    // the deliberate warning/confirm interaction lives in the batch Result.
    const availability = screen.getByRole("region", { name: "Disponibilidad de la salida" });
    expect(within(availability).getByText("Preparada")).toBeInTheDocument();
    expect(within(availability).getByText("Disponible")).toBeInTheDocument();
    expect(within(availability).getByText(/resumen-lote-seguro\.csv/)).toBeInTheDocument();
    expect(availability).toHaveTextContent("PDF individuales en un ZIP o un PDF consolidado");
    expect(availability).toHaveTextContent("No contiene texto clínico");
    expect(
      within(availability).getByText(
        /La Auditoría confidencial de un lote de documentos es el TXT de auditoría confidencial/
      )
    ).toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toMatch(
      /does not define a batch Safe Output format/
    );
  });

  it("never renders score, percentage, anonymity or certification claims with batch facts (D-006)", () => {
    const { container } = renderGate(failedBatchJob(), null);
    expect(container.textContent ?? "").not.toMatch(FORBIDDEN_CLAIMS);
  });
});

/**
 * CORA-87-02: the Privacy Gate consumes the ONE shared Safe-summary readiness
 * authority, so a not-ready batch is never presented as ready at the gate, and
 * no batch state claims that no Safe batch format exists.
 */
describe("PrivacyGate — shared Safe-summary readiness (CORA-87-02)", () => {
  it("shows the Safe summary as not ready for a pending batch", () => {
    renderGate(pendingBatchJob(), null);

    const availability = screen.getByRole("region", { name: "Disponibilidad de la salida" });
    expect(within(availability).getByText("No preparada")).toBeInTheDocument();
    expect(
      within(availability).getByText(
        /La salida segura de un lote de documentos todavía no está lista/
      )
    ).toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toMatch(
      /does not define a batch Safe Output format/
    );
  });

  it("shows the Safe summary as not ready with the factual blocker for an active-failure batch", () => {
    renderGate(failedBatchJob(), null);

    const availability = screen.getByRole("region", { name: "Disponibilidad de la salida" });
    expect(within(availability).getByText("No preparada")).toBeInTheDocument();
    // The factual blocker remains the active failed item's named remedy.
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/no se pudo procesar|no se pudieron procesar/i);
    expect(alert).toHaveTextContent('"informe-a.txt"');
  });
});

/**
 * CORA-89-01: the Privacy Gate consumes the ONE shared batch-Confidential
 * availability authority (`batchConfidentialAuditReady`) — the same
 * derivation the batch Result and the Confidential bytes authority consume.
 * A batch Job that is otherwise ready but whose current session authority is
 * missing or non-finalizable is therefore UNAVAILABLE at the gate too: the
 * gate can never contradict the Result or the builder about the same
 * artifact. The fully-authorized "Available" correspondence lives in the
 * completed-batch oracle above.
 */
describe("PrivacyGate — shared batch-Confidential availability (CORA-89-01)", () => {
  it("keeps Confidential unavailable for an otherwise ready batch whose completed item lacks its current session", () => {
    renderGate(withBatchOutputs(completedBatchJob()), null, {
      0: completedBatchSession("batch-gap-0"),
      // Index 1's exact current session is missing from the bridged authority.
    });

    const availability = screen.getByRole("region", { name: "Disponibilidad de la salida" });
    expect(within(availability).getByText("No disponible")).toBeInTheDocument();
    expect(
      within(availability).getByText(
        /La Auditoría confidencial de un lote de documentos todavía no está lista/
      )
    ).toBeInTheDocument();
  });

  it("keeps Confidential unavailable for an otherwise ready batch whose current session is no longer finalizable", () => {
    renderGate(withBatchOutputs(completedBatchJob()), null, {
      0: completedBatchSession("batch-stale-0"),
      1: pendingBatchSession("batch-stale-1"),
    });

    const availability = screen.getByRole("region", { name: "Disponibilidad de la salida" });
    expect(within(availability).getByText("No disponible")).toBeInTheDocument();
    expect(
      within(availability).getByText(
        /La Auditoría confidencial de un lote de documentos todavía no está lista/
      )
    ).toBeInTheDocument();
  });

  it("keeps Confidential unavailable when no current session authority exists at all", () => {
    renderGate(withBatchOutputs(completedBatchJob()), null);

    const availability = screen.getByRole("region", { name: "Disponibilidad de la salida" });
    expect(within(availability).getByText("No disponible")).toBeInTheDocument();
  });
});

/**
 * T17 #21 CORR-B: batch-wide restored-original warnings. A batch has one
 * ReviewSession per document, so the Privacy Gate aggregates warning facts
 * over the COMPLETE set of available sessions. The selected document is
 * navigation state only, so a restored decision in a non-active document
 * stays visible at the gate.
 */
describe("PrivacyGate — batch restored-original warnings (T17 #21 CORR-B)", () => {
  function restoredSession(text: string, sessionId: string): ReviewSession {
    const name = "Carmen Sánchez";
    const start = text.indexOf(name);
    const session = createReviewSession({
      originalText: text,
      sessionId,
      detections: [
        {
          type: "NOMBRE",
          start,
          end: start + name.length,
          confidence: 0.95,
          proposed: "PACIENTE-1",
        },
      ],
    });
    return applyDecision(session, session.detections[0].id, "restored");
  }

  function pendingSession(text: string, sessionId: string): ReviewSession {
    const name = "Roberto Díaz";
    const start = text.indexOf(name);
    return createReviewSession({
      originalText: text,
      sessionId,
      detections: [
        {
          type: "NOMBRE",
          start,
          end: start + name.length,
          confidence: 0.95,
          proposed: "PACIENTE-2",
        },
      ],
    });
  }

  it("shows document A's restored warning while document B is the active session", () => {
    const textA = "Contenido sintético A. Nombre: Carmen Sánchez.";
    const textB = "Contenido sintético B. Paciente: Roberto Díaz.";
    const sessionA = restoredSession(textA, "batch-a");
    const sessionB = pendingSession(textB, "batch-b");
    render(
      <PrivacyGate
        job={buildBatchJob()}
        review={sessionB}
        batchSessions={{ 0: sessionA, 1: sessionB }}
      />
    );

    // The active document is B (its own detections are pending), yet A's
    // restored decision is reported by the gate.
    const warnings = screen.getByRole("list", { name: /avisos de originales conservados/i });
    expect(warnings).toHaveTextContent("kept-original");
    expect(warnings).toHaveTextContent(
      "el texto original se conservó deliberadamente por decisión del revisor (restaurado)"
    );
    expect(getProgress(sessionB).restored).toBe(0);
  });

  it("does not synthesize the non-active document's warning from the active session alone", () => {
    const sessionA = restoredSession("Nombre: Carmen Sánchez.", "batch-a-only");
    const sessionB = pendingSession("Paciente: Roberto Díaz.", "batch-b-only");
    render(<PrivacyGate job={buildBatchJob()} review={sessionB} />);

    // Without the complete set, only B's (pending) facts are visible; A's
    // restored warning must not be inferred from B.
    expect(
      screen.queryByRole("list", { name: /avisos de originales conservados/i })
    ).not.toBeInTheDocument();
    // Sanity: A genuinely carries a restored decision.
    expect(getProgress(sessionA).restored).toBe(1);
  });
});

/**
 * UX-PILOT-02 (#55) presentation checkpoint: the three visual states are
 * driven by the SAME facts as before. These oracles assert the presentation
 * contract without introducing a second authority.
 */
describe("PrivacyGate — decision checkpoint (UX-PILOT-02 #55)", () => {
  it("shows the action-required checkpoint while mandatory decisions are pending", () => {
    renderGate(buildJob(), buildSession());
    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent("Necesita atención");
    expect(checkpoint).not.toHaveTextContent("Preparado");
  });

  it("shows the review-complete checkpoint once Safe Output is ready", () => {
    let review = buildSession();
    review = applyDecision(review, review.detections[0].id, "accepted");
    review = applyDecision(review, review.detections[1].id, "accepted");
    renderGate(withBridgeOutputs(buildJob(), review), review);

    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent("Preparado");
    expect(checkpoint).toHaveTextContent("La salida segura está preparada para descargar");
    expect(checkpoint).not.toHaveTextContent("Necesita atención");
  });

  it("keeps factual attention facts visible in a labelled group", () => {
    let review = buildSession();
    review = applyDecision(review, review.detections[0].id, "restored");
    review = applyDecision(review, review.detections[1].id, "accepted");
    renderGate(withBridgeOutputs(buildJob(), review), review);

    const attention = screen.getByRole("region", { name: "Hechos que requieren atención" });
    expect(attention).toHaveTextContent(/avisos y errores/i);
    expect(
      within(attention).getByRole("list", { name: /avisos de originales conservados/i })
    ).toBeInTheDocument();
  });
});

/**
 * UX-PILOT-02 (#55) spec conformance: the checkpoint must never say
 * "Preparado" while the current authority blocks the applicable output.
 * A structured job with an unresolved quasi-identifier date column (no
 * explicit date role, no bounded explicit action) is blocked with that column
 * requiring review (REC-03 WU-B, D-021: no silent generalize).
 */
describe("PrivacyGate — structured checkpoint state (UX-PILOT-02 #55)", () => {
  const GRID: StructuredGrid = {
    headers: ["Paciente", "Fecha_Visita", "Diagnostico"],
    rows: [
      ["P-001", "2023-01-10", "Gripe A"],
      ["P-002", "2023-03-15", "Fractura"],
    ],
  };

  it("shows Action required when the structured output is blocked with a column requiring review", () => {
    const configuration = createStructuredConfiguration(GRID, {
      selectedPatientIdColumn: "Paciente",
    });
    // No date role and no explicit action: the quasi-identifier date column
    // is explicitly review-required, so the preparation blocks with an exact
    // reason instead of pointing at a generalize dead end.
    expect(configuration.columnsRequiringReview).toEqual([1]);
    const plan = buildStructuredTransformPlan(configuration, {
      policyId: "standard",
      jobSeed: "privacy-gate-structured-checkpoint",
    });
    const preparation = prepareStructuredOutput(configuration, plan);
    expect(preparation.status).toBe("blocked");

    const job = {
      kind: "structured",
      id: "structured-checkpoint-job",
      policyId: "standard",
      outputs: { safeOutputReady: false, confidentialAuditReady: false },
      errors: [],
    } as unknown as Job;

    render(
      <PrivacyGate job={job} review={null} structured={{ configuration, plan, preparation }} />
    );

    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent("Necesita atención");
    expect(checkpoint).not.toHaveTextContent("Preparado");
    // The unresolved quasi column is a pending review decision, so the body
    // names it factually (never a generic sentence, never an error).
    const body = checkpoint.querySelector("p");
    expect(body?.textContent ?? "").toMatch(/decisión de revisión obligatoria/i);
    expect(body?.textContent ?? "").not.toMatch(/error/i);
  });
});

/**
 * UX-CLOSEOUT-01 (#63) outcome C: when output readiness is blocked the
 * checkpoint body must name the operative factual cause instead of collapsing
 * every blocked output into one generic sentence. The presentation copy must
 * discriminate all four causes — pending mandatory review decisions, failed
 * batch items, job errors and applicable output readiness — and must never
 * assert a factual error item the job does not carry (the audit #62 F3 defect
 * must not regress). The checkpoint region keeps exactly one badge and exactly
 * one body paragraph (e2e/gate-export-ux.spec.ts locates `span`/`p` first and
 * measures contrast against them).
 */
describe("PrivacyGate — checkpoint cause discrimination (UX-CLOSEOUT-01 #63)", () => {
  it("names pending review decisions for a non-batch job whose output is blocked by pending decisions", () => {
    // buildJob() defaults to safeOutputReady false, so a non-batch output is
    // blocked; the only real cause is the two pending mandatory decisions.
    const { container } = renderGate(buildJob(), buildSession());

    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent("Necesita atención");
    // The real cause — pending review decisions — is what the body reports.
    expect(checkpoint).toHaveTextContent(/decisiones de revisión obligatorias/i);
    // No factual error is present, so none may be claimed.
    expect(checkpoint).not.toHaveTextContent(/error/i);
    expect(container.textContent ?? "").not.toMatch(FORBIDDEN_CLAIMS);

    // Exactly one badge + one body paragraph in the Decision checkpoint region.
    expect(checkpoint.querySelectorAll("span")).toHaveLength(1);
    expect(checkpoint.querySelectorAll("p")).toHaveLength(1);
  });

  it("distinguishes the failed-item cause for a document batch and never claims a job errors item", () => {
    // failedBatchJob: item 0 failed, item 1 completed, review complete, so the
    // only real cause is the failed batch item (view.errors is empty).
    renderGate(failedBatchJob(), null);

    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent("Necesita atención");
    // The body distinguishes the failed-item cause...
    expect(checkpoint).toHaveTextContent(/no se pudo procesar|no se pudieron procesar/i);
    // ...and never asserts a job `errors` item, since view.errors is empty.
    expect(checkpoint).not.toHaveTextContent(/factual error item/i);
    expect(checkpoint).not.toHaveTextContent(/error/i);

    expect(checkpoint.querySelectorAll("span")).toHaveLength(1);
    expect(checkpoint.querySelectorAll("p")).toHaveLength(1);
  });

  it("keeps the pending, failure-free batch body free of any error claim (single paragraph)", () => {
    // The original audit #62 F3 case, restated as a shape assertion.
    renderGate(pendingBatchJob(), null);

    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent(/decisiones de revisión obligatorias/i);
    expect(checkpoint).not.toHaveTextContent(/error/i);
    expect(checkpoint.querySelectorAll("span")).toHaveLength(1);
    expect(checkpoint.querySelectorAll("p")).toHaveLength(1);
  });
});

/**
 * REC-12 F7 — presentation-only contract, 2026-11-21.
 * Fail-closed facts come from REAL domain Job/ReviewSession; only visible
 * checkpoint copy is being revised (no new readiness authority).
 */
describe("REC-12 F7 professional Spanish checkpoint copy", () => {
  it("names two pending mandatory decisions factually without trust language", () => {
    renderGate(buildJob(), buildSession());
    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent("Necesita atención");
    expect(checkpoint).toHaveTextContent(
      "Quedan 2 decisiones de revisión obligatorias pendientes."
    );
    expect(checkpoint).not.toHaveTextContent(/confíe en esta revisión/i);
    expect(checkpoint).not.toHaveTextContent(/error de procesamiento/i);
    expect(screen.getByText("No preparada")).toBeInTheDocument();
  });

  it("preserves singular grammar for precisely one pending mandatory decision", () => {
    let review = buildSession();
    review = applyDecision(review, review.detections[0].id, "accepted");
    renderGate(buildJob(), review);
    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent("Queda 1 decisión de revisión obligatoria pendiente.");
    expect(checkpoint).not.toHaveTextContent(/confíe en esta revisión/i);
    expect(checkpoint).not.toHaveTextContent(/error de procesamiento/i);
    expect(screen.getByText("No preparada")).toBeInTheDocument();
  });

  it("distinguishes a genuine processing error from pending decisions", () => {
    const base = buildJob();
    const job = {
      ...base,
      errors: [{ code: "extraction-failed", message: "Fallo de prueba sintético." }],
    } as Job;
    renderGate(job, buildSession());
    const checkpoint = screen.getByRole("region", { name: "Punto de control de la decisión" });
    expect(checkpoint).toHaveTextContent(
      "Hay un error de procesamiento que requiere atención antes de preparar la salida."
    );
    expect(checkpoint).not.toHaveTextContent(/confíe en esta revisión/i);
    expect(checkpoint).not.toHaveTextContent(/Quedan 2 decisiones/i);
    expect(screen.getByRole("list", { name: /errores del trabajo/i })).toHaveTextContent(
      "Fallo de prueba sintético."
    );
    expect(screen.getByText("No preparada")).toBeInTheDocument();
  });
});

it("H2: keeps the policy remedy separate from unreadable files and excludes withdrawn ones", () => {
  const read = {
    index: 0,
    name: "ilegible.pdf",
    status: "error",
    errorCode: "pdf-no-text-layer",
    acknowledged: true,
  } as const;
  const policy = {
    index: 1,
    name: "valido.txt",
    status: "error",
    errorCode: "policy-unsupported",
  } as const;
  const mixed = batchFailedItemsMessage([read, policy]);
  expect(mixed).toContain("política de privacidad compatible");
  expect(mixed).toContain("«Retirar del lote»");
  expect(mixed).not.toMatch(/nuevo trabajo/i);
  const remaining = batchFailedItemsMessage([{ ...read, removed: true }, policy]);
  expect(remaining).not.toMatch(/Retirar del lote|ilegible.pdf/i);
  expect(remaining).toContain("política de privacidad compatible");
});
