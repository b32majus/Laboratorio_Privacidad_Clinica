import type { StructuredFreeTextState } from "./free-text";
import type { ClinicalPreservationControls } from "./ClinicalPreservationPanel.d026";
import { ageBandActionAllowed } from "./age-band.d026";
/**
 * Structured comparative Configure workspace (issue #85; Work Order T20 #24;
 * SPEC_V4_BATCH_AND_STRUCTURED.md §5-§7, SPEC_V4_APP_AND_REVIEW.md §4/§9,
 * DEBT UX-015/PRODUCT-006).
 *
 * Renders the canonical structured configuration (`configuration.ts`) as the
 * "Configure" step of the common app shell as a COMPARATIVE, scannable column
 * workspace (issue #85 approved design), not repeated cards:
 *   - one dominant comparison table shows every column in source order, row
 *     identity is the original `columnIndex` (duplicate/blank headers remain
 *     distinguishable), with four always-visible factual fields:
 *     `Columna | Clasificación vigente | Tratamiento efectivo |
 *     Estado / acción pendiente`;
 *   - text markers (never color alone): `clasificación modificada`,
 *     `tratamiento elegido`, `derivado/bloqueado`, `columna identificadora`,
 *     and the explicit date role where relevant;
 *   - selecting a row opens a contextual inspector alongside the table at
 *     desktop width with ONLY that column's current allowed class, permitted
 *     action choices, explicit date role, confidence/proposal/evidence on
 *     demand and current derived locks. Inspectable facts never include
 *     patient values;
 *   - an Unknown column, and a non-date quasi-identifier with no bounded
 *     explicit action, are visibly "Review required" and keep the structured
 *     export gate closed (D-009; UNKNOWN is not KEEP). Neither the row state
 *     nor the global readiness summary may claim output ready from
 *     `requiresReview=false` alone;
 *   - stronger authorities (patient-ID selection, explicit date role) visibly
 *     lock/derive the Action instead of offering a contradicting choice;
 *   - the reviewer can override any column's class, which goes back to the
 *     domain bridge and rebuilds the canonical configuration (never a
 *     label-only change); the selection stays visible and the next unresolved
 *     column stays reachable without auto-acceptance;
 *   - the single patient-ID authority (SPEC §6) is shown ONCE; this component
 *     never re-derives it, it renders the domain resolution verbatim.
 *
 * The component is CONTROLLED: the frozen configuration comes in as a prop and
 * every change goes out through a callback to the domain state bridge. Local
 * state is limited to transient view concerns (the selected column, the
 * pending sheet selection) — selection is NEVER a second classification or
 * export authority.
 *
 * Accessibility (SPEC §9): native `label`/`select`/`button` semantics, visible
 * focus rings, status conveyed as text (never color alone), and a responsive
 * layout where the table is an explicitly labeled scrollable region and the
 * inspector stacks below it on narrow screens.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";

import {
  STRUCTURED_COLUMN_CLASSES,
  STRUCTURED_DATE_ROLES,
  type ColumnClass,
  type StructuredAction,
  type StructuredBulkAction,
  type StructuredBulkClassUndoEntry,
  type StructuredColumnState,
  type StructuredConfiguration,
  type StructuredDateRole,
} from "./configuration";
import type { StructuredSummary } from "./transformed-dataset";
import { localizeStructuredBlockReason, localizeStructuredEvidence } from "./reason-labels";
import { localizeDomainErrorMessage } from "../presentation/domain-message-labels";
import { DEFAULT_STUDY_ID_PREFIX, type StudyIdPrefixResolution } from "./output-options";
import { formatStudyId } from "./study-id";
import type { ColumnSampleType } from "./column-profile";
import type { ProposedAction } from "./classification";
import { StructuredExceptionWorkspace } from "./StructuredExceptionWorkspace";
import { StructuredClinicalExceptions } from "./StructuredClinicalExceptions.d026";
import type { ExceptionTreatment } from "./exception-treatment.d026";
import type { PrivacyPolicyId } from "../domain/job";

const focusRing =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

/**
 * D-025 C2.2 presentation breakpoint: the canonical C2 comparison stays in
 * force for the approved small (32-column) surface; wider files open the
 * exception-first workspace so hundreds of columns are never rendered as
 * per-column review rows at once.
 */
const EXCEPTION_WORKSPACE_MIN_COLUMNS = 32;

/**
 * D-026 B2-A: canonical identity block-reason prefixes owned by the domain.
 * This panel only picks those exact reasons out of `exportReadiness.reasons`;
 * it never re-derives identity detection or correspondence.
 */
const IDENTITY_BLOCK_REASON_PREFIXES: readonly string[] = [
  "Conflicto de identidad:",
  "La correspondencia de identidad",
  "No se pudo confirmar la correspondencia de identidad",
  "La selección de la columna de identidad",
  "La reutilización de identidad no tiene una fuente principal válida",
];

/** Visible class labels: classification is never conveyed by color alone. */
const CLASS_LABELS: Record<ColumnClass, string> = {
  identifier: "Identificador",
  "quasi-identifier": "Cuasi-identificador",
  sensitive: "Sensible",
  insensitive: "No sensible",
  unknown: "Desconocido",
};

/** Visible action labels for the effective productive Action (D-021, REC-03 WU-B). */
const ACTION_LABELS: Record<StructuredAction, string> = {
  "age-band-5": "Intervalo de 5 años",
  "age-band-10": "Intervalo de 10 años",
  "age-band-15": "Intervalo de 15 años",
  "age-band-20": "Intervalo de 20 años",
  "study-id": "ID de estudio",
  "reuse-study-id": "Usar el mismo ID de estudio",
  "date-policy": "Política de fechas",
  "birth-year": "Conservar únicamente el año de nacimiento",
  "care-year": "Conservar únicamente el año asistencial",
  "care-date-policy": "Política de fechas asistenciales",
  remove: "Eliminar",
  keep: "Conservar",
  pseudonymize: "Seudonimizar",
  "pseudonymize-entity": "Seudonimizar por categoría",
  "generalize-entity": "Generalizar",
  "process-as-text": "Revisar el texto de las celdas",
  "review-required": "Requiere revisión",
};

/** Visible proposal labels (class/header proposal, a subset of the Action vocabulary). */
const PROPOSAL_LABELS: Record<ProposedAction, string> = {
  remove: "Eliminar",
  pseudonymize: "Seudonimizar",
  keep: "Conservar",
  "review-required": "Requiere revisión",
};

const TYPE_LABELS: Record<ColumnSampleType, string> = {
  number: "Número",
  date: "Fecha",
  boolean: "Booleano",
  text: "Texto",
  empty: "Vacío",
};

/** Visible date-role labels: ordinal meaning is never conveyed by color alone. */
const DATE_ROLE_LABELS: Record<StructuredDateRole, string> = {
  none: "Ninguno",
  visit: "Fecha de visita",
  birth: "Fecha de nacimiento",
};

/** Row text marker for a reviewer-overridden classification (issue #85, Spanish-first). */
const OVERRIDDEN_MARKER = "clasificación modificada";
/** Row text marker for an explicit reviewer Action choice (issue #85, Spanish-first). */
const EXPLICIT_ACTION_MARKER = "tratamiento elegido";
/** Row text marker for a proposed (not yet chosen) Action (issue #85, Spanish-first). */
const PROPOSED_ACTION_MARKER = "propuesta";
/** Row text marker for a derived, locked Action (issue #85, Spanish-first). */
const LOCKED_ACTION_MARKER = "derivado/bloqueado";
/** Row text marker for the single patient-ID authority column (issue #85, Spanish-first). */
const PATIENT_ID_MARKER = "columna identificadora";
/** Factual per-row state when nothing is pending (never an output-ready claim). */
const ROW_SETTLED_LABEL = "Sin pendientes";

/**
 * Workspace explanation (issue #92 R6): the long paragraph stays the desktop
 * intro and remains reachable on narrow screens behind the native
 * "Cómo revisar columnas" disclosure — the text itself is never rewritten.
 */
const WORKSPACE_INTRO =
  "Compara todas las columnas de la tabla: su clasificación vigente, su tratamiento efectivo y " +
  "lo que queda pendiente. Las clases son propuestas con confianza y evidencia; puedes cambiar " +
  "cualquiera. Las columnas con clasificación desconocida siempre requieren revisión y nunca se " +
  "tratan como seguras para conservar.";

