import { batchClinicalOutputReady } from "../privacy-gate/batch-authorization.d026";
/**
 * Export step (Work Order T08 U4; SPEC_V4_APP_AND_REVIEW.md §7, D-005).
 *
 * REC-05 WU-B (D-024) — single-item Result. For a `text` (pasted) or single
 * `document` Job the ordinary human ending is a **Resultado**: readiness
 * (`ready` / `needs attention` / `blocked`) plus the prepared/shareable action,
 * all derived from the existing review/Job authorities. Copy, Safe TXT, Safe
 * DOCX and Safe PDF are four representations of ONE canonical Safe payload
 * (`getFinalText` via the reviewed output service); no representation re-runs a
 * privacy transformation or adds correspondence/reviewer notes/audit metadata.
 * The Confidential Audit stays a separate, deliberately sensitive zone. REC-05
 * WU-C adds the deliberate confirmation for the single-item slice: the first
 * action reveals a Spanish identifiable/reversible-data warning and downloads
 * nothing; explicit Confirm downloads exactly once; Cancel downloads nothing;
 * the pending confirmation cannot cross a Job, a review mutation or a newly
 * unavailable audit state, and Confirm revalidates the current Job + review
 * authority immediately before download (H-42 single text/document slice,
 * D-024).
 *
 * The structured branch is byte-unchanged in behavior:
 *   - Structured (REC-04 WU-C/D-022): Safe CSV/XLSX + Confidential TXT/XLSX.
 * The document-batch branch is the batch Result (REC-07 #87, `BatchResult`
 * below, extended by #88 with the per-document Safe deliverables and by #89
 * with the batch Confidential Audit): readiness plus the Safe summary CSV,
 * the primary ZIP of individual prepared Safe PDFs, the secondary
 * consolidated Safe PDF with an index and the separate deliberately
 * confirmed batch Confidential Audit TXT — all derived from the existing
 * batch authorities. Result visibility is decoupled from artifact
 * authorization.
 *
 * Both Safe and Confidential downloads are client-side only (Blob + object URL
 * + anchor click; the object URL is revoked afterwards): no network, no
 * persistence (D-013). Status is always conveyed as text, never by color alone;
 * every control is a keyboard-operable button with visible focus.
 *
 * Async/current-authority safety (D-024 §4.6): DOCX/PDF generation is
 * asynchronous. The requested Job id, ReviewSession identity and canonical
 * `safeText` are captured before the awaited step and revalidated after the
 * last await and immediately before bytes/download. Any stale mismatch produces
 * zero download and a visible non-PHI failure, never a false success.
 *
 * Single review authority (D-004): no pending/final-text logic is
 * re-implemented here; the Result state and payload come from the existing
 * authorities through `singleResultModel`. No anonymity, compliance or
 * certification wording anywhere (D-006).
 */
import type { ReactElement } from "react";
import { useEffect, useMemo, useRef, useState } from "react";

import { getProgress, type ReviewSession } from "../review/review-domain";
import type { Job } from "../domain/job";
import { batchConfidentialAuditReady, deriveBatchFacts } from "../privacy-gate/privacyGateModel";
import { CONFIDENTIAL_AUDIT_WARNING_LINE } from "../output/confidential-audit-serializer";
import { buildConfidentialAudit, ConfidentialAuditError } from "../output/confidential-audit";
import {
  serializeHumanConfidentialAudit,
  buildConfidentialDocxBytes,
  buildConfidentialPdfBytes,
} from "../output/confidential-report";
import { copyTextToClipboard, ClipboardError } from "../output/clipboard";
import { DocxBuildError, SAFE_DOCX_FILENAME, buildSafeDocxBytes } from "../output/docx-builder";
import {
  PdfRepresentationError,
  SAFE_PDF_FILENAME,
  buildSafePdfBytes,
  findPdfRepresentationError,
} from "../output/pdf-builder";
import { STUDY_ID_HEADER } from "../structured/study-id";
import { VISIT_NUMBER_HEADER } from "../structured/output-options";
import { serializeStructuredSafeCsv } from "../structured/csv-writer";
import { serializeStructuredConfidentialAudit } from "../structured/structured-confidential-audit";
import {
  buildConfidentialXlsxBytes,
  buildNarrativeCorrespondenceXlsxBytes,
  NARRATIVE_CORRESPONDENCE_XLSX_FILENAME,
  buildSafeXlsxBytes,
  CONFIDENTIAL_STRUCTURED_XLSX_FILE_NAME,
  SAFE_STRUCTURED_XLSX_FILE_NAME,
} from "../structured/xlsx-export";
import { loadXlsx } from "../structured/xlsx-loader";
import {
  deriveStructuredSummary,
  type StructuredOutputPreparation,
  type StructuredSafeDataset,
} from "../structured/transformed-dataset";
import { localizeStructuredBlockReason } from "../structured/reason-labels";
import { localizeDomainErrorMessage } from "../presentation/domain-message-labels";
import type { StructuredConfiguration } from "../structured/configuration";
import type { StructuredTransformPlan } from "../structured/transform-plan";
import { isFreeTextCellSetCurrent, type StructuredFreeTextState } from "../structured/free-text";
import {
  BATCH_CONFIDENTIAL_AUDIT_FILENAME,
  BatchConfidentialAuditError,
  buildBatchConfidentialAuditText,
} from "./batchConfidentialAudit";
import {
  BATCH_SUMMARY_CSV_FILENAME,
  BatchSummaryError,
  deriveBatchResultView,
  serializeBatchSummaryCsv,
} from "./batchResultModel";
import {
  BATCH_SAFE_CONSOLIDATED_PDF_FILENAME,
  BATCH_SAFE_PDF_MIME,
  BATCH_SAFE_ZIP_FILENAME,
  BATCH_SAFE_ZIP_MIME,
  BatchSafeDeliverablesError,
  buildBatchConsolidatedPdfBytes,
  buildBatchSafeZipBytes,
  deriveBatchSafeDocuments,
} from "./batchSafeDeliverables";
import { deriveSingleResultView, type SingleResultMaterial } from "./singleResultModel";
import {
  deriveOutputAuthorization,
  isOutputBindingCurrent,
  isConfidentialOutputAvailable,
} from "../privacy-gate/output-authorization.d026";

const focusRing =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

/** D-024 single-item Safe TXT filename. */
const SAFE_TXT_FILE_NAME = "texto-preparado.txt";
/** REC-05 WU-C D-024 single-item Confidential Audit TXT filename (Spanish). */
const CONFIDENTIAL_AUDIT_FILE_NAME = "auditoria-confidencial.txt";
const SAFE_STRUCTURED_FILE_NAME = "salida-estructurada-segura.csv";
const CONFIDENTIAL_STRUCTURED_FILE_NAME = "auditoria-confidencial-estructurada.txt";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_MIME = "application/pdf";

/** Shared presentation atoms for the two unmistakably separate artifact zones. */
const zoneCard = "mt-6 rounded-xl border border-primary/40 bg-white shadow-sm";
const zoneBadge =
  "rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-white";
const zoneHeading = "font-display text-lg font-bold text-neutral-800";
const zoneBody = "max-w-2xl text-sm leading-relaxed text-neutral-700";
const blockedNote =
  "mt-3 rounded border border-primary-dark bg-surface-light px-3 py-2 text-sm font-semibold text-neutral-800";
const primaryButton = `mt-3 rounded bg-primary-dark px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] disabled:cursor-not-allowed disabled:opacity-70 ${focusRing}`;
const secondaryButton = `mt-3 rounded border border-primary-dark px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-primary-dark hover:text-white disabled:cursor-not-allowed disabled:opacity-70 ${focusRing}`;