export type StructuredConfigureWorkspaceProps = {
  /** D-026 advisory exception-first presentation; false preserves the prior surface. */
  readonly clinicalExceptions?: boolean;
  readonly freeText?: StructuredFreeTextState | null;
  readonly clinicalPreservation?: ClinicalPreservationControls;
  readonly policyId?: PrivacyPolicyId;
  readonly onExceptionTreatment?: (index: number, treatment: ExceptionTreatment) => void;
  readonly onBulkExceptionTreatment?: (
    expected: StructuredConfiguration,
    indices: readonly number[],
    treatment: ExceptionTreatment
  ) => void;
  /**
   * The frozen canonical configuration, or `null` while the structured source
   * is being read / awaiting an explicit sheet.
   */
  readonly configuration: StructuredConfiguration | null;
  /** Typed intake failure to surface factually, if any. */
  readonly errorMessage?: string | null;
  /** Sheet names of a multi-sheet workbook awaiting an explicit selection. */
  readonly sheetNames?: readonly string[] | null;
  /**
   * Explicit header-row choice pending for the selected worksheet (REC-04
   * WU-A, D-022): candidate/inspected rows are 0-based; the UI renders them
   * 1-based and never shows cell content.
   */
  readonly headerRow?: {
    readonly sheetName: string;
    readonly candidateRowIndices: readonly number[];
    readonly inspectedRowCount: number;
  } | null;
  /** Load an explicitly selected worksheet (never a silent first sheet). */
  readonly onSelectSheet: (sheetName: string) => void;
  /** Use an explicitly selected inspected row as the header row (0-based). */
  readonly onSelectHeaderRow?: (rowIndex: number) => void;
  /** Explicit reviewer override of one column's class (domain transition). */
  readonly onOverrideClass: (columnIndex: number, columnClass: ColumnClass) => void;
  /**
   * Explicit reviewer choice of one column's productive Action (REC-03 WU-B
   * domain transition). When absent the Action control is not rendered
   * (backward-compatible controlled surface); the effective Action fact stays
   * visible regardless.
   */
  readonly onOverrideAction?: (columnIndex: number, action: StructuredAction) => void;
  /**
   * D-025 C2.2 explicit bulk transition: the selected original `columnIndex`
   * values and ONE productive V4 Action, applied all-or-nothing by the domain
   * bridge. When absent the bulk toolbar is not rendered (backward-compatible
   * controlled surface).
   */
  readonly onApplyBulkActions?: (
    columnIndices: readonly number[],
    action: StructuredBulkAction
  ) => void;
  /**
   * D-025 C2.3 grouped pending review (exception-first surface only): ONE
   * atomic group-class application and ONE atomic undo of its snapshot. The
   * narrow 32-column C2 surface never receives them.
   */
  readonly onApplyBulkClasses?: (
    columnIndices: readonly number[],
    columnClass: ColumnClass
  ) => void;
  readonly onUndoBulkClasses?: (entries: readonly StructuredBulkClassUndoEntry[]) => void;
  /** Set the single patient-ID authority to a header (or clear with `null`). */
  readonly onSelectPatientId: (header: string | null) => void;
  /**
   * Set (or clear) one column's explicit date role (HARDEN-01 WU-A). When
   * absent the role control is not rendered (backward-compatible controlled
   * surface).
   */
  readonly onSetDateRole?: (columnIndex: number, role: StructuredDateRole) => void;
  /**
   * Exact plan-based export readiness (block reasons included). When absent,
   * the summary falls back to the structural unknown-column gate.
   */
  readonly exportReadiness?: {
    readonly ready: boolean;
    readonly reasons: readonly string[];
    readonly pendingColumns?: number;
    readonly reviewIndices?: readonly number[];
    readonly pendingManualKeepIndices?: readonly number[];
  } | null;
  /**
   * Job-scoped structured output options (REC-04 WU-B, D-022): the bounded
   * "Output options" area inside Configure. When absent the area is not
   * rendered (backward-compatible controlled surface). The values come from
   * the bridge options authority; every change goes out through its
   * callbacks — this component never owns option state.
   */
  readonly outputOptions?: {
    /** The raw Study-ID prefix as typed (blank resolves to the default). */
    readonly prefix: string;
    /**
     * The typed resolution of the held raw prefix, or `null` without held
     * options (SM-2). The invalid state is represented by this typed value.
     */
    readonly prefixResolution: StudyIdPrefixResolution | null;
    /** Exact invalid-prefix reason, or `null` while the prefix resolves. */
    readonly prefixInvalid: string | null;
    /** Whether row-order visit numbering is enabled. */
    readonly addVisitNumber: boolean;
    /** False without a patient-ID authority (the control is then unavailable). */
    readonly visitAvailable: boolean;
    /** Factual descriptive counts (row/patient facts, never scores). */
    readonly summary: StructuredSummary;
    /** Store one raw prefix choice in the bridge authority. */
    readonly onPrefixChange: (raw: string) => void;
    /** Store the explicit visit-numbering choice in the bridge authority. */
    readonly onToggleVisitNumber: (enabled: boolean) => void;
  } | null;
};

export function StructuredConfigureWorkspace(
  props: StructuredConfigureWorkspaceProps
): ReactElement {
  const {
    configuration,
    errorMessage = null,
    sheetNames = null,
    headerRow = null,
    onSelectSheet,
    onSelectHeaderRow,
    onOverrideClass,
    onOverrideAction,
    onApplyBulkActions,
    onApplyBulkClasses,
    onUndoBulkClasses,
    onSelectPatientId,
    onSetDateRole,
    exportReadiness = null,
    outputOptions = null,
    clinicalExceptions = false,
    freeText,
    clinicalPreservation,
    policyId,
    onExceptionTreatment,
    onBulkExceptionTreatment,
  } = props;

  const exceptionMode =
    configuration !== null &&
    (clinicalExceptions || configuration.columns.length > EXCEPTION_WORKSPACE_MIN_COLUMNS);

  return (
    <section className="sx-structured-workspace" aria-labelledby="configure-step-heading">
      <h2 id="configure-step-heading" className="font-display text-xl font-bold text-primary-dark">
        {clinicalExceptions
          ? "Protege la identidad. Conserva el dato clínico."
          : exceptionMode
            ? "Preparar Excel por excepciones"
            : "Preparar datos estructurados"}
      </h2>
      {!exceptionMode && (
        <>
          <p className="sx-structured-intro mt-1.5 text-sm leading-relaxed">{WORKSPACE_INTRO}</p>
          {/*
            Issue #92 R6: on narrow screens the long intro would push the active
            decision below the first viewport. The same text stays available here
            (native keyboard-operable disclosure) and the desktop paragraph above
            is unchanged.
          */}
          <details className="sx-structured-intro-compact mt-1.5 text-sm leading-relaxed">
            <summary
              className={`cursor-pointer select-none font-semibold text-primary-dark ${focusRing}`}
            >
              Cómo revisar columnas
            </summary>
            <p className="mt-1.5 text-neutral-800">{WORKSPACE_INTRO}</p>
          </details>
        </>
      )}

      {errorMessage !== null && (
        <p
          role="alert"
          className={`mt-3 max-w-3xl rounded border border-primary-dark bg-surface-light px-3 py-2 text-sm font-semibold text-primary-dark ${focusRing}`}
        >
          {localizeDomainErrorMessage(errorMessage)}
        </p>
      )}

      {configuration === null ? (
        sheetNames !== null && sheetNames.length > 0 ? (
          <SheetSelection
            key={sheetNames.join("|")}
            sheetNames={sheetNames}
            onSelectSheet={onSelectSheet}
          />
        ) : headerRow !== null && onSelectHeaderRow !== undefined ? (
          <HeaderRowSelection
            key={`${headerRow.sheetName}|${headerRow.candidateRowIndices.join(",")}|${headerRow.inspectedRowCount}`}
            headerRow={headerRow}
            onSelectHeaderRow={onSelectHeaderRow}
          />
        ) : errorMessage === null ? (
          <p
            role="status"
            className="mt-4 max-w-3xl rounded border border-primary bg-surface-light px-3 py-2 text-sm font-semibold text-neutral-800"
          >
            Leyendo el origen estructurado…
          </p>
        ) : null
      ) : clinicalExceptions ? (
        <div className="mt-3">
          <StructuredClinicalExceptions
            configuration={configuration}
            policyId={policyId}
            onTreatment={onExceptionTreatment}
            onBulkTreatment={onBulkExceptionTreatment}
            onOverrideClass={onOverrideClass}
            onOverrideAction={onOverrideAction}
            onSetDateRole={onSetDateRole}
            clinicalPreservation={clinicalPreservation}
            freeText={freeText}
            configurationSummary={
              <ConfigurationSummary
                configuration={configuration}
                exportReadiness={exportReadiness}
              />
            }
            identityPanel={
              <IdentityAndNumberingPanel
                configuration={configuration}
                onSelectPatientId={onSelectPatientId}
                outputOptions={outputOptions}
                identityBlockReasons={exportReadiness?.reasons}
                compact
              />
            }
            advancedPanel={
              <details className="sx-d026-advanced">
                <summary className={`cursor-pointer font-semibold text-primary-dark ${focusRing}`}>
                  Revisión avanzada
                </summary>
                <p className="sx-d026-hint">
                  Vista comparativa opcional para operaciones especiales. Puedes completar la
                  configuración desde los campos anteriores.
                </p>
                {configuration.columns.length > EXCEPTION_WORKSPACE_MIN_COLUMNS ? (
                  <StructuredExceptionWorkspace
                    policyId={policyId}
                    configuration={configuration}
                    onOverrideClass={onOverrideClass}
                    onOverrideAction={onOverrideAction}
                    onSetDateRole={onSetDateRole}
                    onApplyBulkActions={onApplyBulkActions}
                    onApplyBulkClasses={onApplyBulkClasses}
                    onUndoBulkClasses={onUndoBulkClasses}
                    exportReadiness={exportReadiness}
                  />
                ) : (
                  <ConfigurationView
                    policyId={policyId}
                    configuration={configuration}
                    onOverrideClass={onOverrideClass}
                    onOverrideAction={onOverrideAction}
                    onSelectPatientId={onSelectPatientId}
                    onSetDateRole={onSetDateRole}
                    exportReadiness={exportReadiness}
                    outputOptions={outputOptions}
                    hideSummaryAndIdentity
                  />
                )}
              </details>
            }
          />
        </div>
      ) : configuration.columns.length > EXCEPTION_WORKSPACE_MIN_COLUMNS ? (
        /*
         * D-025 C2.2: the wide exception-first surface. The canonical identity
         * panel is composed ONCE here and passed in as a node, so the child
         * never duplicates the patient-ID / prefix / visit authorities.
         */
        <StructuredExceptionWorkspace
          policyId={policyId}
          configuration={configuration}
          identityPanel={
            <IdentityAndNumberingPanel
              configuration={configuration}
              onSelectPatientId={onSelectPatientId}
              outputOptions={outputOptions}
            />
          }
          onOverrideClass={onOverrideClass}
          onOverrideAction={onOverrideAction}
          onSetDateRole={onSetDateRole}
          onApplyBulkActions={onApplyBulkActions}
          onApplyBulkClasses={onApplyBulkClasses}
          onUndoBulkClasses={onUndoBulkClasses}
          exportReadiness={exportReadiness}
        />
      ) : (
        <ConfigurationView
          policyId={policyId}
          configuration={configuration}
          onOverrideClass={onOverrideClass}
          onOverrideAction={onOverrideAction}
          onSelectPatientId={onSelectPatientId}
          onSetDateRole={onSetDateRole}
          exportReadiness={exportReadiness}
          outputOptions={outputOptions}
        />
      )}
    </section>
  );
}

/** Explicit header-row choice for the selected worksheet (REC-04 WU-A, D-022). */
function HeaderRowSelection(props: {
  headerRow: {
    readonly sheetName: string;
    readonly candidateRowIndices: readonly number[];
    readonly inspectedRowCount: number;
  };
  onSelectHeaderRow: (rowIndex: number) => void;
}): ReactElement {
  const { headerRow, onSelectHeaderRow } = props;
  const candidates = new Set(headerRow.candidateRowIndices);
  // Default to the first detected candidate (or row 1 when none qualified);
  // the human still confirms explicitly — nothing is assumed silently.
  const [selected, setSelected] = useState(headerRow.candidateRowIndices[0] ?? 0);
  return (
    <section
      aria-label="Selección de la fila de encabezado del libro"
      className="mt-4 max-w-3xl rounded border border-primary bg-surface-light p-3"
    >
      <h3 className="font-display text-base font-bold text-primary-dark">
        Selecciona la fila de encabezado
      </h3>
      <p className="mt-2 text-sm text-neutral-800">
        La hoja «{headerRow.sheetName}» no tiene una única fila de encabezado clara. Elige cuál de
        las filas inspeccionadas es el encabezado; las filas anteriores se omiten como notas
        explicativas, nunca como datos. La primera fila nunca se da por supuesta.
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSelectHeaderRow(selected);
        }}
      >
        <div>
          <label
            htmlFor="structured-header-row"
            className="block text-sm font-semibold text-neutral-800"
          >
            Fila de encabezado
          </label>
          <select
            id="structured-header-row"
            value={selected}
            onChange={(event) => setSelected(Number(event.target.value))}
            className={`mt-1 rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
          >
            {Array.from({ length: headerRow.inspectedRowCount }, (_, index) => (
              <option key={index} value={index}>
                {candidates.has(index)
                  ? `Fila ${index + 1} (candidata a encabezado)`
                  : `Fila ${index + 1}`}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className={`rounded bg-primary-dark px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] ${focusRing}`}
        >
          Usar la fila {selected + 1} como encabezado
        </button>
      </form>
    </section>
  );
}
/** Explicit worksheet choice for a multi-sheet workbook (SPEC §9). */
function SheetSelection(props: {
  sheetNames: readonly string[];
  onSelectSheet: (sheetName: string) => void;
}): ReactElement {
  const { sheetNames, onSelectSheet } = props;
  const [selected, setSelected] = useState(sheetNames[0] ?? "");
  return (
    <section
      aria-label="Selección de hoja del libro"
      className="mt-4 max-w-3xl rounded border border-primary bg-surface-light p-3"
    >
      <h3 className="font-display text-base font-bold text-primary-dark">Selecciona una hoja</h3>
      <p className="mt-2 text-sm text-neutral-800">
        Este libro tiene varias hojas. Elige la hoja que se va a clasificar; la primera hoja nunca
        se selecciona de forma silenciosa.
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (selected !== "") onSelectSheet(selected);
        }}
      >
        <div>
          <label
            htmlFor="structured-sheet"
            className="block text-sm font-semibold text-neutral-800"
          >
            Hoja
          </label>
          <select
            id="structured-sheet"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            className={`mt-1 rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
          >
            {sheetNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className={`rounded bg-primary-dark px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] ${focusRing}`}
        >
          Cargar hoja
        </button>
      </form>
    </section>
  );
}

/**
 * The comparative configuration view (issue #85): compact readiness facts,
 * the single patient-ID authority, the bounded output options, and the
 * dominant four-field comparison table with a contextual inspector.
 */