/** Presentation-only aggregation of canonical restored facts; never output authority. */
function KeptOriginalsWarning({
  sessions,
}: {
  sessions: readonly ReviewSession[];
}): ReactElement | null {
  const types = new Map<string, number>();
  let count = 0;
  for (const session of sessions) {
    for (const detection of getProgress(session).restoredDetections) {
      count += 1;
      types.set(detection.type, (types.get(detection.type) ?? 0) + 1);
    }
  }
  if (count === 0) return null;
  return (
    <section
      aria-labelledby="composed-kept-originals-heading"
      className="mt-3 rounded border border-amber-500 bg-amber-50 px-3 py-2"
    >
      <h4 id="composed-kept-originals-heading" className="text-sm font-bold text-neutral-800">
        Originales conservados deliberadamente
      </h4>
      <p className="mt-1 text-sm text-neutral-800">
        Originales conservados: {count}. El texto original permanece sin cambios por decisiones de
        revisión.
      </p>
      <ul className="mt-1 list-disc pl-6 text-sm text-neutral-800">
        {[...types].map(([type, total]) => (
          <li key={type}>
            {type}: {total}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Client-side, network-free download of a UTF-8 text artifact. Extracted
 * so tests can stub URL.createObjectURL / URL.revokeObjectURL and the
 * anchor click without any network involvement (D-013: memory-only).
 */
export function downloadTextFile(fileName: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * Client-side, network-free download of a binary artifact (REC-05 WU-B Safe
 * DOCX/PDF). Same seam as {@link downloadTextFile} (Blob + object URL + anchor
 * click, revoked afterwards): no network, no persistence (D-013: memory-only).
 * Deliberately a separate helper: the text helper's `text/plain;charset=utf-8`
 * contract is relied upon elsewhere and is never generalized.
 */
export function downloadBinaryFile(fileName: string, bytes: Uint8Array, mimeType: string): void {
  const copy = new Uint8Array(bytes);
  const blob = new Blob([copy.buffer as ArrayBuffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * Client-side, network-free download of a binary XLSX artifact. Same seam
 * as {@link downloadTextFile} (Blob + object URL + anchor click, revoked
 * afterwards): no network, no persistence (D-013: memory-only).
 */
export function downloadXlsxFile(fileName: string, bytes: Uint8Array): void {
  const copy = new Uint8Array(bytes);
  const blob = new Blob([copy.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export type ExportStepProps = {
  /** The frozen domain job (carries the derived output availability). */
  readonly job: Job;
  /**
   * The frozen ReviewSession; the single review authority (D-004). For a
   * document-batch job this is the active item's session or `null`; the batch
   * reason is derived from the Job (T17 #21 SD-7), never from bare presence.
   */
  readonly review: ReviewSession | null;
  /**
   * The reviewed structured configuration + exact preparation for a structured
   * job (HARDEN-01 WU-A). Required for `kind === "structured"`; ignored else.
   */
  readonly structured?: {
    readonly configuration: StructuredConfiguration;
    readonly plan: StructuredTransformPlan;
    readonly preparation: StructuredOutputPreparation;
    readonly visitNumberGenerated?: boolean;
  } | null;
  /**
   * REC-05 WU-B: the return/correction path from the single-item Result back to
   * the unresolved Review work, without rebuilding the Job. Optional so pure
   * render oracles can exercise the surface without the shell.
   */
  readonly onReturnToReview?: (() => void) | undefined;
  /**
   * REC-07 #88: the bridge-held per-item session set keyed by the original
   * batch index (the known App.tsx → ExportStep bridge seam). The batch Safe
   * deliverables (ZIP + consolidated PDF) derive each document's Safe content
   * from these sessions via canonical `getFinalText(...)`. `null`/absent
   * means the sessions are unavailable, so the per-document actions stay
   * disabled; the #87 CSV manifest is unaffected.
   */
  readonly batchSessions?: Readonly<Record<number, ReviewSession>> | null;
  /** Current structured cell authority, forwarded read-only; never download readiness. */
  readonly structuredFreeText?: StructuredFreeTextState | null;
};

/**
 * Structured export surface (HARDEN-01 WU-A3; REC-04 WU-C D-022): the Safe
 * Structured CSV + XLSX and the SEPARATE Confidential TXT + XLSX, produced
 * from the SAME reviewed preparation the bridge already computed. Never
 * combined. Fail-closed with the exact block reasons; every control is a
 * keyboard-operable button.
 *
 * REC-04 WU-C confirmation (H-42 structured slice): every structured
 * Confidential download format (TXT and XLSX) shares ONE reusable
 * deliberate confirmation inside the Confidential zone. The first click
 * only reveals the confirmation and downloads nothing; explicit Confirm
 * performs that one download, Cancel performs none. The confirmation is
 * transient interaction safety only — never output readiness authority —
 * so it resets after confirm/cancel and cannot survive another Job, a
 * newly blocked/stale preparation, or disabled Confidential readiness.
 * Safe downloads never require it and download directly when ready.
 */
type StructuredConfidentialFormat = "txt" | "xlsx";

/** Presentation only: render the same authorized Safe dataset as CSV/XLSX. */
function StructuredSafePreview({
  dataset,
  studyId,
  visitNumberGenerated,
  removed,
  reviewed,
}: {
  dataset: StructuredSafeDataset;
  studyId: number;
  visitNumberGenerated: boolean;
  removed: number;
  reviewed: number;
}): ReactElement {
  const [rowPage, setRowPage] = useState(0);
  const [columnPage, setColumnPage] = useState(0);
  const rowSize = 10,
    columnSize = 8;
  const rowPages = Math.max(1, Math.ceil(dataset.rows.length / rowSize));
  // Pin only generated Safe references. Source headers alone do not establish identity.
  const visit =
    studyId >= 0 && visitNumberGenerated && dataset.headers[studyId + 1] === VISIT_NUMBER_HEADER
      ? studyId + 1
      : -1;
  const columns = dataset.headers
    .map((_, index) => index)
    .filter((index) => index !== studyId && index !== visit);
  const columnPages = Math.max(1, Math.ceil(columns.length / columnSize));
  const row = Math.min(rowPage, rowPages - 1),
    column = Math.min(columnPage, columnPages - 1);
  const start = column * columnSize;
  const visible = columns.slice(start, start + columnSize);
  return (
    <section
      aria-label="Vista previa de la tabla preparada"
      className="sx-b2-table-preview rounded-xl border border-primary/40 bg-white p-4 min-w-0"
    >
      <h3 className={zoneHeading}>Vista previa de la tabla preparada</h3>
      <p className="mt-1 text-sm">
        {dataset.rows.length} filas · {dataset.headers.length} columnas · {removed} columnas
        eliminadas · {reviewed} columnas revisadas como texto
      </p>
      <p className="mt-1 text-sm">
        Estos son los valores preparados para CSV y Excel; no se muestran las correspondencias
        confidenciales.
      </p>
      <p className="mt-1 text-xs text-neutral-700">
        Desplaza la tabla horizontalmente para consultar todas las columnas de esta página.
      </p>
      <div
        className="sx-b2-table-scroll mt-3"
        role="region"
        aria-label="Tabla desplazable"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              {studyId >= 0 && (
                <th className="sx-b2-reference" scope="col">
                  {STUDY_ID_HEADER}
                  {visit >= 0 && <span className="block">{VISIT_NUMBER_HEADER}</span>}
                </th>
              )}
              {visible.map((index) => (
                <th scope="col" key={index}>
                  {dataset.headers[index]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {dataset.rows.slice(row * rowSize, (row + 1) * rowSize).map((r, i) => (
              <tr key={row * rowSize + i}>
                {studyId >= 0 && (
                  <th scope="row" className="sx-b2-reference">
                    {r[studyId]}
                    {visit >= 0 && <span className="block font-normal">Visita {r[visit]}</span>}
                  </th>
                )}
                {visible.map((index) => (
                  <td key={index}>{r[index] == null ? "" : String(r[index])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <button
          className={focusRing}
          type="button"
          disabled={row === 0}
          onClick={() => setRowPage(row - 1)}
        >
          Filas anteriores
        </button>
        <span aria-live="polite">
          Filas: página {row + 1} de {rowPages}
        </span>
        <button
          className={focusRing}
          type="button"
          disabled={row + 1 >= rowPages}
          onClick={() => setRowPage(row + 1)}
        >
          Filas siguientes
        </button>
        <button
          className={focusRing}
          type="button"
          disabled={column === 0}
          onClick={() => setColumnPage(column - 1)}
        >
          Columnas anteriores
        </button>
        <span aria-live="polite">
          Columnas: página {column + 1} de {columnPages}
        </span>
        <button
          className={focusRing}
          type="button"
          disabled={column + 1 >= columnPages}
          onClick={() => setColumnPage(column + 1)}
        >
          Columnas siguientes
        </button>
      </div>
    </section>
  );
}

function StructuredExport({
  job,
  structured,
  freeText,
}: {
  job: Job;
  structured: NonNullable<ExportStepProps["structured"]> | null;
  freeText: StructuredFreeTextState | null;
}): ReactElement {
  const preparation = structured === null ? null : structured.preparation;
  const authorization =
    structured === null
      ? null
      : deriveOutputAuthorization(job, { kind: "structured", ...structured });
  const blocked =
    preparation === null || preparation.status !== "ready" || authorization?.authorized !== true;
  const currentCellSessions =
    structured !== null &&
    preparation?.status === "ready" &&
    isOutputBindingCurrent(job, { kind: "structured", ...structured }) &&
    freeText !== null &&
    freeText.jobId === job.id &&
    freeText.policyId === job.policyId &&
    structured.plan.policyId === job.policyId &&
    structured.plan.jobSeed === job.id &&
    isFreeTextCellSetCurrent(structured.configuration, freeText, job.policyId)
      ? freeText.cells.flatMap((cell) => (cell.ok ? [cell.session] : []))
      : [];
  const reasons =
    preparation === null
      ? []
      : preparation.reasons.length
        ? preparation.reasons
        : blocked
          ? [
              "La comprobación de privacidad del resultado actual requiere resolver hallazgos. Vuelve a la configuración.",
            ]
          : [];
  // Fail-closed, per artifact: the Confidential Audit additionally honors its
  // OWN readiness flag (same authority as the document path below).
  const confidentialBlocked =
    structured === null ||
    !isConfidentialOutputAvailable(job, { kind: "structured", ...structured });
  const sharedReasonVisible = blocked && reasons.length > 0;
  const confidentialReasonVisible = confidentialBlocked && !sharedReasonVisible;
  const confidentialDescribedBy = !confidentialBlocked
    ? undefined
    : sharedReasonVisible
      ? "safe-structured-blocked-reason"
      : confidentialReasonVisible
        ? "structured-confidential-blocked-reason"
        : undefined;

  const [pendingConfirmation, setPendingConfirmation] =
    useState<StructuredConfidentialFormat | null>(null);
  const [xlsxError, setXlsxError] = useState<{
    readonly zone: "safe" | "confidential";
    readonly message: string;
  } | null>(null);

  // Unmount disposal (REC-07 prefactor #79; same accepted pattern as the
  // single-result Result's `disposedRef`, handoff §4.6 / D-024): the
  // snapshot below stays SELF-CONSISTENT after this Structured surface is
  // removed, so the current-authority guards alone would still pass for an
  // awaited operation that completes after unmount. This ONE shared flag is
  // the disposal authority for the whole surface (both XLSX paths and the
  // Confidential TXT check reuse the same guards). Reusable pattern for
  // later REC-07 async outputs: capture the current-authority snapshot
  // before the await, then revalidate BOTH this flag and the snapshot
  // immediately before any bytes are produced or any download begins —
  // completion after disposal produces ZERO download and zero false
  // success.
  const disposedRef = useRef(false);
  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
    };
  }, []);

  // The CURRENT authorization snapshot (REC-04 SPEC-1; extended by
  // CORA-AUDIT-REC04-01 to the Safe XLSX async path). A download is only
  // ever requested against one frozen Job + preparation; the actual download
  // must re-check that the SAME Job is still current and that its
  // preparation is still ready — even after an `await` (XLSX generation).
  // This ref always carries the latest render's values, so a state change
  // during an async generation window is observable at the moment of
  // download.
  const confirmationAuthorityRef = useRef<{
    readonly jobId: string;
    readonly outputs: Job["outputs"];
    readonly policyId: Job["policyId"];
    readonly preparation: StructuredOutputPreparation | null;
    readonly safeBlocked: boolean;
    readonly confidentialBlocked: boolean;
  }>({
    jobId: job.id,
    outputs: job.outputs,
    policyId: job.policyId,
    preparation,
    safeBlocked: blocked,
    confidentialBlocked,
  });
  confirmationAuthorityRef.current = {
    jobId: job.id,
    outputs: job.outputs,
    policyId: job.policyId,
    preparation,
    safeBlocked: blocked,
    confidentialBlocked,
  };

  // Just-in-time guard: true only while the download requested against
  // `requestedJobId` + `requestedPreparation` is still authorized. Used at
  // the exact moment bytes would be produced, after any await.
  const isConfirmationCurrent = (
    requestedJobId: string,
    requestedPreparation: StructuredOutputPreparation
  ): boolean => {
    if (disposedRef.current) {
      return false; // disposed: completion after unmount downloads nothing
    }
    const current = confirmationAuthorityRef.current;
    return (
      !current.confidentialBlocked &&
      current.jobId === requestedJobId &&
      current.outputs === job.outputs &&
      current.policyId === job.policyId &&
      current.preparation !== null &&
      current.preparation === requestedPreparation &&
      current.preparation.status === "ready" &&
      structured !== null &&
      isConfidentialOutputAvailable(job, { kind: "structured", ...structured })
    );
  };

  // The Safe counterpart of the guard above (CORA-AUDIT-REC04-01): true only
  // while the same Job + preparation are still current, that preparation is
  // still ready, and Safe output is still not blocked. Safe is a direct
  // download (no confirmation), so this is the only post-await authority
  // check on its XLSX path.
  const isSafeCurrent = (
    requestedJobId: string,
    requestedPreparation: StructuredOutputPreparation
  ): boolean => {
    if (disposedRef.current) {
      return false; // disposed: completion after unmount downloads nothing
    }
    const current = confirmationAuthorityRef.current;
    return (
      !current.safeBlocked &&
      current.jobId === requestedJobId &&
      current.outputs === job.outputs &&
      current.policyId === job.policyId &&
      current.preparation !== null &&
      current.preparation === requestedPreparation &&
      current.preparation.status === "ready" &&
      structured !== null &&
      deriveOutputAuthorization(job, { kind: "structured", ...structured }).authorized
    );
  };

  // The confirmation grants no readiness and never outlives the Job or the
  // preparation it was requested against: any new Job or preparation (in
  // particular a newly blocked/stale one) clears it. The domain inputs are
  // frozen, so a changed status/readiness always arrives as a new reference.
  useEffect(() => {
    setPendingConfirmation(null);
    setXlsxError(null);
  }, [job, preparation]);
  // Defense in depth: a disabled Confidential readiness clears a pending
  // confirmation even if the references above were somehow reused.
  useEffect(() => {
    if (confidentialBlocked) {
      setPendingConfirmation(null);
    }
  }, [confidentialBlocked]);

  const handleDownloadSafe = () => {
    if (
      blocked ||
      preparation === null ||
      preparation.status !== "ready" ||
      !isSafeCurrent(job.id, preparation)
    )
      return;
    downloadTextFile(
      SAFE_STRUCTURED_FILE_NAME,
      serializeStructuredSafeCsv(preparation.output.safe)
    );
  };
  const handleDownloadSafeXlsx = async () => {
    if (blocked || preparation === null || preparation.status !== "ready") return;
    const requestedJobId = job.id;
    const requestedPreparation = preparation;
    if (!isSafeCurrent(requestedJobId, requestedPreparation)) return;
    setXlsxError(null);
    try {
      const lib = await loadXlsx();
      // Re-check AFTER the async generation window (CORA-AUDIT-REC04-01): a
      // Job change or a no-longer-ready/blocked preparation that arrived
      // while awaiting must produce NO download, no stale bytes and no
      // success. The current render governs the UI from here on.
      if (!isSafeCurrent(requestedJobId, requestedPreparation)) return;
      downloadXlsxFile(
        SAFE_STRUCTURED_XLSX_FILE_NAME,
        buildSafeXlsxBytes(
          lib,
          requestedPreparation.output.safe,
          structured === null ? null : deriveStructuredSummary(structured.configuration)
        )
      );
    } catch {
      // REC-12 R2-01: an arbitrary exception is not a display authority.
      // `Error.message`/`Error.name` are writable and unconstrained (a message
      // can name a source file, a name can carry any text at all), so neither
      // is ever captured into state or rendered: the visible alert is the
      // fixed public copy already used by this branch (CODING_STANDARDS §4;
      // same policy as `batchSafeDiagnostic`). A failure that arrives once the
      // requested Job/preparation is no longer current — or after the surface
      // was unmounted — paints nothing, so no stale warning survives onto
      // another Job. Zero bytes are downloaded either way.
      if (!isSafeCurrent(requestedJobId, requestedPreparation)) return;
      setXlsxError({
        zone: "safe",
        message: "No se pudo generar la salida segura en XLSX a partir del resultado preparado.",
      });
    }
  };
  const handleRequestConfidential = (format: StructuredConfidentialFormat) => {
    if (confidentialBlocked || preparation === null || preparation.status !== "ready") return;
    setXlsxError(null);
    setPendingConfirmation(format);
  };
  const handleConfirmConfidential = async () => {
    if (
      pendingConfirmation === null ||
      confidentialBlocked ||
      preparation === null ||
      preparation.status !== "ready"
    ) {
      return;
    }
    const format = pendingConfirmation;
    const requestedJobId = job.id;
    const requestedPreparation = preparation;
    // Reset first: one explicit Confirm performs exactly one download, and
    // the confirmation never survives the download either way.
    setPendingConfirmation(null);
    try {
      if (format === "txt") {
        // Synchronous, so this guard holds at the moment of execution too.
        if (!isConfirmationCurrent(requestedJobId, requestedPreparation)) return;
        downloadTextFile(
          CONFIDENTIAL_STRUCTURED_FILE_NAME,
          serializeStructuredConfidentialAudit(preparation.output.confidential)
        );
      } else {
        const lib = await loadXlsx();
        // Re-check AFTER the async generation window: a Job change, a
        // no-longer-ready/stale preparation or disabled Confidential
        // readiness that arrived while awaiting must produce NO download
        // (D-022 / §4.5.4: the confirmation cannot survive them).
        if (!isConfirmationCurrent(requestedJobId, requestedPreparation)) return;
        downloadXlsxFile(
          CONFIDENTIAL_STRUCTURED_XLSX_FILE_NAME,
          buildConfidentialXlsxBytes(lib, preparation.output.confidential)
        );
      }
    } catch {
      // REC-12 R2-01: this branch receives BOTH formats, and neither may echo
      // an arbitrary exception: `Error.message`/`Error.name` are writable and
      // unconstrained, so an unexpected failure collapses to fixed public copy
      // per format (CODING_STANDARDS §4; same policy as
      // `batchConfidentialDiagnostic`). A TXT failure is never reported with
      // XLSX wording, and vice versa.
      if (format === "txt") {
        // Synchronous path: only disposal can make this warning moot.
        if (disposedRef.current) return;
        setXlsxError({
          zone: "confidential",
          message:
            "No se pudo generar la auditoría confidencial (.txt) a partir del resultado preparado.",
        });
        return;
      }
      // XLSX path is awaited: a late failure only reports while the exact
      // confirmed Job + preparation are still current (never after disposal,
      // a Job change or a newly blocked/stale preparation).
      if (!isConfirmationCurrent(requestedJobId, requestedPreparation)) return;
      setXlsxError({
        zone: "confidential",
        message:
          "No se pudo generar la auditoría confidencial en XLSX a partir del resultado preparado.",
      });
    }
  };
  const handleCancelConfidential = () => {
    setPendingConfirmation(null);
  };

  return (
    <section className="sx-result-workspace" aria-labelledby="export-step-heading">
      <header className="sx-r3-result-hero max-w-3xl">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-neutral-600">
          Resultado
        </p>
        <h2
          id="export-step-heading"
          className="mt-1 font-display text-3xl font-bold tracking-tight text-primary-dark"
        >
          Resultado
        </h2>
        <p className="mt-2 text-base leading-relaxed text-neutral-700">
          A partir de esta configuración estructurada se producen dos entregables independientes,
          que se descargan por separado. Descarga solo el que su destino esté autorizado a recibir.
        </p>
      </header>

      <section aria-labelledby="safe-structured-heading" className={zoneCard}>
        <div className="border-b border-primary/30 px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className={`${zoneBadge} bg-primary-dark`}>Entregable</span>
            <h3 id="safe-structured-heading" className={zoneHeading}>
              Salida estructurada segura
            </h3>
          </div>
        </div>
        <div className="p-4">
          <p className={zoneBody}>
            La tabla preparada según la configuración y las decisiones de revisión. No incluye
            correspondencia original↔transformado. Los textos conservados deliberadamente permanecen
            sin cambios.
          </p>
          {blocked && reasons.length > 0 && (
            <ul
              role="alert"
              id="safe-structured-blocked-reason"
              className={`${blockedNote} list-disc space-y-0.5 pl-6`}
            >
              {reasons.map((reason, index) => (
                <li key={index}>{localizeStructuredBlockReason(reason)}</li>
              ))}
            </ul>
          )}
          <KeptOriginalsWarning sessions={currentCellSessions} />
          <button
            type="button"
            onClick={handleDownloadSafe}
            disabled={blocked}
            aria-describedby={blocked ? "safe-structured-blocked-reason" : undefined}
            className={`mt-3 rounded bg-primary-dark px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] disabled:cursor-not-allowed disabled:opacity-70 ${focusRing}`}
          >
            Descargar salida estructurada segura (.csv)
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadSafeXlsx()}
            disabled={blocked}
            aria-describedby={blocked ? "safe-structured-blocked-reason" : undefined}
            className={`mt-3 rounded bg-primary-dark px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] disabled:cursor-not-allowed disabled:opacity-70 ${focusRing}`}
          >
            Descargar salida estructurada segura (.xlsx)
          </button>
          {xlsxError !== null && xlsxError.zone === "safe" && (
            <p role="alert" className={blockedNote}>
              {localizeDomainErrorMessage(xlsxError.message)}
            </p>
          )}
        </div>
      </section>

      {!blocked && structured !== null && preparation?.status === "ready" && (
        <StructuredSafePreview
          key={job.id}
          dataset={preparation.output.safe}
          studyId={
            structured.plan.columns.some((c) => c.disposition.kind === "study-id")
              ? preparation.output.safe.headers.indexOf(STUDY_ID_HEADER)
              : -1
          }
          visitNumberGenerated={structured.visitNumberGenerated === true}
          removed={structured.plan.columns.filter((c) => c.disposition.kind === "remove").length}
          reviewed={
            structured.plan.columns.filter((c) => c.disposition.kind === "free-text").length
          }
        />
      )}

      <section
        aria-labelledby="structured-confidential-heading"
        className="mt-6 overflow-hidden rounded-xl border-2 border-surface-dark bg-white shadow-sm"
      >
        <div className="bg-surface-dark px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className={`${zoneBadge} border border-white/70`}>Interno</span>
            <h3
              id="structured-confidential-heading"
              className="font-display text-lg font-bold text-white"
            >
              Auditoría confidencial estructurada
            </h3>
          </div>
        </div>
        <div className="p-4">
          <p className="text-sm font-semibold text-neutral-800">
            {CONFIDENTIAL_AUDIT_WARNING_LINE}
          </p>
          <p className={`mt-2 ${zoneBody}`}>
            La correspondencia original↔transformado detrás de la tabla segura (columnas de
            fecha/edad, seudonimizadas e ID de estudio, además de las columnas eliminadas). Es un
            registro de trazabilidad interno y nunca debe compartirse ni entregarse fuera de la
            pista de auditoría autorizada.
          </p>
          {confidentialReasonVisible && (
            <p role="status" id="structured-confidential-blocked-reason" className={blockedNote}>
              La auditoría confidencial todavía no está disponible para este trabajo.
            </p>
          )}
          <button
            type="button"
            onClick={() => handleRequestConfidential("txt")}
            disabled={confidentialBlocked}
            aria-describedby={confidentialDescribedBy}
            className={`mt-3 rounded border border-surface-dark px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-surface-dark hover:text-white disabled:cursor-not-allowed disabled:opacity-70 ${focusRing}`}
          >
            Descargar auditoría confidencial estructurada (.txt)
          </button>
          <button
            type="button"
            onClick={() => handleRequestConfidential("xlsx")}
            disabled={confidentialBlocked}
            aria-describedby={confidentialDescribedBy}
            className={`mt-3 rounded border border-surface-dark px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-surface-dark hover:text-white disabled:cursor-not-allowed disabled:opacity-70 ${focusRing}`}
          >
            Descargar auditoría confidencial estructurada (.xlsx)
          </button>
          {pendingConfirmation !== null && !confidentialBlocked && (
            <div
              role="group"
              aria-labelledby="structured-confidential-confirm-heading"
              className="mt-3 rounded border-2 border-surface-dark bg-surface-light px-3 py-2"
            >
              <h4
                id="structured-confidential-confirm-heading"
                className="text-sm font-bold text-neutral-800"
              >
                Confirmar descarga confidencial ({pendingConfirmation === "txt" ? ".txt" : ".xlsx"})
              </h4>
              <p className="mt-1 text-sm leading-relaxed text-neutral-800">
                Este entregable contiene una correspondencia identificable entre valores originales
                y sus transformaciones. Algunas correspondencias no permiten una reversión
                automática inequívoca. Solo para manejo interno autorizado. Confirma para
                descargarlo una vez ahora, o cancela para no descargar nada.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmConfidential()}
                  className={`rounded bg-primary-dark px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] ${focusRing}`}
                >
                  Confirmar descarga confidencial (
                  {pendingConfirmation === "txt" ? ".txt" : ".xlsx"})
                </button>
                <button
                  type="button"
                  onClick={handleCancelConfidential}
                  className={`rounded border border-surface-dark px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-surface-dark hover:text-white ${focusRing}`}
                >
                  Cancelar descarga confidencial
                </button>
              </div>
            </div>
          )}
          {xlsxError !== null && xlsxError.zone === "confidential" && (
            <p role="alert" className={blockedNote}>
              {localizeDomainErrorMessage(xlsxError.message)}
            </p>
          )}
        </div>
      </section>
    </section>
  );
}

/**
 * Content-free diagnostic for a refused Safe-summary download. Only the
 * closed set of typed error CODES is retained: `Error.name` is writable and
 * unconstrained, so it can itself carry Confidential content, just like the
 * raw message (which can name a source file) — neither is ever captured
 * into state, logged or rendered (CODING_STANDARDS §4; DISC-02). Runtime
 * sources carry no `console.*` call at all (check:external no-PHI-console
 * rule), so the diagnostic is exposed as a stable DOM attribute instead.
 * Unexpected failures collapse to the fixed code `unexpected-error` (same
 * policy as the batch Confidential route).
 */
function batchSummaryDiagnostic(error: unknown): string {
  if (error instanceof BatchSummaryError) return error.code;
  return "unexpected-error";
}

/**
 * Which batch action produced the current Result feedback (REC-07 #88;
 * #89 extends the same channel to the batch Confidential Audit; same shape
 * as the single-item `SingleResultFeedback`).
 */
type BatchSafeAction = "zip" | "consolidated" | "csv" | "confidential";

type BatchSafeFeedback =
  | { readonly action: BatchSafeAction; readonly status: "pending"; readonly message: string }
  | { readonly action: BatchSafeAction; readonly status: "success"; readonly message: string }
  | { readonly action: BatchSafeAction; readonly status: "error"; readonly message: string };

/**
 * Content-free diagnostic for a refused batch Safe download. Only the closed
 * set of typed error CODES is retained: `Error.name` is writable and
 * unconstrained, so it can itself carry Confidential content, just like the
 * raw messages (which can name a source file) — neither is ever captured
 * into state, logged or rendered (CODING_STANDARDS §4; DISC-02). Unexpected
 * failures collapse to the fixed code `unexpected-error`.
 */
function batchSafeDiagnostic(error: unknown): string {
  if (error instanceof BatchSafeDeliverablesError) return error.code;
  if (error instanceof BatchSummaryError) return error.code;
  return "unexpected-error";
}

/**
 * Content-free diagnostic for a refused batch Confidential Audit generation
 * (#89). Raw generation/serialization exceptions can carry Confidential
 * original values, so ONLY the closed set of typed error CODES is retained —
 * never the message and never an exception-derived string: `Error.name` is
 * writable and unconstrained, so it can itself carry Confidential content
 * (CORR #89 Sp2; CODING_STANDARDS §4). Unexpected failures collapse to the
 * fixed code `unexpected-error`.
 */
function batchConfidentialDiagnostic(error: unknown): string {
  if (error instanceof BatchConfidentialAuditError) return error.code;
  if (error instanceof ConfidentialAuditError) return error.code;
  return "unexpected-error";
}

/**
 * Document-batch Result (REC-07 #87, extended by #88): the human batch ending
 * — readiness (`Listo para usar` / `Requiere tu atención` / `Bloqueado`)
 * plus the accepted batch Safe deliverables, all derived from the existing
 * batch authorities through `batchResultModel` (never a second state machine).
 * The primary Safe action is the ZIP of individual prepared Safe PDFs (one
 * accepted Safe PDF per completed document, composed through REC-05
 * `buildSafePdfBytes`, with deterministic ordinal entry names); the
 * consolidated Safe PDF with an index and the Safe summary CSV are secondary
 * representations. Result visibility is decoupled from artifact
 * authorization: the surface renders in every batch state, but every Safe
 * artifact downloads exactly once and only when the batch is ready, and each
 * async generation revalidates the current Job/session/readiness authority
 * after every await and immediately before download (same `authorityRef` +
 * `disposedRef` + just-in-time guard pattern as the single-item Result).
 * All-or-nothing per artifact: a representation refusal downloads zero bytes
 * with a truthful non-PHI message and never mutates Job/review readiness.
 *
 * The batch Confidential Audit (REC-07 #89) stays a clearly separate,
 * deliberately sensitive internal zone — never presented as an equivalent
 * output format. It reuses the accepted one-time deliberate-confirmation
 * lifecycle (first action → zero download; Confirm → exactly one download;
 * Cancel → zero) and the #88 batch Job/session/current-authority + unmount
 * disposal pattern on its real awaited generation path. The ACTIVE
 * document's ReviewSession is never presented as a batch-wide audit.
 * A batch gains NO single-item Result surface (D-024 protected sibling).
 */
function BatchResult({
  job,
  batchSessions,
  onReturnToReview,
}: {
  job: Job;
  batchSessions: Readonly<Record<number, ReviewSession>> | null;
  onReturnToReview: (() => void) | undefined;
}): ReactElement {
  const view = deriveBatchResultView(job, batchSessions);
  const includedSessions = deriveBatchFacts(job).items.flatMap((item, index) => {
    const session = batchSessions?.[index];
    return item.removed !== true && session !== undefined ? [session] : [];
  });
  const [feedback, setFeedback] = useState<BatchSafeFeedback | null>(null);
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  // REC-07 #89: the one-time deliberate batch Confidential confirmation.
  // The first action only reveals the Spanish identifiable/reversible-data
  // warning and downloads nothing; one explicit Confirm authorizes exactly
  // one download attempt; Cancel authorizes zero. The confirmation grants
  // no readiness and never survives another Job, a batch-session identity
  // change, readiness loss, either terminal action, or Result disposal.
  const [confidentialPending, setConfidentialPending] = useState(false);

  // Transient action feedback never survives another Job: the domain inputs
  // are frozen, so a replaced Job always arrives as a new reference. The
  // same mutation invalidates a pending Confidential confirmation (#89).
  useEffect(() => {
    setFeedback(null);
    setDiagnostic(null);
    setConfidentialPending(false);
  }, [job, batchSessions]);

  // CURRENT authorization snapshot for the async batch Safe actions (REC-07
  // #88; same accepted pattern as the single-result Result's `authorityRef`):
  // the latest render's Job id + reference, the per-item session set
  // identity, and the ready fact. A download is only requested against one
  // frozen snapshot; because the ref carries the latest render it observes a
  // Job/session/readiness change that arrives during an async generation
  // window.
  const authorityRef = useRef<{
    readonly jobId: string;
    readonly job: Job;
    readonly sessions: Readonly<Record<number, ReviewSession>> | null;
    readonly ready: boolean;
  }>({ jobId: job.id, job, sessions: batchSessions, ready: view.state === "ready" });
  authorityRef.current = {
    jobId: job.id,
    job,
    sessions: batchSessions,
    ready: view.state === "ready",
  };

  // Unmount disposal (same accepted pattern as the single-result Result's
  // `disposedRef`): the snapshot above stays SELF-CONSISTENT after the Result
  // is removed, so the just-in-time guard alone would still pass and a
  // completed generation would download a stale artifact. Completion after
  // unmount produces ZERO download and zero false success.
  const disposedRef = useRef(false);
  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
    };
  }, []);

  // Just-in-time guard: true only while the requested Job + session set are
  // still current and still ready, and the Result has not been disposed by
  // unmount. Evaluated after every awaited generation window and immediately
  // before any download begins.
  const isBatchAuthorityCurrent = (
    requested: {
      readonly jobId: string;
      readonly job: Job;
      readonly sessions: Readonly<Record<number, ReviewSession>> | null;
    },
    confidential = false
  ): boolean => {
    if (disposedRef.current) {
      return false;
    }
    const current = authorityRef.current;
    return (
      (confidential
        ? batchConfidentialAuditReady(current.job, current.sessions)
        : current.ready && batchClinicalOutputReady(current.job, current.sessions)) &&
      current.jobId === requested.jobId &&
      current.job === requested.job &&
      current.sessions === requested.sessions
    );
  };

  const stateLabel =
    view.state === "ready"
      ? "Listo para usar"
      : view.state === "needs-attention"
        ? "Requiere tu atención"
        : "Bloqueado";

  const handleDownloadSummary = () => {
    if (
      view.state !== "ready" ||
      !isBatchAuthorityCurrent({ jobId: job.id, job, sessions: batchSessions })
    )
      return;
    try {
      downloadTextFile(BATCH_SUMMARY_CSV_FILENAME, serializeBatchSummaryCsv(job, batchSessions));
      setDiagnostic(null);
      setFeedback({
        action: "csv",
        status: "success",
        message: "Descarga del inventario del lote (.csv) iniciada.",
      });
    } catch (error) {
      // Fail-closed serialization: zero bytes downloaded, truthful message.
      // The refusal is not swallowed: a content-free diagnostic (typed code,
      // never the raw message) stays observable without leaking a filename
      // or source metadata into the DOM, a log or the Spanish UI copy.
      setDiagnostic(batchSummaryDiagnostic(error));
      setFeedback({
        action: "csv",
        status: "error",
        message: "El inventario CSV todavía no está disponible para este lote.",
      });
    }
  };

  // Per-document Safe actions need the bridge-held session set; without it
  // they stay disabled (the #87 CSV manifest is unaffected).
  const batchPdfRefusal = useMemo(() => {
    if (view.state !== "ready" || batchSessions === null) return null;
    try {
      for (const document of deriveBatchSafeDocuments(job, batchSessions)) {
        const error = findPdfRepresentationError(document.safeText);
        if (error)
          return `Documento ${document.batchIndex}: ${error.message} El ZIP de PDF y el PDF consolidado no están disponibles. Puedes descargar el inventario CSV del lote. No contiene texto clínico.`;
      }
      return null;
    } catch {
      return "No se ha podido verificar el contenido de los documentos del lote para generar el PDF.";
    }
  }, [job, batchSessions, view.state]);
  const safeDocumentsBlocked =
    view.state !== "ready" || batchSessions === null || batchPdfRefusal !== null;
  const safeDocumentsDescribedBy =
    view.state === "needs-attention"
      ? "batch-result-attention-reason"
      : view.state === "blocked"
        ? "batch-result-blocked-reason"
        : batchSessions === null
          ? "batch-safe-documents-unavailable-reason"
          : batchPdfRefusal
            ? "batch-pdf-representation-reason"
            : undefined;

  const handleDownloadZip = async () => {
    if (safeDocumentsBlocked) return;
    const requested = { jobId: job.id, job, sessions: batchSessions };
    setFeedback({
      action: "zip",
      status: "pending",
      message: "Preparando el archivo ZIP con los documentos seguros…",
    });
    try {
      const documents = deriveBatchSafeDocuments(requested.job, requested.sessions);
      const bytes = await buildBatchSafeZipBytes(documents);
      // Re-check AFTER the awaited generation and immediately before download.
      // The guard also fails after unmount (disposal), so completion of a
      // removed Result downloads nothing.
      if (!isBatchAuthorityCurrent(requested)) {
        if (disposedRef.current) return; // unmounted: no visible surface to report to
        setDiagnostic("BATCH_SAFE_NOT_CURRENT");
        setFeedback({
          action: "zip",
          status: "error",
          message: "La revisión cambió; no se descargó ningún archivo.",
        });
        return;
      }
      downloadBinaryFile(BATCH_SAFE_ZIP_FILENAME, bytes, BATCH_SAFE_ZIP_MIME);
      setDiagnostic(null);
      setFeedback({
        action: "zip",
        status: "success",
        message: "Descarga del ZIP con los documentos seguros iniciada.",
      });
    } catch (error) {
      // All-or-nothing refusal or unauthorized derivation: zero bytes
      // downloaded, truthful non-PHI message. The raw message can name a
      // source file, so only the content-free diagnostic is retained.
      if (disposedRef.current) return;
      setDiagnostic(batchSafeDiagnostic(error));
      setFeedback({
        action: "zip",
        status: "error",
        message: "No se pudieron generar los documentos seguros del lote.",
      });
    }
  };

  const handleDownloadConsolidated = async () => {
    if (safeDocumentsBlocked) return;
    const requested = { jobId: job.id, job, sessions: batchSessions };
    setFeedback({
      action: "consolidated",
      status: "pending",
      message: "Preparando el PDF consolidado del lote…",
    });
    try {
      const documents = deriveBatchSafeDocuments(requested.job, requested.sessions);
      const bytes = await buildBatchConsolidatedPdfBytes(documents);
      // Re-check AFTER the awaited generation and immediately before download.
      if (!isBatchAuthorityCurrent(requested)) {
        if (disposedRef.current) return; // unmounted: no visible surface to report to
        setDiagnostic("BATCH_SAFE_NOT_CURRENT");
        setFeedback({
          action: "consolidated",
          status: "error",
          message: "La revisión cambió; no se descargó ningún archivo.",
        });
        return;
      }
      downloadBinaryFile(BATCH_SAFE_CONSOLIDATED_PDF_FILENAME, bytes, BATCH_SAFE_PDF_MIME);
      setDiagnostic(null);
      setFeedback({
        action: "consolidated",
        status: "success",
        message: "Descarga del PDF consolidado del lote iniciada.",
      });
    } catch (error) {
      // All-or-nothing refusal or unauthorized derivation: zero bytes
      // downloaded, truthful non-PHI message.
      if (disposedRef.current) return;
      setDiagnostic(batchSafeDiagnostic(error));
      setFeedback({
        action: "consolidated",
        status: "error",
        message: "No se pudo generar el PDF consolidado del lote.",
      });
    }
  };

  // ---------------------------------------------------------------------------
  // Batch Confidential Audit (REC-07 #89). A separate internal zone behind
  // the same deliberate one-time confirmation contract as the single-item
  // and Structured Results, guarded by the #88 current-authority + disposal
  // pattern on the real awaited generation path.
  // ---------------------------------------------------------------------------

  /**
   * Confidential availability in the UI (CORR #89 Sp1, PROOF 4; corrected by
   * CORA-89-01): the ONE shared pure batch-Confidential availability
   * authority ({@link batchConfidentialAuditReady}) — the exact derivation
   * the Privacy Gate and the batch Confidential bytes authority consume, so
   * Gate, Result and builder can never disagree about the same artifact. No
   * duplicated predicate, no second state machine, no weakened batch-ready
   * prerequisite, and no `job.outputs` mirror alone. A ready Job with a
   * missing (`null`/incomplete) or non-finalizable per-item session
   * therefore renders the factual unavailable state here, while the builder
   * still refuses bytes with zero download.
   */
  const confidentialAvailable = batchConfidentialAuditReady(job, batchSessions);

  // Defense in depth: a newly unavailable Confidential authority (readiness
  // loss, a missing session set, or a session that stopped being finalizable)
  // clears a pending confirmation even if the reference identity above was
  // somehow reused.
  useEffect(() => {
    if (!confidentialAvailable) {
      setConfidentialPending(false);
    }
  }, [confidentialAvailable]);

  // First action: reveal the warning only, download ZERO bytes.
  const handleRequestBatchConfidential = () => {
    if (!confidentialAvailable) return;
    setDiagnostic(null);
    setConfidentialPending(true);
  };

  // Cancel: reset, download ZERO bytes.
  const handleCancelBatchConfidential = () => {
    setConfidentialPending(false);
  };

  // Explicit Confirm: reset first (one Confirm = exactly one download
  // attempt; the confirmation never survives either way), then generate on
  // the real awaited path and revalidate the CURRENT batch authority after
  // the awaited window and immediately before download — same Job, same
  // exact session set, still ready, Result still mounted. Any stale
  // mismatch produces ZERO download, no false success, and a visible
  // content-free failure (raw Confidential values never reach the DOM).
  const handleConfirmBatchConfidential = async () => {
    if (!confidentialPending || !confidentialAvailable || batchSessions === null) return;
    const requested = { jobId: job.id, job, sessions: batchSessions };
    setConfidentialPending(false);
    setFeedback({
      action: "confidential",
      status: "pending",
      message: "Preparando la auditoría confidencial del lote…",
    });
    try {
      const text = await buildBatchConfidentialAuditText(requested.job, requested.sessions);
      if (!isBatchAuthorityCurrent(requested, true)) {
        if (disposedRef.current) return; // unmounted: no visible surface to report to
        setDiagnostic("BATCH_CONFIDENTIAL_NOT_CURRENT");
        setFeedback({
          action: "confidential",
          status: "error",
          message: "La revisión cambió; no se descargó ninguna auditoría.",
        });
        return;
      }
      downloadTextFile(BATCH_CONFIDENTIAL_AUDIT_FILENAME, text);
      setDiagnostic(null);
      setFeedback({
        action: "confidential",
        status: "success",
        message: "Descarga de la auditoría confidencial del lote iniciada.",
      });
    } catch (error) {
      // All-or-nothing refusal or generation failure: ZERO bytes downloaded,
      // truthful non-PHI message; only the content-free diagnostic is kept.
      if (disposedRef.current) return;
      setDiagnostic(batchConfidentialDiagnostic(error));
      setFeedback({
        action: "confidential",
        status: "error",
        message: "No se pudo generar la auditoría confidencial del lote.",
      });
    }
  };

  const feedbackNode = feedback !== null && (
    <p
      role={feedback.status === "error" ? "alert" : "status"}
      id="batch-result-action-feedback"
      data-batch-summary-diagnostic={diagnostic ?? undefined}
      data-batch-safe-diagnostic={diagnostic ?? undefined}
      data-batch-safe-action={feedback.action}
      className={feedback.status === "error" ? blockedNote : "mt-3 text-sm text-neutral-700"}
    >
      {feedback.message}
    </p>
  );

  const reasonId =
    view.state === "needs-attention"
      ? "batch-result-attention-reason"
      : view.state === "blocked"
        ? "batch-result-blocked-reason"
        : undefined;

  return (
    <section
      className="sx-result-workspace"
      aria-labelledby="export-step-heading"
      data-result-state={view.state}
    >
      <header className="sx-r3-result-hero max-w-3xl">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-neutral-600">
          Resultado
        </p>
        <h2
          id="export-step-heading"
          className="mt-1 font-display text-3xl font-bold tracking-tight text-primary-dark"
        >
          Resultado
        </h2>
        <p className="mt-2 text-base leading-relaxed text-neutral-700">
          Revisa qué documentos se incluyen antes de descargar el lote. Las descargas se generan en
          tu navegador.
        </p>
      </header>

      <section aria-labelledby="batch-result-state-heading" className={zoneCard}>
        <div className="border-b border-primary/30 px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className={`${zoneBadge} bg-primary-dark`}>Resultado</span>
            <h3 id="batch-result-state-heading" className={zoneHeading}>
              {stateLabel}
            </h3>
          </div>
        </div>
        <div className="p-4">
          {view.state === "needs-attention" && view.attentionMessage !== null && (
            <p role="status" id="batch-result-attention-reason" className={blockedNote}>
              {view.attentionMessage}
            </p>
          )}
          {view.state === "blocked" && view.blockedMessage !== null && (
            <p role="alert" id="batch-result-blocked-reason" className={blockedNote}>
              {view.blockedMessage}
            </p>
          )}
          {view.state === "blocked" && view.failedNames.length > 0 && (
            <ul
              aria-label="Documentos con error"
              className="mt-2 list-disc space-y-0.5 pl-6 text-sm"
            >
              {view.failedNames.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          )}

          <p aria-label="Resumen del lote" className="mt-3 text-sm text-neutral-700">
            Documentos: {view.totalCount} · Completados: {view.completedCount} · Pendientes:{" "}
            {view.pendingCount} · Con error activo: {view.activeFailedCount} · Retirados:{" "}
            {view.removedCount}
          </p>

          {view.state === "ready" && (
            <p className="mt-1 text-sm font-semibold">
              Incluidos en el resultado: {view.completedCount} · Retirados por error:{" "}
              {view.removedCount}
            </p>
          )}
          <KeptOriginalsWarning sessions={includedSessions} />

          {view.state === "ready" ? (
            <>
              <section aria-labelledby="batch-safe-primary-heading" className="mt-4">
                <h4
                  id="batch-safe-primary-heading"
                  className="text-sm font-bold uppercase tracking-wide text-neutral-700"
                >
                  Documentos seguros del lote
                </h4>
                <p className="mt-1 text-sm leading-relaxed text-neutral-700">
                  Los documentos preparados del lote, cada uno como PDF individual en un único
                  archivo ZIP. Es la acción principal del resultado.
                </p>
                <div className="mt-1">
                  <button
                    type="button"
                    onClick={() => void handleDownloadZip()}
                    disabled={safeDocumentsBlocked}
                    data-variant="primary"
                    aria-describedby={safeDocumentsBlocked ? safeDocumentsDescribedBy : undefined}
                    className={primaryButton}
                  >
                    Descargar documentos seguros (.zip)
                  </button>
                </div>
                {batchPdfRefusal && (
                  <p id="batch-pdf-representation-reason" role="status" className={blockedNote}>
                    {batchPdfRefusal}
                  </p>
                )}
                {batchSessions === null && (
                  <p
                    role="status"
                    id="batch-safe-documents-unavailable-reason"
                    className="mt-3 text-sm text-neutral-700"
                  >
                    Los documentos individuales todavía no están disponibles para este lote.
                  </p>
                )}
              </section>

              <section aria-labelledby="batch-safe-secondary-heading" className="mt-4">
                <h4
                  id="batch-safe-secondary-heading"
                  className="text-sm font-bold uppercase tracking-wide text-neutral-700"
                >
                  Otros formatos
                </h4>
                <p className="mt-1 text-sm leading-relaxed text-neutral-700">
                  El PDF consolidado reúne los documentos preparados en un único archivo. El
                  inventario CSV solo indica el número, el estado y la inclusión o retirada de cada
                  documento. No contiene texto clínico.
                </p>
                <div
                  role="group"
                  aria-label="Otros formatos del lote"
                  className="mt-1 flex flex-wrap gap-2"
                >
                  <button
                    type="button"
                    onClick={() => void handleDownloadConsolidated()}
                    disabled={safeDocumentsBlocked}
                    data-variant="secondary"
                    aria-describedby={safeDocumentsBlocked ? safeDocumentsDescribedBy : undefined}
                    className={secondaryButton}
                  >
                    Descargar PDF consolidado del lote (.pdf)
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSummary}
                    data-variant="secondary"
                    className={secondaryButton}
                  >
                    Descargar inventario del lote (.csv)
                  </button>
                </div>
              </section>
              {feedbackNode}
            </>
          ) : (
            <div className="mt-1">
              <button
                type="button"
                disabled
                data-variant="primary"
                aria-describedby={reasonId}
                className={primaryButton}
              >
                Descargar inventario del lote (.csv)
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => onReturnToReview?.()}
            data-variant="return"
            className={secondaryButton}
          >
            Volver a la revisión
          </button>
        </div>
      </section>

      <section
        aria-labelledby="confidential-audit-heading"
        className="mt-6 overflow-hidden rounded-xl border-2 border-surface-dark bg-white shadow-sm"
      >
        <div className="bg-surface-dark px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className={`${zoneBadge} border border-white/70`}>Interno</span>
            <h3
              id="confidential-audit-heading"
              className="font-display text-lg font-bold text-white"
            >
              Auditoría confidencial
            </h3>
          </div>
        </div>
        <div className="p-4">
          <p className="text-sm font-semibold text-neutral-800">
            Confidencial — artefacto interno de auditoría
          </p>
          <p className={`mt-2 ${zoneBody}`}>
            La auditoría confidencial del lote contiene, por cada documento completado, la relación
            entre los valores originales detectados, sus reemplazos y las decisiones de revisión.
            Contiene información identificable, incluso cuando varios originales se eliminan o se
            sustituyen por XXX; no garantiza una reconstrucción unívoca. Es un registro de
            trazabilidad interno y nunca debe compartirse ni entregarse fuera de la pista de
            auditoría autorizada.
          </p>
          {!confidentialAvailable && (
            <p role="status" id="confidential-audit-blocked-reason" className={blockedNote}>
              La auditoría confidencial todavía no está disponible para el lote.
            </p>
          )}
          <button
            type="button"
            onClick={handleRequestBatchConfidential}
            disabled={!confidentialAvailable}
            aria-describedby={
              !confidentialAvailable ? "confidential-audit-blocked-reason" : undefined
            }
            className={`mt-3 rounded border border-surface-dark px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-surface-dark hover:text-white disabled:cursor-not-allowed disabled:opacity-70 ${focusRing}`}
          >
            Descargar auditoría confidencial (.txt)
          </button>
          {confidentialPending && confidentialAvailable && (
            <div
              role="group"
              aria-labelledby="confidential-audit-confirm-heading"
              className="mt-3 rounded border-2 border-surface-dark bg-surface-light px-3 py-2"
            >
              <h4
                id="confidential-audit-confirm-heading"
                className="text-sm font-bold text-neutral-800"
              >
                Confirmación de descarga confidencial
              </h4>
              <p className="mt-1 text-sm leading-relaxed text-neutral-800">
                Este archivo contiene valores originales identificables y las decisiones y
                reemplazos de los documentos incluidos. Es solo para manejo interno autorizado.
                Confirma para descargarlo una vez ahora, o cancela para no descargar nada.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmBatchConfidential()}
                  className={`rounded bg-primary-dark px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] ${focusRing}`}
                >
                  Confirmar descarga confidencial
                </button>
                <button
                  type="button"
                  onClick={handleCancelBatchConfidential}
                  className={`rounded border border-surface-dark px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-surface-dark hover:text-white ${focusRing}`}
                >
                  Cancelar descarga confidencial
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </section>
  );
}

/** Which action produced the current Result feedback (D-024 §Action feedback). */
type SingleResultAction = "copy" | "txt" | "docx" | "pdf";

type SingleResultFeedback =
  | { readonly action: SingleResultAction; readonly status: "pending"; readonly message: string }
  | { readonly action: SingleResultAction; readonly status: "success"; readonly message: string }
  | { readonly action: SingleResultAction; readonly status: "error"; readonly message: string };

/**
 * Single-item Result (REC-05 WU-B). Composes the readiness + prepared/shareable
 * actions + factual kept-original warning + return path; the Confidential Audit
 * zone is preserved below as a separate sensitive zone.
 */
function SingleItemResult({
  job,
  review,
  onReturnToReview,
}: {
  job: Job;
  review: ReviewSession | null;
  onReturnToReview: (() => void) | undefined;
}): ReactElement {
  const view = deriveSingleResultView(job, review);
  const material: SingleResultMaterial = view.material;
  const safeText = view.safeText;
  const pdfRefusal = useMemo(
    () =>
      view.state === "ready" && safeText !== null ? findPdfRepresentationError(safeText) : null,
    [view.state, safeText]
  );

  // Fail-closed Confidential readiness: the audit honors its OWN output flag
  // (same authority as the document/structured paths), independent of whether
  // the prepared Safe result is ready — the audit is buildable during review.
  const confidentialAuditBlocked =
    job.kind === "text" || job.kind === "document"
      ? !isConfidentialOutputAvailable(job, { kind: job.kind, review })
      : true;

  const [feedback, setFeedback] = useState<SingleResultFeedback | null>(null);
  // REC-05 WU-C deliberate confirmation (H-42 single text/document slice,
  // D-024): the first Confidential action only reveals the warning and
  // downloads nothing; one explicit Confirm performs exactly one download.
  const [pendingConfirmation, setPendingConfirmation] = useState<"report" | "xlsx" | null>(null);
  const [reportFormat, setReportFormat] = useState<"pdf" | "docx" | "txt">("pdf");
  const [confidentialBusy, setConfidentialBusy] = useState(false);
  const confidentialIntent = useRef<{
    job: Job;
    review: ReviewSession;
    kind: "report" | "xlsx";
  } | null>(null);
  const confidentialRun = useRef<object | null>(null);
  const [confidentialError, setConfidentialError] = useState<string | null>(null);

  // CURRENT authorization snapshot: the latest render's Job id, review
  // identity, canonical payload and both readiness facts. A download is only
  // requested against one frozen snapshot; because the ref carries the latest
  // render it observes a Job/review/payload/readiness change that arrives
  // during an async generation window.
  const authorityRef = useRef<{
    readonly jobId: string;
    readonly outputs: Job["outputs"];
    readonly policyId: Job["policyId"];
    readonly review: ReviewSession | null;
    readonly safeText: string | null;
    readonly ready: boolean;
    readonly confidentialBlocked: boolean;
  }>({
    jobId: job.id,
    outputs: job.outputs,
    policyId: job.policyId,
    review,
    safeText,
    ready: view.state === "ready",
    confidentialBlocked: confidentialAuditBlocked,
  });
  authorityRef.current = {
    jobId: job.id,
    outputs: job.outputs,
    policyId: job.policyId,
    review,
    safeText,
    ready: view.state === "ready",
    confidentialBlocked: confidentialAuditBlocked,
  };

  // Unmount disposal (handoff §4.6, D-024 async safeguard): the snapshot
  // above stays SELF-CONSISTENT after the Result is removed (New Job / Clear
  // session unmounts <ExportStep>), so the just-in-time guard alone would
  // still pass and a completed generation would download a stale artifact.
  // The disposal flag set in the effect cleanup closes that gap: completion
  // after unmount produces ZERO download and zero false success.
  const disposedRef = useRef(false);
  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
    };
  }, []);

  // Just-in-time guard: true only while the requested Job + review + canonical
  // payload are still current and still ready, and the Result has not been
  // disposed by unmount. Evaluated immediately before any bytes are produced
  // and any download begins.
  const isAuthorityCurrent = (requested: {
    readonly jobId: string;
    readonly review: ReviewSession;
    readonly safeText: string;
  }): boolean => {
    if (disposedRef.current) {
      return false;
    }
    const current = authorityRef.current;
    return (
      current.ready &&
      current.jobId === requested.jobId &&
      current.outputs === job.outputs &&
      current.policyId === job.policyId &&
      current.review === requested.review &&
      current.safeText === requested.safeText
    );
  };

  // Confidential counterpart of the guard above (cloned from the structured
  // REC-04 pattern): true only while the requested Job + review identity are
  // still current and the audit is still available. Evaluated at the exact
  // moment bytes would be produced, after the confirmation was accepted.
  const isConfidentialAuthorityCurrent = (requested: {
    readonly jobId: string;
    readonly review: ReviewSession;
  }): boolean => {
    const current = authorityRef.current;
    return (
      !disposedRef.current &&
      !current.confidentialBlocked &&
      current.jobId === requested.jobId &&
      current.outputs === job.outputs &&
      current.policyId === job.policyId &&
      current.review === requested.review
    );
  };

  // Any new Job, review mutation or payload change invalidates the transient
  // feedback and never survives into the next Result state.
  useEffect(() => {
    setFeedback(null);
  }, [job, review, safeText]);

  // The Confidential confirmation grants no readiness and never outlives the
  // Job or the review it was requested against: a new Job or a mutated review
  // clears it. The domain inputs are frozen, so a changed review always
  // arrives as a new reference.
  useEffect(() => {
    confidentialIntent.current = null;
    confidentialRun.current = null;
    setConfidentialBusy(false);
    setPendingConfirmation(null);
    setConfidentialError(null);
  }, [job, review]);
  // Defense in depth: a newly unavailable audit state clears a pending
  // confirmation even if the references above were somehow reused.
  useEffect(() => {
    if (confidentialAuditBlocked) {
      setPendingConfirmation(null);
    }
  }, [confidentialAuditBlocked]);

  const handleCopy = async () => {
    if (view.state !== "ready" || safeText === null || review === null) return;
    const requested = { jobId: job.id, review, safeText };
    // Revalidate BEFORE the clipboard write: a stale authority (or a disposed
    // Result) refuses with the truthful "nothing was copied" message and
    // never reaches the platform clipboard.
    if (!isAuthorityCurrent(requested)) {
      if (disposedRef.current) return; // unmounted: no visible surface to report to
      setFeedback({
        action: "copy",
        status: "error",
        message: "La revisión cambió; no se copió ningún texto.",
      });
      return;
    }
    setFeedback({
      action: "copy",
      status: "pending",
      message: "Copiando el texto preparado…",
    });
    try {
      await copyTextToClipboard(requested.safeText);
      // The platform accepted the write: report success factually. The
      // clipboard now holds the text, so a post-write authority change must
      // not produce a message that misstates what happened (no false failure
      // and no false success — handoff §3).
      setFeedback({
        action: "copy",
        status: "success",
        message: "Texto preparado copiado al portapapeles.",
      });
    } catch (error) {
      setFeedback({
        action: "copy",
        status: "error",
        message:
          error instanceof ClipboardError
            ? error.message
            : "No se pudo copiar el texto al portapapeles.",
      });
    }
  };

  const handleTextDownload = () => {
    if (view.state !== "ready" || safeText === null || review === null) return;
    // Synchronous, so the guard holds at the moment of the download too.
    if (!isAuthorityCurrent({ jobId: job.id, review, safeText })) return;
    downloadTextFile(SAFE_TXT_FILE_NAME, safeText);
    setFeedback({
      action: "txt",
      status: "success",
      message: "Descarga del texto preparado (.txt) iniciada.",
    });
  };

  const handleDocxDownload = async () => {
    if (view.state !== "ready" || safeText === null || review === null) return;
    const requested = { jobId: job.id, review, safeText };
    setFeedback({
      action: "docx",
      status: "pending",
      message: "Preparando el documento (.docx)…",
    });
    try {
      const bytes = await buildSafeDocxBytes(requested.safeText);
      // Re-check AFTER the awaited generation and immediately before download.
      // The guard also fails after unmount (disposal), so completion of a
      // removed Result downloads nothing.
      if (!isAuthorityCurrent(requested)) {
        if (disposedRef.current) return; // unmounted: no visible surface to report to
        setFeedback({
          action: "docx",
          status: "error",
          message: "La revisión cambió; no se descargó ningún documento.",
        });
        return;
      }
      downloadBinaryFile(SAFE_DOCX_FILENAME, bytes, DOCX_MIME);
      setFeedback({
        action: "docx",
        status: "success",
        message: "Descarga del documento preparado (.docx) iniciada.",
      });
    } catch (error) {
      setFeedback({
        action: "docx",
        status: "error",
        message:
          error instanceof DocxBuildError
            ? error.message
            : "No se pudo generar el documento (.docx).",
      });
    }
  };

  const handlePdfDownload = async () => {
    if (view.state !== "ready" || safeText === null || review === null || pdfRefusal) return;
    const requested = { jobId: job.id, review, safeText };
    setFeedback({
      action: "pdf",
      status: "pending",
      message: "Preparando el archivo PDF…",
    });
    try {
      const bytes = await buildSafePdfBytes(requested.safeText);
      // Re-check AFTER the awaited generation and immediately before download.
      // The guard also fails after unmount (disposal), so completion of a
      // removed Result downloads nothing.
      if (!isAuthorityCurrent(requested)) {
        if (disposedRef.current) return; // unmounted: no visible surface to report to
        setFeedback({
          action: "pdf",
          status: "error",
          message: "La revisión cambió; no se descargó ningún archivo.",
        });
        return;
      }
      downloadBinaryFile(SAFE_PDF_FILENAME, bytes, PDF_MIME);
      setFeedback({
        action: "pdf",
        status: "success",
        message: "Descarga del archivo PDF iniciada.",
      });
    } catch (error) {
      setFeedback({
        action: "pdf",
        status: "error",
        message:
          error instanceof PdfRepresentationError
            ? `No se pudo generar el PDF. ${error.message}`
            : "No se pudo generar el archivo PDF.",
      });
    }
  };

  const confidentialAuditReason = confidentialAuditBlocked
    ? "La auditoría confidencial todavía no está disponible para este trabajo."
    : null;

  // Capture an exact one-shot authorization when the warning is opened.
  const handleRequestConfidentialDownload = (kind: "report" | "xlsx") => {
    if (confidentialAuditBlocked || review === null || confidentialRun.current) return;
    confidentialIntent.current = { job, review, kind };
    setConfidentialError(null);
    setReportFormat("pdf");
    setPendingConfirmation(kind);
  };
  const handleConfirmConfidentialDownload = async () => {
    const requested = confidentialIntent.current;
    if (!requested || pendingConfirmation !== requested.kind || confidentialRun.current) return;
    confidentialIntent.current = null;
    setPendingConfirmation(null);
    if (
      requested.job !== job ||
      requested.review !== review ||
      !isConfidentialAuthorityCurrent({ jobId: requested.job.id, review: requested.review })
    ) {
      setConfidentialError("La revisión cambió; no se descargó ningún archivo.");
      return;
    }
    const run = {};
    confidentialRun.current = run;
    const format = requested.kind === "xlsx" ? "xlsx" : reportFormat;
    setConfidentialBusy(true);
    const stillCurrent = () =>
      confidentialRun.current === run &&
      isConfidentialAuthorityCurrent({ jobId: requested.job.id, review: requested.review });
    try {
      const audit = buildConfidentialAudit(requested.review);
      if (format === "txt") {
        const text = serializeHumanConfidentialAudit(audit, requested.job.policyId);
        if (!stillCurrent()) return;
        downloadTextFile(CONFIDENTIAL_AUDIT_FILE_NAME, text);
      } else {
        const bytes =
          format === "pdf"
            ? await buildConfidentialPdfBytes(audit, requested.job.policyId)
            : format === "docx"
              ? await buildConfidentialDocxBytes(audit, requested.job.policyId)
              : buildNarrativeCorrespondenceXlsxBytes(await loadXlsx(), audit);
        if (!stillCurrent()) return;
        downloadBinaryFile(
          format === "xlsx"
            ? NARRATIVE_CORRESPONDENCE_XLSX_FILENAME
            : "auditoria-confidencial." + format,
          bytes,
          format === "pdf"
            ? PDF_MIME
            : format === "docx"
              ? DOCX_MIME
              : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
      }
    } catch {
      if (stillCurrent())
        setConfidentialError(
          "No se pudo generar el archivo en este formato. Prueba otro formato disponible."
        );
    } finally {
      if (confidentialRun.current === run) {
        confidentialRun.current = null;
        if (!disposedRef.current) setConfidentialBusy(false);
      }
    }
  };
  const handleCancelConfidentialDownload = () => {
    confidentialIntent.current = null;
    setConfidentialError(null);
    setPendingConfirmation(null);
  };

  const stateLabel =
    view.state === "ready"
      ? "Listo para usar"
      : view.state === "needs-attention"
        ? "Requiere tu atención"
        : "Bloqueado";

  const copyButton = (
    <button
      type="button"
      key="copy"
      onClick={() => void handleCopy()}
      data-variant="secondary"
      className={secondaryButton}
    >
      Copiar texto preparado
    </button>
  );
  const txtButton = (
    <button
      type="button"
      key="txt"
      onClick={handleTextDownload}
      data-variant="secondary"
      className={secondaryButton}
    >
      Descargar como TXT (.txt)
    </button>
  );
  const docxButton = (variant: "primary" | "secondary") => (
    <button
      type="button"
      key="docx"
      onClick={() => void handleDocxDownload()}
      data-variant={variant}
      className={variant === "primary" ? primaryButton : secondaryButton}
    >
      Descargar documento preparado (.docx)
    </button>
  );
  const pdfButton = (
    <button
      type="button"
      key="pdf"
      onClick={() => void handlePdfDownload()}
      disabled={pdfRefusal !== null}
      aria-describedby={pdfRefusal ? "single-pdf-representation-reason" : undefined}
      data-variant="secondary"
      className={secondaryButton}
    >
      Descargar como PDF (.pdf)
    </button>
  );

  const feedbackNode = feedback !== null && (
    <p
      role={feedback.status === "error" ? "alert" : "status"}
      id="result-action-feedback"
      className={`sx-r3-single-feedback ${
        feedback.status === "error" ? blockedNote : "mt-3 text-sm text-neutral-700"
      }`}
    >
      {feedback.message}
    </p>
  );

  // Factual kept-original warning: rendered in every Result state (a restored
  // original can coexist with still-pending decisions) from the exact
  // ReviewSession facts, never as correspondence leakage.
  const keptOriginalsNode = view.keptOriginals.length > 0 && (
    <section
      aria-labelledby="result-kept-originals-heading"
      className="mt-3 rounded border border-amber-500 bg-amber-50 px-3 py-2 sx-r3-single-kept"
    >
      <h4 id="result-kept-originals-heading" className="text-sm font-bold text-neutral-800">
        Originales conservados deliberadamente
      </h4>
      <ul className="mt-1 list-disc space-y-0.5 pl-6 text-sm text-neutral-800">
        {view.keptOriginals.map((kept, index) => (
          <li key={index}>
            Se conservó el texto original de tipo «{kept.type}» por una decisión de revisión.
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <section
      className="sx-result-workspace sx-r3-single-workspace sx-v3-result-layout"
      aria-labelledby="export-step-heading"
      data-result-state={view.state}
    >
      {/*
        D-025 D1 approved V3 Result composition over the real V4 single-item
        Result: one editorial heading, the ONE factual state card, then two
        unmistakably separate panels (Safe left, Confidential right). Every V4
        authority — readiness, the canonical Safe payload, the factual kept
        originals, the download guards and the deliberate Confidential
        confirmation — stays exactly as derived above.
      */}
      <div className="sx-r3-single-overview sx-v3-result-overview">
        <header className="sx-r3-result-hero sx-v3-result-heading">
          <div className="sx-v3-result-heading-text">
            <p className="sx-v3-result-eyebrow">RESULTADO</p>
            <h2
              id="export-step-heading"
              className="mt-1 font-display text-3xl font-bold tracking-tight text-primary-dark"
            >
              Tu información preparada
            </h2>
            <p className="sx-v3-result-lead">
              Comprueba el estado final. La salida preparada y la auditoría confidencial son
              materiales diferentes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onReturnToReview?.()}
            data-variant="return"
            className={`${secondaryButton} sx-v3-result-return`}
          >
            Volver a la revisión
          </button>
        </header>

        <section aria-labelledby="result-state-heading" className="sx-r3-single-state">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className={`${zoneBadge} bg-primary-dark`}>Estado</span>
            <h3 id="result-state-heading" className={zoneHeading}>
              {stateLabel}
            </h3>
          </div>
        </section>
      </div>

      <section
        role="region"
        aria-label="Salida preparada · Safe"
        className={`${zoneCard} sx-r3-single-content sx-v3-safe-panel`}
      >
        <div className="p-4 sx-r3-single-body">
          <div className="sx-v3-safe-heading">
            <p className="sx-v3-safe-eyebrow">SALIDA PREPARADA · SAFE</p>
            <h3 className="sx-v3-safe-title">
              {material === "text" ? "Texto para utilizar" : "Documento para utilizar"}
            </h3>
          </div>

          {view.state === "needs-attention" && view.attentionMessage !== null && (
            <p
              role="status"
              id="result-attention-reason"
              className={`${blockedNote} sx-r3-single-note`}
            >
              {view.attentionMessage}
            </p>
          )}
          {view.state === "blocked" && view.blockedMessage !== null && (
            <p
              role="alert"
              id="result-blocked-reason"
              className={`${blockedNote} sx-r3-single-note`}
            >
              {view.blockedMessage}
            </p>
          )}

          {keptOriginalsNode}

          {view.state === "ready" && safeText !== null ? (
            <>
              {/*
                #92 R3 approved hierarchy: the prepared Safe payload is previewed
                ONLY for an authorized `ready` result, exactly as
                `deriveSingleResultView` produced it (never reconstructed,
                sanitized or truncated) and above the actions that use it.
              */}
              <section
                role="region"
                aria-label="Vista previa de salida Safe"
                className="sx-r3-safe-preview"
              >
                <h4 className="text-sm font-bold uppercase tracking-wide text-neutral-700">
                  Vista previa de salida Safe
                </h4>
                <p className="mt-1 text-sm leading-relaxed text-neutral-700">
                  Contenido completo del texto preparado. Puede incluir originales conservados
                  deliberadamente.
                </p>
                <pre>{safeText}</pre>
              </section>

              <section aria-labelledby="result-primary-heading" className="sx-r3-single-primary">
                <h4
                  id="result-primary-heading"
                  className="text-sm font-bold uppercase tracking-wide text-neutral-700"
                >
                  {material === "text" ? "Texto preparado" : "Documento preparado"}
                </h4>
                <p className="mt-1 text-sm leading-relaxed text-neutral-700">
                  {material === "text"
                    ? "El texto revisado listo para copiar y usar en tu destino."
                    : "La versión preparada del documento, lista para descargar."}
                </p>
                <div className="mt-1">
                  {material === "text" ? (
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      data-variant="primary"
                      className={primaryButton}
                    >
                      Copiar texto preparado
                    </button>
                  ) : (
                    docxButton("primary")
                  )}
                </div>
              </section>

              <section aria-labelledby="result-secondary-heading" className="sx-r3-single-formats">
                <h4
                  id="result-secondary-heading"
                  className="text-sm font-bold uppercase tracking-wide text-neutral-700"
                >
                  Otros formatos
                </h4>
                <p className="mt-1 text-sm leading-relaxed text-neutral-700">
                  El mismo resultado preparado en otros formatos. Son alternativas, no la acción
                  principal.
                </p>
                {pdfRefusal && (
                  <p id="single-pdf-representation-reason" role="status" className={blockedNote}>
                    {pdfRefusal.message} Usa TXT o DOCX para conservar el contenido completo.
                  </p>
                )}
                <div
                  role="group"
                  aria-label="Otros formatos disponibles"
                  className="mt-1 flex flex-wrap gap-2"
                >
                  {material === "text" ? (
                    <>
                      {txtButton}
                      {docxButton("secondary")}
                      {pdfButton}
                    </>
                  ) : (
                    <>
                      {copyButton}
                      {txtButton}
                      {pdfButton}
                    </>
                  )}
                </div>
              </section>
            </>
          ) : (
            <div className="mt-1 sx-r3-single-primary">
              <div>
                {material === "text" ? (
                  <button
                    type="button"
                    disabled
                    data-variant="primary"
                    aria-describedby={
                      view.state === "needs-attention"
                        ? "result-attention-reason"
                        : "result-blocked-reason"
                    }
                    className={primaryButton}
                  >
                    Copiar texto preparado
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    data-variant="primary"
                    aria-describedby={
                      view.state === "needs-attention"
                        ? "result-attention-reason"
                        : "result-blocked-reason"
                    }
                    className={primaryButton}
                  >
                    Descargar documento preparado (.docx)
                  </button>
                )}
              </div>
            </div>
          )}

          {feedbackNode}
        </div>
      </section>

      <section
        aria-labelledby="confidential-audit-heading"
        className="overflow-hidden sx-v3-confidential-panel"
      >
        <div className="px-4 py-3 sx-v3-confidential-head">
          <p className="sx-v3-confidential-eyebrow">INFORMACIÓN RESTRINGIDA · CONFIDENTIAL</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="sx-v3-confidential-badge">Interno</span>
            <h3
              id="confidential-audit-heading"
              className="font-display text-lg font-bold sx-v3-confidential-heading"
            >
              Auditoría confidencial
            </h3>
          </div>
          <h4 className="sx-v3-confidential-title">Auditoría y correspondencias</h4>
        </div>
        <div className="p-4">
          <p className="text-sm font-semibold text-neutral-800 sx-v3-confidential-notice">
            Confidencial — artefacto interno de auditoría
          </p>
          <p className={`mt-2 ${zoneBody}`}>
            Este archivo contiene los valores originales sensibles, sus reemplazos y las notas de
            revisión. Es un registro de trazabilidad interno y nunca debe compartirse ni entregarse
            fuera de la pista de auditoría autorizada.
          </p>
          {confidentialAuditBlocked && confidentialAuditReason !== null && (
            <p role="status" id="confidential-audit-blocked-reason" className={blockedNote}>
              {confidentialAuditReason}
            </p>
          )}
          <div className="sx-confidential-products">
            <button
              type="button"
              aria-label="Descargar informe de auditoría"
              onClick={() => handleRequestConfidentialDownload("report")}
              disabled={confidentialAuditBlocked || confidentialBusy}
              aria-describedby={
                confidentialAuditBlocked ? "confidential-audit-blocked-reason" : undefined
              }
              className={`sx-confidential-product ${focusRing}`}
            >
              <span>
                <strong>Informe de auditoría</strong>
                <small>Resumen, decisiones y trazabilidad completa · PDF, DOCX, TXT</small>
              </span>
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Descargar tabla de correspondencias (.xlsx)"
              onClick={() => handleRequestConfidentialDownload("xlsx")}
              disabled={confidentialAuditBlocked || confidentialBusy}
              aria-describedby={
                confidentialAuditBlocked ? "confidential-audit-blocked-reason" : undefined
              }
              className={`sx-confidential-product ${focusRing}`}
            >
              <span>
                <strong>Tabla de correspondencias</strong>
                <small>Valor original y sustituido · Excel (.xlsx)</small>
              </span>
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          </div>
          {confidentialBusy && (
            <p role="status" className="mt-2 text-sm">
              Preparando documentación confidencial…
            </p>
          )}
          {pendingConfirmation && !confidentialAuditBlocked && (
            <div
              role="group"
              aria-labelledby="confidential-audit-confirm-heading"
              className="mt-3 rounded px-3 py-2 sx-v3-confidential-confirm"
            >
              <h4
                id="confidential-audit-confirm-heading"
                className="text-sm font-bold text-neutral-800"
              >
                Confirmación de descarga confidencial
              </h4>
              <p className="mt-1 text-sm leading-relaxed text-neutral-800">
                Contiene valores identificativos originales. Conserva este archivo separado del
                resultado preparado y restringe su acceso. Las eliminaciones y sustituciones
                muchos-a-uno no permiten una reversión automática inequívoca.
              </p>
              {pendingConfirmation === "report" ? (
                <label className="mt-3 block text-sm font-semibold">
                  Formato de informe
                  <select
                    value={reportFormat}
                    onChange={(e) => setReportFormat(e.target.value as typeof reportFormat)}
                    className="mt-1 block rounded border border-primary bg-white p-2"
                  >
                    <option value="pdf">PDF</option>
                    <option value="docx">Word (.docx)</option>
                    <option value="txt">Texto plano (.txt)</option>
                  </select>
                </label>
              ) : (
                <p className="mt-2 text-sm font-semibold">Tabla de correspondencias · XLSX</p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmConfidentialDownload()}
                  className={`rounded px-4 py-2 text-sm font-semibold text-white sx-v3-confirm-yes ${focusRing}`}
                >
                  Confirmar descarga confidencial
                </button>
                <button
                  type="button"
                  onClick={handleCancelConfidentialDownload}
                  className={`rounded px-4 py-2 text-sm font-semibold sx-v3-confirm-no ${focusRing}`}
                >
                  Cancelar descarga confidencial
                </button>
              </div>
            </div>
          )}
          {confidentialError !== null && (
            <p role="alert" className={blockedNote}>
              {confidentialError}
            </p>
          )}
        </div>
      </section>
    </section>
  );
}

export function ExportStep(props: ExportStepProps): ReactElement {
  const { job, review } = props;
  if (job.kind === "structured") {
    return (
      <StructuredExport
        job={job}
        structured={props.structured ?? null}
        freeText={props.structuredFreeText ?? null}
      />
    );
  }
  if (job.kind === "document-batch") {
    return (
      <BatchResult
        job={job}
        batchSessions={props.batchSessions ?? null}
        onReturnToReview={props.onReturnToReview}
      />
    );
  }
  return <SingleItemResult job={job} review={review} onReturnToReview={props.onReturnToReview} />;
}