function ConfigurationView(props: {
  policyId?: PrivacyPolicyId;
  configuration: StructuredConfiguration;
  onOverrideClass: (columnIndex: number, columnClass: ColumnClass) => void;
  onOverrideAction?: (columnIndex: number, action: StructuredAction) => void;
  onSelectPatientId: (header: string | null) => void;
  onSetDateRole?: (columnIndex: number, role: StructuredDateRole) => void;
  exportReadiness: {
    readonly ready: boolean;
    readonly reasons: readonly string[];
    readonly pendingColumns?: number;
    readonly reviewIndices?: readonly number[];
    readonly pendingManualKeepIndices?: readonly number[];
  } | null;
  outputOptions: StructuredConfigureWorkspaceProps["outputOptions"];
  hideSummaryAndIdentity?: boolean;
}): ReactElement {
  const {
    configuration,
    onOverrideClass,
    onOverrideAction,
    onSelectPatientId,
    onSetDateRole,
    exportReadiness,
    outputOptions,
    hideSummaryAndIdentity = false,
    policyId,
  } = props;

  /**
   * Transient UI selection ONLY (issue #85): which column the inspector
   * shows. It never feeds classification, action, patient-ID or export
   * authority. `null` means "no explicit choice yet" and falls back to the
   * first unresolved column (or the first column when nothing is unresolved),
   * so the workspace opens on a useful first unresolved column. Any
   * inspector edit pins the selection, so the edited column stays visible
   * after the canonical rebuild.
   */
  const [selectedColumnIndex, setSelectedColumnIndex] = useState<number | null>(null);
  const pendingIndices = new Set(
    exportReadiness?.reviewIndices ?? [
      ...configuration.columnsRequiringReview,
      ...(exportReadiness?.pendingManualKeepIndices ?? []),
    ]
  );
  const fallbackColumn =
    configuration.columns.find((column) => pendingIndices.has(column.columnIndex)) ??
    configuration.columns[0] ??
    null;
  const effectiveSelectedIndex = selectedColumnIndex ?? fallbackColumn?.columnIndex ?? null;
  const selectedColumn =
    configuration.columns.find((column) => column.columnIndex === effectiveSelectedIndex) ?? null;

  /** Pin the selection to the edited column, then run the canonical callback. */
  const withSelection =
    <A extends unknown[]>(callback: ((columnIndex: number, ...args: A) => void) | undefined) =>
    (columnIndex: number, ...args: A): void => {
      setSelectedColumnIndex(columnIndex);
      callback?.(columnIndex, ...args);
    };
  const handleInspectorClass = withSelection(onOverrideClass);
  const handleInspectorAction = withSelection(onOverrideAction);
  const handleInspectorDateRole = withSelection(onSetDateRole);

  /**
   * Issue #92 R6: table-row selection and the next-pending control move
   * keyboard focus to the inspector heading (the same single inspector). The
   * ordinary first render never focuses anything, so nothing is stolen on
   * load; the counter guarantees the effect runs even when the selection does
   * not change.
   */
  const [focusRequest, setFocusRequest] = useState(0);
  const inspectorHeadingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    if (focusRequest === 0) return;
    inspectorHeadingRef.current?.focus();
  }, [focusRequest]);
  const selectColumnFromComparison = (columnIndex: number): void => {
    setSelectedColumnIndex(columnIndex);
    setFocusRequest((request) => request + 1);
  };

  return (
    <div className="sx-structured-configuration mt-3">
      {/*
        D-025 C2 approved composition: ONE grid parent, ONE DOM order — the
        factual summary band, the wide patient identity / numbering panel, the
        single contextual inspector and the four-field comparison table.
        Narrow CSS places the inspector immediately before the table; desktop
        CSS keeps table left and inspector right. Nothing is duplicated or
        re-derived and every callback stays the canonical one.
      */}
      <div className="sx-structured-grid sx-v3-structured-grid grid items-start gap-3 lg:grid-cols-[minmax(0,1.8fr)_minmax(280px,1fr)]">
        {!hideSummaryAndIdentity && (
          <ConfigurationSummary configuration={configuration} exportReadiness={exportReadiness} />
        )}
        {!hideSummaryAndIdentity && (
          <IdentityAndNumberingPanel
            configuration={configuration}
            onSelectPatientId={onSelectPatientId}
            outputOptions={outputOptions}
          />
        )}
        {selectedColumn !== null && (
          <ColumnInspector
            policyId={policyId}
            column={selectedColumn}
            isPatientId={
              configuration.patientId.status === "resolved" &&
              configuration.patientId.columnIndex === selectedColumn.columnIndex
            }
            isPending={pendingIndices.has(selectedColumn.columnIndex)}
            otherPendingIndices={[...pendingIndices].filter(
              (index) => index !== selectedColumn.columnIndex
            )}
            headingRef={inspectorHeadingRef}
            onSelectColumn={selectColumnFromComparison}
            onOverrideClass={handleInspectorClass}
            onOverrideAction={handleInspectorAction}
            onSetDateRole={handleInspectorDateRole}
          />
        )}
        <ColumnComparisonTable
          configuration={configuration}
          pendingIndices={pendingIndices}
          pendingManualKeepIndices={exportReadiness?.pendingManualKeepIndices}
          patientIdIndex={
            configuration.patientId.status === "resolved"
              ? configuration.patientId.columnIndex
              : null
          }
          selectedColumnIndex={selectedColumn?.columnIndex ?? null}
          onSelectColumn={selectColumnFromComparison}
        />
      </div>
    </div>
  );
}

/**
 * Factual summary: counts and the structured export gate (never a score).
 * Issue #85 composed-hierarchy correction (review finding 2): compacted into
 * the single header band — same facts, same `role="status"`/`role="alert"`
 * oracles, tighter layout.
 */
function ConfigurationSummary(props: {
  configuration: StructuredConfiguration;
  exportReadiness: {
    readonly ready: boolean;
    readonly reasons: readonly string[];
    readonly pendingColumns?: number;
    readonly reviewIndices?: readonly number[];
    readonly pendingManualKeepIndices?: readonly number[];
  } | null;
}): ReactElement {
  const { configuration, exportReadiness } = props;
  const pending = exportReadiness?.pendingColumns ?? configuration.columnsRequiringReview.length;
  const ready = exportReadiness === null ? configuration.exportReady : exportReadiness.ready;
  const reasons = exportReadiness === null ? [] : exportReadiness.reasons;
  return (
    <section
      aria-label="Resumen de la configuración estructurada"
      className="sx-structured-summary sx-v3-structured-summary min-w-0 px-3 py-2"
    >
      <h3 className="font-display text-sm font-bold text-primary-dark">
        Resumen de la configuración
      </h3>
      <dl
        role="status"
        aria-label="Datos de la configuración estructurada"
        className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-neutral-800"
      >
        <div className="flex gap-1">
          <dt className="font-semibold">Columnas:</dt>
          <dd> {configuration.columns.length}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="font-semibold">Columnas que requieren revisión:</dt>
          <dd> {pending}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="font-semibold">Exportación estructurada preparada:</dt>
          <dd> {ready ? "Sí" : "No"}</dd>
        </div>
      </dl>
      {reasons.length > 0 ? (
        <ul
          role="alert"
          aria-label="Motivos de bloqueo de la exportación estructurada"
          tabIndex={0}
          className={`mt-2 list-disc space-y-0.5 rounded border border-primary-dark bg-white px-3 py-2 pl-6 text-sm font-semibold text-primary-dark ${focusRing}`}
        >
          {reasons.map((reason, index) => (
            <li key={index}>{localizeStructuredBlockReason(reason)}</li>
          ))}
        </ul>
      ) : (
        !ready &&
        pending > 0 && (
          <p
            role="alert"
            className="mt-2 rounded border border-primary-dark bg-white px-3 py-2 text-sm font-semibold text-primary-dark"
          >
            {pending === 1
              ? "La exportación estructurada está bloqueada mientras 1 columna requiera revisión."
              : `La exportación estructurada está bloqueada mientras ${pending} columnas requieran revisión.`}{" "}
            Las columnas con clasificación desconocida nunca se conservan ni se exportan tal cual;
            elige una clase explícita para cada una.
          </p>
        )
      )}
    </section>
  );
}

/**
 * The single patient-ID authority (SPEC §6), shown exactly once. Issue #85
 * composed-hierarchy correction (review finding 2): compacted into the header
 * band beside the readiness facts — same selector (`patient-id-column`), same
 * callbacks, same status/alert notes.
 */
function PatientIdAuthority(props: {
  configuration: StructuredConfiguration;
  onSelectPatientId: (header: string | null) => void;
  compact?: boolean;
}): ReactElement {
  const { configuration, onSelectPatientId, compact = false } = props;
  const { patientId } = configuration;
  return (
    <div className="sx-v3-structured-step mt-3">
      {/*
        D-025 C2: the approved visible step label states the decision in plain
        language; the control keeps its previous accessible name so existing
        reviewer-facing regression oracles stay valid.
      */}
      {!compact && (
        <>
          <p className="sx-v3-structured-step-label">
            1 · Columna que identifica al paciente en el archivo original
          </p>
          <p className="mt-1 text-xs text-neutral-800">
            Exactamente una columna es la autoridad de identificación del paciente para este trabajo
            estructurado. Se elige aquí una sola vez; la tabla comparativa nunca re-declara ese
            significado.
          </p>
        </>
      )}
      <label
        htmlFor="patient-id-column"
        className="mt-2 block text-sm font-semibold text-neutral-800"
      >
        Columna de identificación del paciente
      </label>
      <select
        id="patient-id-column"
        value={configuration.selectedPatientIdColumn ?? ""}
        onChange={(event) =>
          onSelectPatientId(event.target.value === "" ? null : event.target.value)
        }
        className={`mt-1 w-full max-w-xs rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
      >
        <option value="">Sin seleccionar</option>
        {configuration.columns.map((column) => (
          <option key={column.columnIndex} value={column.header}>
            {column.header === "" ? "(columna sin nombre)" : column.header}
          </option>
        ))}
      </select>
      {patientId.status === "resolved" && !compact && (
        <p className="mt-1 text-xs text-neutral-800">
          <span className="font-semibold">Seleccionada:</span> {patientId.column}
        </p>
      )}
      {patientId.status === "not-selected" && (
        <p className="mt-1 text-xs text-neutral-800">
          {patientId.candidates.length > 0
            ? `Aún no hay columna seleccionada. Columnas detectadas como posibles identificadores de paciente: ${patientId.candidates.join(", ")}.`
            : "Aún no hay columna seleccionada y no se detectó ninguna columna parecida a un identificador de paciente. Elige una explícitamente."}
        </p>
      )}
      {patientId.status === "selection-error" && (
        <p role="alert" className="mt-1 text-xs font-semibold text-primary-dark">
          {patientId.message}
        </p>
      )}
    </div>
  );
}

/**
 * D-025 C2 approved wide panel: the single patient-ID authority (`patient-id.ts`),
 * the editable Study-ID prefix (`output-options.ts`) and the explicit
 * visit-numbering choice as three distinct decisions. Every value comes from
 * the canonical V4 authorities through the existing props/callbacks; this
 * panel never derives identity, grouping or export readiness.
 */
function IdentityAndNumberingPanel(props: {
  configuration: StructuredConfiguration;
  onSelectPatientId: (header: string | null) => void;
  outputOptions: StructuredConfigureWorkspaceProps["outputOptions"];
  /** Canonical export block reasons; only identity reasons are surfaced here. */
  identityBlockReasons?: readonly string[];
  compact?: boolean;
}): ReactElement {
  const {
    configuration,
    onSelectPatientId,
    outputOptions,
    identityBlockReasons,
    compact = false,
  } = props;
  const identityReasons = (identityBlockReasons ?? []).filter((reason) =>
    IDENTITY_BLOCK_REASON_PREFIXES.some((prefix) => reason.startsWith(prefix))
  );
  if (compact) {
    const invalid =
      outputOptions?.prefixInvalid != null || outputOptions?.prefixResolution?.status === "invalid";
    const prefix =
      outputOptions?.prefixResolution?.status === "valid"
        ? outputOptions.prefixResolution.prefix
        : DEFAULT_STUDY_ID_PREFIX;
    const selected = configuration.patientId.status === "resolved";
    const first = formatStudyId(1, prefix);
    const second = formatStudyId(2, prefix);
    return (
      <section aria-label="Autoridad de identificación del paciente" className="sx-d026-identity">
        <p className="sx-d026-eyebrow">1 · Identificación</p>
        <h2>¿Cómo quieres identificar a cada paciente?</h2>
        <p className="sx-d026-hint">Elige un único campo de origen para vincular sus registros.</p>
        <div className="sx-d026-identity-grid">
          <div>
            <div className="sx-d026-identity-fields">
              <PatientIdAuthority
                configuration={configuration}
                onSelectPatientId={onSelectPatientId}
                compact
              />
              {outputOptions && (
                <div>
                  <label htmlFor="structured-study-id-prefix">Prefijo personalizado</label>
                  <input
                    id="structured-study-id-prefix"
                    type="text"
                    value={outputOptions.prefix}
                    disabled={!selected}
                    aria-invalid={invalid}
                    onChange={(event) => outputOptions.onPrefixChange(event.target.value)}
                  />
                  <p className="sx-d026-hint">
                    Hasta 10 caracteres, letras y números. Empieza por una letra.
                  </p>
                  {invalid && (
                    <p role="alert">{outputOptions.prefixInvalid ?? "Prefijo no válido."}</p>
                  )}
                </div>
              )}
            </div>
            {identityReasons.length > 0 && (
              <div role="alert" className="sx-d026-flag sx-d026-identity-alert">
                <strong>Identidad sin resolver</strong>
                Mientras este aviso siga activo no se muestra un recuento de pacientes ni de filas
                vinculadas como válido, y el ejemplo de identificador es ficticio. Revisa el resumen
                de bloqueo antes de continuar.
                <ul>
                  {identityReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}
            {outputOptions && (
              <>
                <label className="sx-d026-visit" htmlFor="structured-visit-number">
                  <input
                    id="structured-visit-number"
                    type="checkbox"
                    checked={outputOptions.addVisitNumber}
                    disabled={!outputOptions.visitAvailable}
                    onChange={(event) => outputOptions.onToggleVisitNumber(event.target.checked)}
                  />
                  Añadir columna Visita_Num
                </label>
                <p className="sx-d026-hint">
                  Añade una columna independiente del código del paciente. Cuenta las ocurrencias en
                  el orden de las filas; no indica orden cronológico. Si ya dispones de una fecha
                  asistencial o número de visita, puedes conservar esa referencia y desmarcar esta
                  opción.
                </p>
              </>
            )}
          </div>
          <div
            className="sx-d026-identity-example"
            role="group"
            aria-label="Ejemplo del formato de identificación (ficticio)"
          >
            <strong>Ejemplo del identificador resultante</strong>
            {!selected ? (
              <p className="sx-d026-hint">Selecciona el campo de origen.</p>
            ) : invalid ? (
              <p role="status">Corrige el prefijo para ver el ejemplo.</p>
            ) : (
              <>
                <p className="sx-d026-hint">
                  Ejemplo ficticio: un código por paciente en todas sus visitas.
                </p>
                <table
                  className="mt-2 w-full table-fixed text-left text-xs"
                  aria-label="Ejemplo de columnas resultantes"
                >
                  <thead>
                    <tr>
                      <th scope="col" className="border-b border-primary/30 p-2">
                        ID_ESTUDIO
                      </th>
                      {outputOptions?.addVisitNumber && (
                        <th scope="col" className="border-b border-primary/30 p-2">
                          Visita_Num
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {[first, first, second].map((id, index) => (
                      <tr key={index}>
                        <td className="border-b border-primary/20 p-2 break-all">
                          <code>{id}</code>
                        </td>
                        {outputOptions?.addVisitNumber && (
                          <td className="border-b border-primary/20 p-2">{index === 1 ? 2 : 1}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {outputOptions && identityReasons.length === 0 && (
              <p className="sx-d026-hint">
                {outputOptions.summary.rowCount} filas
                {outputOptions.summary.patient
                  ? ` · ${outputOptions.summary.patient.uniquePatients} pacientes · ${outputOptions.summary.patient.linkedRows} filas vinculadas`
                  : ""}
              </p>
            )}
          </div>
        </div>
      </section>
    );
  }
  return (
    <section
      aria-label="Autoridad de identificación del paciente"
      className={`sx-structured-patient sx-v3-structured-identity min-w-0 px-3 py-2 ${
        compact ? "sx-d026-identity" : ""
      }`}
    >
      {!compact && (
        <>
          <h3 className="sx-v3-structured-panel-title font-display font-bold text-primary-dark">
            {outputOptions !== null && outputOptions !== undefined
              ? "Identificación del paciente y numeración de visitas"
              : "Identificación del paciente"}
          </h3>
          <p className="mt-1 text-sm text-neutral-800">
            Son decisiones distintas: qué columna vincula los registros, cómo se llamará el
            identificador de estudio generado y si se numeran las filas de cada paciente.
          </p>
        </>
      )}
      <PatientIdAuthority
        configuration={configuration}
        onSelectPatientId={onSelectPatientId}
        compact={compact}
      />
      {outputOptions !== null && outputOptions !== undefined && (
        <OutputOptionsSection outputOptions={outputOptions} compact={compact} />
      )}
    </section>
  );
}

/**
 * Bounded structured output options (REC-04 WU-B, D-022): prefix + visit numbering + facts.
 * D-025 C2: rendered once inside the visible patient identity panel. All
 * values and changes remain owned by the existing job-scoped V4 bridge.
 */
function OutputOptionsSection(props: {
  outputOptions: NonNullable<StructuredConfigureWorkspaceProps["outputOptions"]>;
  compact?: boolean;
}): ReactElement {
  const { outputOptions, compact = false } = props;
  const { summary } = outputOptions;
  /**
   * Synthetic format legend only (D-025 C2): the prefix is the canonical V4
   * resolution (heritage default when unresolved); the sequence numbers are
   * fixed presentation placeholders. Patient or cell values are never read.
   */
  const prefixIsInvalid =
    outputOptions.prefixInvalid !== null || outputOptions.prefixResolution?.status === "invalid";
  // Never suggest that an invalid value was silently replaced with PAC.
  const examplePrefix = prefixIsInvalid
    ? null
    : outputOptions.prefixResolution?.status === "valid"
      ? outputOptions.prefixResolution.prefix
      : DEFAULT_STUDY_ID_PREFIX;
  const firstStudyId = examplePrefix === null ? null : formatStudyId(1, examplePrefix);
  const secondStudyId = examplePrefix === null ? null : formatStudyId(2, examplePrefix);
  return (
    <div className={`sx-v3-structured-options mt-3 ${compact ? "sx-d026-options" : ""}`}>
      <p className="text-sm text-neutral-800">
        Cómo se formatean los ID de estudio generados. Cambiar estas opciones nunca cambia la
        agrupación de pacientes ni la secuencia de los registros; solo el texto del identificador
        generado.
      </p>
      <div className="sx-v3-structured-option-grid mt-3">
        <section
          className="sx-v3-structured-option-card"
          aria-labelledby="structured-study-id-heading"
        >
          <h4
            id="structured-study-id-heading"
            className="sx-v3-structured-card-title font-display font-bold text-primary-dark"
          >
            2 · Identificador de estudio
          </h4>
          <p className="mt-1 text-xs text-neutral-800">
            Sustituye al identificador original en la salida Safe. Una misma persona mantiene su ID
            dentro de este archivo.
          </p>
          <label
            htmlFor="structured-study-id-prefix"
            className="mt-2 block text-sm font-semibold text-neutral-800"
          >
            Prefijo de ID de estudio
          </label>
          <input
            id="structured-study-id-prefix"
            type="text"
            value={outputOptions.prefix}
            onChange={(event) => outputOptions.onPrefixChange(event.target.value)}
            aria-describedby={
              outputOptions.prefixInvalid !== null
                ? "structured-study-id-prefix-invalid"
                : undefined
            }
            aria-invalid={outputOptions.prefixInvalid !== null}
            className={`mt-1 w-full max-w-sm rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
          />
          <p className="mt-1 text-xs text-neutral-700">
            En blanco usa el valor predeterminado PAC. En caso contrario, letras y dígitos,
            empezando por una letra, hasta 10 caracteres (por ejemplo, HS1 da HS1_001, HS1_002, …).
          </p>
          {outputOptions.prefixInvalid !== null && (
            <p
              role="alert"
              aria-label="Prefijo de ID de estudio no válido"
              id="structured-study-id-prefix-invalid"
              className="mt-2 rounded border border-primary-dark bg-white px-3 py-2 text-sm font-semibold text-primary-dark"
            >
              {outputOptions.prefixInvalid}
            </p>
          )}
          <p className="sx-v3-structured-example mt-2 text-xs text-neutral-800" role="status">
            {firstStudyId === null ? (
              "Ejemplo no disponible: corrige el prefijo del ID de estudio."
            ) : (
              <>
                Ejemplo del formato, ficticio y no calculado de tus datos:{" "}
                <code>{firstStudyId}</code>.
              </>
            )}
          </p>
        </section>
        <section className="sx-v3-structured-option-card">
          <h4 className="sx-v3-structured-card-title font-display font-bold text-primary-dark">
            3 · Numeración de visitas
          </h4>
          <label
            htmlFor="structured-visit-number"
            className="mt-2 flex cursor-pointer items-start gap-2 text-sm font-semibold text-neutral-800"
          >
            <input
              id="structured-visit-number"
              type="checkbox"
              checked={outputOptions.addVisitNumber}
              disabled={!outputOptions.visitAvailable}
              onChange={(event) => outputOptions.onToggleVisitNumber(event.target.checked)}
              className={`mt-0.5 ${focusRing}`}
            />
            Numeración de visitas (Visita_Num)
          </label>
          <p className="mt-1 text-xs text-neutral-700">
            {outputOptions.visitAvailable
              ? "Añade la columna numérica Visita_Num: 1, 2, 3… por cada paciente según el orden de las filas de entrada. No presupone que las consultas estén ordenadas por fecha."
              : "Disponible cuando se selecciona una columna de identificación de paciente."}
          </p>
        </section>
      </div>
      <div
        role="group"
        aria-label="Ejemplo del formato de identificación (ficticio)"
        className="sx-v3-structured-legend mt-3"
      >
        <p className="text-xs font-semibold text-primary-dark">
          Así se verían las filas de un archivo de ejemplo
        </p>
        <p className="mt-1 text-xs text-neutral-800">
          Un mismo paciente conserva su ID; el contador vuelve a empezar para otro. Es una leyenda
          de formato ficticia: no se calcula con datos clínicos.
        </p>
        <div className="sx-v3-structured-example-items">
          {firstStudyId === null || secondStudyId === null ? (
            <p role="status">Ejemplo no disponible hasta corregir el prefijo del ID de estudio.</p>
          ) : outputOptions.addVisitNumber ? (
            <>
              <code>{firstStudyId} · Visita 1</code>
              <code>{firstStudyId} · Visita 2</code>
              <code>{secondStudyId} · Visita 1</code>
            </>
          ) : (
            <>
              <code>{firstStudyId}</code>
              <code>{secondStudyId}</code>
            </>
          )}
        </div>
      </div>
      <div className="sx-v3-structured-facts mt-3 rounded border border-neutral-300 bg-white p-2">
        <h4 className="text-xs font-bold text-primary-dark">Datos de salida estructurada</h4>
        <dl
          role="status"
          aria-label="Datos de salida estructurada"
          className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-neutral-800"
        >
          <dt className="font-semibold">Filas de datos:</dt>
          <dd>{summary.rowCount}</dd>
          {summary.patient !== null ? (
            <>
              <dt className="font-semibold">Pacientes:</dt>
              <dd>{summary.patient.uniquePatients}</dd>
              <dt className="font-semibold">Filas vinculadas:</dt>
              <dd>{summary.patient.linkedRows}</dd>
              <dt className="font-semibold">Media de filas vinculadas por paciente:</dt>
              <dd>{summary.patient.averageLinkedRowsPerPatient}</dd>
            </>
          ) : (
            <>
              <dt className="font-semibold">Pacientes:</dt>
              <dd>no disponible sin una columna de identificación de paciente seleccionada</dd>
            </>
          )}
        </dl>
      </div>
    </div>
  );
}

/**
 * The dominant four-field comparison table (issue #85): every column in
 * source order, row identity = original `columnIndex`, all four factual
 * fields always visible, text markers instead of color-only semantics.
 */
function ColumnComparisonTable(props: {
  configuration: StructuredConfiguration;
  pendingIndices: ReadonlySet<number>;
  pendingManualKeepIndices?: readonly number[];
  patientIdIndex: number | null;
  selectedColumnIndex: number | null;
  onSelectColumn: (columnIndex: number) => void;
}): ReactElement {
  const { configuration, patientIdIndex, selectedColumnIndex, onSelectColumn } = props;
  /**
   * Issue #92 R6: presentation-only row filter. It reads the canonical
   * pending set and the canonical row list; it never marks a row, changes a
   * class/action, the patient-ID authority, a block reason or the output. The
   * full list is always one button away.
   */
  const [filter, setFilter] = useState<"all" | "pending">("all");
  const pendingIndices = props.pendingIndices;
  const visibleColumns =
    filter === "pending"
      ? configuration.columns.filter((column) => pendingIndices.has(column.columnIndex))
      : configuration.columns;
  return (
    <section className="sx-structured-table sx-v3-structured-table min-w-0 rounded border border-primary bg-surface-light px-3 py-2">
      <h3 className="font-display text-base font-bold text-primary-dark">
        Comparativa de columnas
      </h3>
      <div
        role="group"
        aria-label="Filtro de la comparativa de columnas"
        className="sx-structured-filter mt-2"
      >
        <button
          type="button"
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
          className={focusRing}
        >
          Todas ({configuration.columns.length})
        </button>
        <button
          type="button"
          aria-pressed={filter === "pending"}
          onClick={() => setFilter("pending")}
          className={focusRing}
        >
          Pendientes ({pendingIndices.size})
        </button>
      </div>
      {/*
        Explicitly labeled, keyboard-focusable scrollable region (issue #85
        375 px contract): the table may scroll horizontally INSIDE this region
        on narrow screens; the page itself never overflows horizontally.
      */}
      <div
        role="region"
        aria-label="Tabla comparativa de columnas (desplazable en pantallas estrechas)"
        tabIndex={0}
        className={`mt-2 overflow-x-auto ${focusRing}`}
      >
        <table
          aria-label="Lista de clasificación de columnas"
          className="w-full min-w-[36rem] border-collapse text-sm"
        >
          <thead>
            <tr>
              <th
                scope="col"
                className="border-b border-primary-dark px-2 py-2 text-left text-xs font-bold uppercase tracking-wide text-primary-dark"
              >
                Columna
              </th>
              <th
                scope="col"
                className="border-b border-primary-dark px-2 py-2 text-left text-xs font-bold uppercase tracking-wide text-primary-dark"
              >
                Clasificación vigente
              </th>
              <th
                scope="col"
                className="border-b border-primary-dark px-2 py-2 text-left text-xs font-bold uppercase tracking-wide text-primary-dark"
              >
                Tratamiento efectivo
              </th>
              <th
                scope="col"
                className="border-b border-primary-dark px-2 py-2 text-left text-xs font-bold uppercase tracking-wide text-primary-dark"
              >
                Estado / acción pendiente
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleColumns.map((column) => (
              <ComparisonRow
                key={column.columnIndex}
                column={column}
                isPending={pendingIndices.has(column.columnIndex)}
                manualKeepPending={
                  props.pendingManualKeepIndices?.includes(column.columnIndex) ?? false
                }
                isPatientId={patientIdIndex === column.columnIndex}
                isSelected={selectedColumnIndex === column.columnIndex}
                onSelect={onSelectColumn}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** One comparative row: the four approved factual fields, no editing controls. */
function ComparisonRow(props: {
  column: StructuredColumnState;
  isPending: boolean;
  manualKeepPending?: boolean;
  isPatientId: boolean;
  isSelected: boolean;
  onSelect: (columnIndex: number) => void;
}): ReactElement {
  const { column, isPatientId, isSelected, onSelect } = props;
  const columnName = column.header === "" ? "(columna sin nombre)" : column.header;
  const cellClass = "border-t border-primary/40 px-2 py-2 align-top";
  return (
    <tr className={isSelected ? "bg-white" : undefined}>
      <td className={cellClass}>
        {/*
          Row selection is a real button with `aria-pressed` (keyboard
          operable, state conveyed to assistive technology). The source-order
          ordinal keeps duplicate/blank headers distinguishable; the button's
          accessible name stays exactly the column header.
        */}
        <span className="mr-1 text-xs font-normal text-neutral-500">{column.columnIndex + 1}.</span>
        <button
          type="button"
          aria-pressed={isSelected}
          onClick={() => onSelect(column.columnIndex)}
          className={`rounded text-left font-semibold text-primary-dark hover:underline ${focusRing}`}
        >
          {columnName}
        </button>
        {isPatientId && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">{PATIENT_ID_MARKER}</p>
        )}
      </td>
      <td className={cellClass}>
        {CLASS_LABELS[column.effectiveClass]}
        {column.overridden && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">{OVERRIDDEN_MARKER}</p>
        )}
      </td>
      <td className={cellClass}>
        {column.effectiveAction === "keep" && column.requiresReview
          ? "Conservar · requiere revisión local"
          : ACTION_LABELS[column.effectiveAction]}
        {column.actionSource === "explicit" && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">{EXPLICIT_ACTION_MARKER}</p>
        )}
        {column.actionSource === "proposed" &&
          column.effectiveAction === "pseudonymize" &&
          column.effectiveClass === "quasi-identifier" && (
            <p className="mt-1 text-xs font-semibold text-primary-dark">{PROPOSED_ACTION_MARKER}</p>
          )}
        {column.actionLocked && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">{LOCKED_ACTION_MARKER}</p>
        )}
        {/*
          The explicit date role stays visible in the comparison where it is
          relevant (never inferred, never color-only).
        */}
        {column.dateRole !== "none" && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">
            {DATE_ROLE_LABELS[column.dateRole]}
          </p>
        )}
      </td>
      {/*
        Pending state as text. "Review required" is the canonical fail-closed
        marker; "Sin pendientes" is a factual per-row statement and never an
        output-ready claim (readiness stays with the global gate facts).
      */}
      <td className={`${cellClass} font-semibold`}>
        {props.manualKeepPending ? (
          <span className="text-primary-dark">Por confirmar conservación</span>
        ) : props.isPending ? (
          <span className="text-primary-dark">Requiere revisión</span>
        ) : (
          <span className="text-neutral-800">{ROW_SETTLED_LABEL}</span>
        )}
      </td>
    </tr>
  );
}

/**
 * The contextual inspector (issue #85): ONLY the selected column's editing
 * surface, alongside the table at desktop width and stacked below it on
 * narrow screens. It renders the same bounded controls the former per-column
 * cards offered — the canonical callbacks stay the only write path.
 */
function ColumnInspector(props: {
  policyId?: PrivacyPolicyId;
  column: StructuredColumnState;
  isPatientId: boolean;
  isPending: boolean;
  otherPendingIndices: readonly number[];
  /** Issue #92 R6: programmatic focus target after table/next-pending selection. */
  headingRef?: React.Ref<HTMLHeadingElement>;
  onSelectColumn: (columnIndex: number) => void;
  onOverrideClass: (columnIndex: number, columnClass: ColumnClass) => void;
  onOverrideAction?: (columnIndex: number, action: StructuredAction) => void;
  onSetDateRole?: (columnIndex: number, role: StructuredDateRole) => void;
}): ReactElement {
  const {
    column,
    policyId,
    isPatientId,
    isPending,
    otherPendingIndices,
    headingRef,
    onSelectColumn,
    onOverrideClass,
    onOverrideAction,
    onSetDateRole,
  } = props;
  const selectId = `structured-class-${column.columnIndex}`;
  const actionSelectId = `structured-action-${column.columnIndex}`;
  const dateRoleSelectId = `structured-date-role-${column.columnIndex}`;
  const columnName = column.header === "" ? "(columna sin nombre)" : column.header;
  return (
    <aside
      aria-label="Inspector de columna"
      className="sx-structured-inspector sx-v3-structured-inspector rounded border border-primary bg-surface-light p-3 lg:sticky lg:top-4"
    >
      <h3
        ref={headingRef}
        tabIndex={-1}
        className={`font-display text-base font-bold text-primary-dark ${focusRing}`}
      >
        {columnName}
      </h3>
      {isPatientId && (
        <p className="mt-1 text-xs font-semibold text-primary-dark">{PATIENT_ID_MARKER}</p>
      )}

      {/*
        Outcome F (issue #85 keeps it): authority facts stay immediately
        visible in the inspector — effective classification (with its
        reviewer-override marker), the effective productive Action (with its
        source), the current date role and the patient-ID note are never
        behind a disclosure, so a safety fact can never be hidden as a
        false-ready state.
      */}
      <dl className="mt-2 space-y-1 text-sm text-neutral-800">
        <div className="flex flex-wrap gap-2">
          <dt className="font-semibold">Clasificación:</dt>
          <dd>
            {CLASS_LABELS[column.effectiveClass]}
            {column.overridden ? ` (${OVERRIDDEN_MARKER})` : ""}
          </dd>
        </div>
        <div className="flex flex-wrap gap-2">
          <dt className="font-semibold">Tratamiento efectivo:</dt>
          <dd>
            {column.effectiveAction === "keep" && column.requiresReview
              ? "Conservar · requiere revisión local"
              : ACTION_LABELS[column.effectiveAction]}
            {column.actionSource === "explicit" ? ` (${EXPLICIT_ACTION_MARKER})` : ""}
            {column.actionSource === "proposed" &&
            column.effectiveAction === "pseudonymize" &&
            column.effectiveClass === "quasi-identifier"
              ? ` (${PROPOSED_ACTION_MARKER})`
              : ""}
            {column.actionLocked ? ` (${LOCKED_ACTION_MARKER})` : ""}
          </dd>
        </div>
        <div className="flex flex-wrap gap-2">
          <dt className="font-semibold">Rol de fecha:</dt>
          <dd>{DATE_ROLE_LABELS[column.dateRole]}</dd>
        </div>
        {isPatientId && (
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold">ID de paciente:</dt>
            <dd>Esta columna es la única autoridad de identificación del paciente.</dd>
          </div>
        )}
      </dl>

      {column.effectiveAction === "keep" && column.requiresReview && (
        <p className="mt-3 text-sm font-semibold text-primary-dark">
          Conservar sin revisar no autoriza la salida. Elige «Revisar el texto de las celdas» en los
          tratamientos disponibles o vuelve a los campos detectados para comprobar localmente el
          contenido clínico.
        </p>
      )}
      <label htmlFor={selectId} className="mt-3 block text-sm font-semibold text-neutral-800">
        Clasificación del revisor para {columnName}
      </label>
      <select
        id={selectId}
        value={column.effectiveClass}
        onChange={(event) => onOverrideClass(column.columnIndex, event.target.value as ColumnClass)}
        className={`mt-1 w-full rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
      >
        {STRUCTURED_COLUMN_CLASSES.map((columnClass) => (
          <option key={columnClass} value={columnClass}>
            {CLASS_LABELS[columnClass]}
          </option>
        ))}
      </select>

      {onSetDateRole !== undefined && !isPatientId && (
        <>
          <label
            htmlFor={dateRoleSelectId}
            className="mt-3 block text-sm font-semibold text-neutral-800"
          >
            Rol de fecha para {columnName}
          </label>
          <select
            id={dateRoleSelectId}
            value={column.dateRole}
            onChange={(event) =>
              onSetDateRole(column.columnIndex, event.target.value as StructuredDateRole)
            }
            className={`mt-1 w-full rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
          >
            {STRUCTURED_DATE_ROLES.map((role) => (
              <option key={role} value={role}>
                {DATE_ROLE_LABELS[role]}
              </option>
            ))}
          </select>
        </>
      )}

      {/*
        REC-03 WU-B (D-021): the bounded Action control. Locked stronger
        authorities render as derived text (no contradicting choice is
        offered); a non-date, non-patient-ID quasi-identifier offers exactly
        its bounded choices; every other column renders its derived Action as
        text, with Unknown guidance pointing at class resolution (Unknown can
        never become Keep directly).
      */}
      {onOverrideAction !== undefined &&
        !column.actionLocked &&
        column.allowedActions.length > 1 && (
          <>
            <label
              htmlFor={actionSelectId}
              className="mt-3 block text-sm font-semibold text-neutral-800"
            >
              Acción del revisor para {columnName}
            </label>
            <select
              id={actionSelectId}
              value={column.effectiveAction}
              onChange={(event) =>
                onOverrideAction(column.columnIndex, event.target.value as StructuredAction)
              }
              className={`mt-1 w-full rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
            >
              {column.allowedActions.map((action) => (
                <option
                  key={action}
                  value={action}
                  disabled={!ageBandActionAllowed(action, policyId)}
                >
                  {ACTION_LABELS[action]}
                  {action === "keep" && column.requiresReview ? " · requiere revisión local" : ""}
                  {!ageBandActionAllowed(action, policyId) ? " · No permitido por la política" : ""}
                </option>
              ))}
            </select>
          </>
        )}
      {column.actionLocked && (
        <p className="mt-3 text-sm text-neutral-800">
          <span className="font-semibold">Acción bloqueada:</span>{" "}
          {isPatientId
            ? "la autoridad de identificación del paciente deriva ID de estudio; no se puede seleccionar otra acción."
            : "el rol de fecha explícito deriva la política de fechas; no se puede seleccionar otra acción."}
        </p>
      )}
      {onOverrideAction !== undefined &&
        !column.actionLocked &&
        column.effectiveClass === "unknown" &&
        (column.allowedActions.includes("process-as-text") ? (
          <p className="mt-3 text-sm text-neutral-800">
            Las columnas con clasificación desconocida no se pueden conservar directamente. Cambia
            la clasificación de arriba, o dirige esta columna de texto por el motor de texto con
            «Revisar el texto de las celdas».
          </p>
        ) : (
          <p className="mt-3 text-sm text-neutral-800">
            Las columnas con clasificación desconocida no pueden recibir una acción productiva
            directamente. Cambia la clasificación de arriba para resolver esta columna.
          </p>
        ))}

      {/*
        Secondary evidence is grouped behind a native <details> disclosure to
        cut all-at-once density. `<summary>` is a real keyboard control with a
        visible focus ring; nothing safety-relevant is only here. Issue #92 R6
        keeps it AFTER the decision controls (approved mobile order) so the
        class selector is not pushed below the first narrow viewport.
      */}
      <details className="mt-2 rounded border border-neutral-300 bg-white p-2">
        <summary
          className={`cursor-pointer rounded text-sm font-semibold text-primary-dark ${focusRing}`}
        >
          Evidencia y detalles detectados de {columnName}
        </summary>
        <dl className="mt-2 space-y-1 text-sm text-neutral-800">
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold">Clase detectada:</dt>
            <dd>{CLASS_LABELS[column.detectedClass]}</dd>
          </div>
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold">Acción propuesta:</dt>
            <dd>{PROPOSAL_LABELS[column.proposedAction]}</dd>
          </div>
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold">Tipo inferido:</dt>
            <dd>{TYPE_LABELS[column.inferredType]}</dd>
          </div>
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold">Confianza:</dt>
            <dd>{Math.round(column.confidence * 100)}%</dd>
          </div>
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold">Valores no vacíos:</dt>
            <dd>{column.nonEmptyCount}</dd>
          </div>
        </dl>

        <div className="mt-2">
          <h4 className="text-xs font-bold text-primary-dark">Evidencia</h4>
          <ul
            aria-label={`Evidencia de la columna ${columnName}`}
            className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-neutral-700"
          >
            {column.evidence.map((item, index) => (
              <li key={index}>{localizeStructuredEvidence(item)}</li>
            ))}
          </ul>
        </div>

        {onSetDateRole !== undefined && (
          <p className="mt-2 text-xs text-neutral-700">
            Solo significado temporal; nunca cambia la clasificación y nunca se infiere.
          </p>
        )}
      </details>

      {/*
        D-025 C2 approved help accordions. They are presentation-only
        definitions: allowed choices still come from `configuration.ts`, and
        these disclosures never add an `option` or a derived Action to any
        select. They stay AFTER the evidence disclosure so the canonical
        secondary-evidence detail remains the inspector's first disclosure.
      */}
      <details className="sx-v3-structured-help mt-2 rounded border border-neutral-300 bg-white p-2">
        <summary
          className={`cursor-pointer rounded text-sm font-semibold text-primary-dark ${focusRing}`}
        >
          ¿Qué significa cada clasificación?
        </summary>
        <dl className="mt-2 space-y-1 text-xs text-neutral-800">
          <div>
            <dt className="font-semibold">Identificador</dt>
            <dd>
              Permite reconocer directamente a la persona, como un nombre o un número de historia.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Cuasi-identificador</dt>
            <dd>
              Puede contribuir a identificar al combinarse con otros datos: fecha de nacimiento,
              localidad o código postal, según el contexto.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Sensible</dt>
            <dd>
              Información clínica o especialmente delicada: diagnóstico, tratamiento o resultado.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">No sensible</dt>
            <dd>
              Dato que, en este contexto, no identifica ni revela información sensible. No significa
              conservar automáticamente.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Desconocido</dt>
            <dd>
              No hay evidencia suficiente: exige una decisión y bloquea una salida supuestamente
              preparada.
            </dd>
          </div>
        </dl>
      </details>
      <details className="sx-v3-structured-help mt-2 rounded border border-neutral-300 bg-white p-2">
        <summary
          className={`cursor-pointer rounded text-sm font-semibold text-primary-dark ${focusRing}`}
        >
          ¿Qué hace cada tratamiento?
        </summary>
        <dl className="mt-2 space-y-1 text-xs text-neutral-800">
          <div>
            <dt className="font-semibold">Eliminar</dt>
            <dd>Suprime el campo de la salida compartible.</dd>
          </div>
          <div>
            <dt className="font-semibold">Seudonimizar</dt>
            <dd>
              Transforma o sustituye el contenido según reglas definidas. No equivale por sí solo a
              anonimizar.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Conservar</dt>
            <dd>
              Mantiene el valor original; requiere estar permitido por la clasificación y la
              política del trabajo.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Revisar el texto de las celdas</dt>
            <dd>
              Para columnas con comentarios u observaciones escritos libremente: pueden incluir
              nombres o fechas dentro del texto y esas celdas necesitan revisión explícita antes de
              generar la salida Safe. No significa conservar el texto sin comprobarlo.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Requiere revisión</dt>
            <dd>No se ha autorizado aún un tratamiento; mantiene bloqueada la salida.</dd>
          </div>
          <div>
            <dt className="font-semibold">ID de estudio y política de fechas</dt>
            <dd>
              Son tratamientos derivados de la columna de paciente o del rol de fecha explícito: se
              muestran como dato bloqueado y nunca como opción editable.
            </dd>
          </div>
        </dl>
      </details>

      {/*
        Resolution acknowledgment + reachable next action (issue #85): when
        the inspected column drops out of the pending set, the inspector says
        so factually and offers the next unresolved column WITHOUT auto-
        acceptance and without ever claiming output readiness from that fact.
      */}
      {otherPendingIndices.length > 0 && (
        <div className={isPending ? "mt-3" : "mt-3 rounded border border-primary/40 bg-white p-2"}>
          {!isPending && (
            <p role="status" className="text-sm font-semibold text-neutral-800">
              Esta columna ya no tiene pendientes.
            </p>
          )}
          {/*
            Issue #92 R6: the next pending column stays reachable even while
            THIS column is still pending. It only moves the single inspector
            selection; it never accepts, classifies or resolves anything.
          */}
          <button
            type="button"
            onClick={() => onSelectColumn(otherPendingIndices[0])}
            className={`rounded border border-primary-dark px-3 py-1.5 text-sm font-semibold text-primary-dark hover:bg-surface-dark hover:text-white ${
              isPending ? "mt-0" : "mt-2"
            } ${focusRing}`}
          >
            Ir a la siguiente columna pendiente
          </button>
        </div>
      )}
    </aside>
  );
}
