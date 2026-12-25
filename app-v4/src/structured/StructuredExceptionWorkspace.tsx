import { ageBandActionAllowed } from "./age-band.d026";
import type { PrivacyPolicyId } from "../domain/job";
/**
 * D-025 C2.2 exception-first structured workspace (approved design
 * `docs/design/propuestas/estructurados-c22-excepciones`, criteria
 * `CRITERIOS_C22.md`).
 *
 * This is the main React surface for wide structured files (hundreds of
 * columns): it shows the few columns that carry a real V4 classification fact
 * or a conservative presentation signal (date / free-comment headers) first,
 * pages the full list by 50 columns, and lets the reviewer apply ONE
 * productive V4 Action to an explicit multi-selection. It never reimplements
 * the V4 matrix, never invents a "confirmed" flag and never treats the
 * remaining columns as safe:
 *
 *  - classification, effective Action, allowed Actions, lock state and the
 *    export gate all come from the frozen `StructuredConfiguration`;
 *  - a bulk write is all-or-nothing through `applyStructuredBulkActions`;
 *    locked (patient-ID / explicit date role) and incompatible columns block
 *    the whole batch instead of being applied partially;
 *  - `unknown` stays `review-required` (`UNKNOWN is not KEEP`); the surface
 *    never offers `keep` as a bulk treatment;
 *  - cell samples are read locally from `configuration.grid` and stay hidden
 *    behind an explicit reveal: at most 20 rows are in the DOM per page, and
 *    only the reveal boolean and the sample page are held in state — no
 *    network, console, storage, copy, download, image or logging path exists;
 *  - the single patient identity + Study-ID prefix + visit numbering panel is
 *    composed ONCE from the existing canonical authorities (passed in as a
 *    node by the parent) and is never duplicated here.
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import {
  STRUCTURED_COLUMN_CLASSES,
  type ColumnClass,
  type StructuredAction,
  type StructuredBulkAction,
  type StructuredBulkClassUndoEntry,
  type StructuredColumnState,
  type StructuredConfiguration,
  type StructuredDateRole,
} from "./configuration";
import { StructuredGroupReview } from "./StructuredGroupReview.c23";
import { localizeStructuredBlockReason, localizeStructuredEvidence } from "./reason-labels";

/** Columns shown per table page (approved C2.2 contract). */
const COLUMN_PAGE_SIZE = 50;
/** Cell samples shown per preview page (approved C2.2 contract). */
const SAMPLE_PAGE_SIZE = 20;

const focusRing =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

/** Visible class labels (classification is never conveyed by color alone). */
const CLASS_LABELS: Record<ColumnClass, string> = {
  identifier: "Identificador",
  "quasi-identifier": "Cuasi-identificador",
  sensitive: "Sensible",
  insensitive: "No sensible",
  unknown: "Desconocido",
};

/** Visible effective-Action labels. */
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

const DATE_ROLE_LABELS: Record<StructuredDateRole, string> = {
  none: "Ninguno",
  visit: "Fecha de visita",
  birth: "Fecha de nacimiento",
};

/** Productive Actions a bulk write may offer (never `keep`). */
const BULK_OPTIONS: readonly { readonly value: StructuredBulkAction; readonly label: string }[] = [
  { value: "remove", label: "Eliminar" },
  { value: "pseudonymize", label: "Seudonimizar" },
  { value: "process-as-text", label: "Revisar el texto de las celdas" },
];

/**
 * Presentation-only conservative signals. They only decide what to LOOK at
 * first; they never classify a column, never change its Action and never
 * assert that the rest are safe.
 */
const DATE_SIGNAL = /(fecha|date|nacim|visita|consulta|ingreso|alta)/i;
const COMMENT_SIGNAL = /(observ|coment|nota|descrip|texto|libre|motivo)/i;

function columnName(column: StructuredColumnState): string {
  return column.header === "" ? "(columna sin nombre)" : column.header;
}

function hasDateSignal(column: StructuredColumnState): boolean {
  return (
    column.inferredType === "date" || column.dateRole !== "none" || DATE_SIGNAL.test(column.header)
  );
}

function hasCommentSignal(column: StructuredColumnState): boolean {
  return (
    COMMENT_SIGNAL.test(column.header) ||
    (column.inferredType === "text" && column.effectiveClass === "sensitive")
  );
}

/** Prioritised exceptions: real V4 class facts plus conservative signals. */
function isPriority(column: StructuredColumnState): boolean {
  return (
    column.effectiveClass === "identifier" ||
    column.effectiveClass === "quasi-identifier" ||
    column.effectiveClass === "sensitive" ||
    column.overridden ||
    column.actionSource === "explicit" ||
    hasDateSignal(column) ||
    hasCommentSignal(column)
  );
}

function isChanged(column: StructuredColumnState, isPatientId: boolean): boolean {
  return (
    isPatientId ||
    column.overridden ||
    column.actionSource === "explicit" ||
    column.dateRole !== "none"
  );
}

type FilterId = "priority" | "identifiers" | "risk" | "all" | "changed";

export type StructuredExceptionWorkspaceProps = {
  readonly policyId?: PrivacyPolicyId;
  readonly configuration: StructuredConfiguration;
  /**
   * The canonical identity/numbering panel, composed once by the parent from
   * `patient-id.ts` / `output-options.ts` / `study-id.ts`. Rendering it here is
   * composition only: this component never derives identity or options.
   */
  readonly identityPanel?: ReactNode;
  readonly exportReadiness: {
    readonly ready: boolean;
    readonly reasons: readonly string[];
    readonly pendingManualKeepIndices?: readonly number[];
  } | null;
  readonly onOverrideClass: (columnIndex: number, columnClass: ColumnClass) => void;
  readonly onOverrideAction?: (columnIndex: number, action: StructuredAction) => void;
  readonly onSetDateRole?: (columnIndex: number, role: StructuredDateRole) => void;
  readonly onApplyBulkActions?: (
    columnIndices: readonly number[],
    action: StructuredBulkAction
  ) => void;
  /**
   * D-025 C2.3 grouped pending review: ONE atomic group-class application and
   * ONE atomic undo of its snapshot. When absent the C2.3 panel is not
   * rendered (the approved C2.2 surface stays unchanged).
   */
  readonly onApplyBulkClasses?: (
    columnIndices: readonly number[],
    columnClass: ColumnClass
  ) => void;
  readonly onUndoBulkClasses?: (entries: readonly StructuredBulkClassUndoEntry[]) => void;
};

export function StructuredExceptionWorkspace(
  props: StructuredExceptionWorkspaceProps
): ReactElement {
  const {
    configuration,
    identityPanel = null,
    policyId,
    exportReadiness,
    onOverrideClass,
    onOverrideAction,
    onSetDateRole,
    onApplyBulkActions,
    onApplyBulkClasses,
    onUndoBulkClasses,
  } = props;

  const columns = configuration.columns;
  const manualPending = new Set(exportReadiness?.pendingManualKeepIndices ?? []);
  const patientIdIndex =
    configuration.patientId.status === "resolved" ? configuration.patientId.columnIndex : null;

  const [filter, setFilter] = useState<FilterId>("priority");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set<number>());
  const [bulkAction, setBulkAction] = useState<StructuredBulkAction | "">("");
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [selectedColumnIndex, setSelectedColumnIndex] = useState<number | null>(null);

  // Index-based choices belong to the immutable source grid, not the job ID.
  // Selecting another sheet/header may replace that grid within the same job.
  useEffect(() => {
    setFilter("priority");
    setSearch("");
    setPage(0);
    setSelected(new Set<number>());
    setBulkAction("");
    setBulkError(null);
    setSelectedColumnIndex(null);
  }, [configuration.grid]);

  const identifierCount = columns.filter((column) => column.effectiveClass === "identifier").length;
  const riskCount = columns.filter(
    (column) => column.requiresReview || manualPending.has(column.columnIndex)
  ).length;
  const priorityCount = columns.filter(isPriority).length;
  const changedCount = columns.filter((column) =>
    isChanged(column, column.columnIndex === patientIdIndex)
  ).length;
  const proposedCount = columns.filter(
    (column) =>
      column.actionSource === "proposed" &&
      (column.effectiveAction === "remove" ||
        column.effectiveAction === "pseudonymize" ||
        column.effectiveAction === "process-as-text")
  ).length;
  const explicitCount = columns.filter((column) => column.actionSource === "explicit").length;
  const gatePending = new Set([...configuration.columnsRequiringReview, ...manualPending]).size;
  const attentionCount = columns.filter(
    (column) => column.requiresReview || hasDateSignal(column) || hasCommentSignal(column)
  ).length;

  const query = search.trim().toLowerCase();
  const filtered = columns.filter((column) => {
    const matchesSearch = query === "" || columnName(column).toLowerCase().includes(query);
    if (!matchesSearch) return false;
    switch (filter) {
      case "priority":
        return isPriority(column) || manualPending.has(column.columnIndex);
      case "identifiers":
        return column.effectiveClass === "identifier";
      case "risk":
        return column.requiresReview || manualPending.has(column.columnIndex);
      case "changed":
        return isChanged(column, column.columnIndex === patientIdIndex);
      case "all":
        return true;
    }
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / COLUMN_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageStart = safePage * COLUMN_PAGE_SIZE;
  const pageColumns = filtered.slice(pageStart, pageStart + COLUMN_PAGE_SIZE);
  const rangeFrom = filtered.length === 0 ? 0 : pageStart + 1;
  const rangeTo = Math.min(pageStart + COLUMN_PAGE_SIZE, filtered.length);

  const selectableOnPage = pageColumns.filter((column) => !column.actionLocked);
  const allPageSelected =
    selectableOnPage.length > 0 &&
    selectableOnPage.every((column) => selected.has(column.columnIndex));
  const somePageSelected =
    !allPageSelected && selectableOnPage.some((column) => selected.has(column.columnIndex));
  const pageSelectRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (pageSelectRef.current !== null) {
      pageSelectRef.current.indeterminate = somePageSelected;
    }
  }, [somePageSelected]);

  const selectedColumn =
    selectedColumnIndex === null
      ? null
      : (columns.find((column) => column.columnIndex === selectedColumnIndex) ?? null);

  const resetTo = (nextFilter: FilterId): void => {
    // The explicit selection is a reviewer decision, not a filter artifact: it
    // survives filter/search changes and stays visible through the counter, so
    // a wide workbook never forces the same column to be found again. Only the
    // page/viewport changes; hidden pages are never added silently, and a real
    // bulk write clears the selection afterwards.
    setFilter(nextFilter);
    setPage(0);
    setBulkError(null);
  };

  const toggleColumn = (columnIndex: number, checked: boolean): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(columnIndex);
      else next.delete(columnIndex);
      return next;
    });
    setBulkError(null);
  };

  const togglePage = (checked: boolean): void => {
    setSelected((current) => {
      const next = new Set(current);
      for (const column of selectableOnPage) {
        if (checked) next.add(column.columnIndex);
        else next.delete(column.columnIndex);
      }
      return next;
    });
    setBulkError(null);
  };

  const applyBulk = (): void => {
    if (bulkAction === "" || selected.size === 0) return;
    const indices = Array.from(selected).sort((a, b) => a - b);
    const blocked = indices
      .map((index) => columns[index])
      .filter(
        (column) => !column || column.actionLocked || !column.allowedActions.includes(bulkAction)
      );
    if (blocked.length > 0) {
      setBulkError(
        blocked.length === 1 && blocked[0]
          ? `No se aplicó nada: la columna «${columnName(blocked[0])}» no admite este tratamiento.`
          : `No se aplicó nada: ${blocked.length} columnas seleccionadas no admiten este tratamiento.`
      );
      return;
    }
    try {
      onApplyBulkActions?.(indices, bulkAction);
      setBulkError(null);
      setSelected(new Set<number>());
      setBulkAction("");
    } catch {
      // The domain refusal is the authority; the technical (English) message
      // stays out of the reviewer-facing surface. Nothing was written.
      setBulkError("No se aplicó nada: el conjunto contiene una columna incompatible o bloqueada.");
    }
  };

  const ready = exportReadiness === null ? configuration.exportReady : exportReadiness.ready;
  const reasons = exportReadiness === null ? [] : exportReadiness.reasons;

  const planRemove = columns.filter((column) => column.effectiveAction === "remove").length;
  const planPseudonymize = columns.filter(
    (column) => column.effectiveAction === "pseudonymize"
  ).length;
  const planText = columns.filter((column) => column.effectiveAction === "process-as-text").length;
  const planManualNone = columns.filter(
    (column) => !column.actionLocked && column.actionSource !== "explicit"
  ).length;

  return (
    <div className="sx-c22-workspace mt-3">
      <p className="sx-c22-intro text-sm leading-relaxed text-neutral-800">
        Localiza primero los identificadores y las señales que merecen atención, y aplica el mismo
        tratamiento a varias columnas de una vez. Las columnas restantes no quedan aprobadas: sin
        tratamiento propuesto no significa seguro. El Privacy Gate V4 evalúa el conjunto completo
        antes de permitir cualquier salida.
      </p>

      <section
        aria-label="Resumen de columnas del archivo"
        className="sx-c22-stats mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5"
      >
        <div className="sx-c22-stat">
          <p className="sx-c22-stat-total font-display text-lg font-bold text-primary-dark">
            {columns.length} columnas detectadas
          </p>
        </div>
        <div className="sx-c22-stat">
          <p className="sx-c22-stat-number">{proposedCount}</p>
          <p className="sx-c22-stat-desc">con transformación propuesta</p>
        </div>
        <div className="sx-c22-stat">
          <p className="sx-c22-stat-number">{attentionCount}</p>
          <p className="sx-c22-stat-desc">requieren mirar con atención</p>
        </div>
        <div className="sx-c22-stat">
          <p className="sx-c22-stat-number">{explicitCount}</p>
          <p className="sx-c22-stat-desc">con tratamiento elegido por ti</p>
        </div>
        <div className="sx-c22-stat">
          <p className="sx-c22-stat-number">{gatePending}</p>
          <p className="sx-c22-stat-desc">pendientes del Privacy Gate</p>
        </div>
      </section>

      {identityPanel !== null && <div className="sx-c22-identity mt-3">{identityPanel}</div>}

      <div
        className={`sx-c22-layout mt-3${selectedColumn === null ? "" : " sx-c22-layout--inspecting"}`}
      >
        <section
          aria-labelledby="sx-c22-columns-heading"
          className="sx-c22-table-panel min-w-0 rounded border border-primary bg-surface-light px-3 py-2"
        >
          <h3
            id="sx-c22-columns-heading"
            className="sx-c22-section-title font-display text-base font-bold text-primary-dark"
          >
            Columnas del archivo
          </h3>
          <p className="mt-1 text-xs text-neutral-700">
            Prioritarias agrupa identificadores, cuasi-identificadores y señales conservadoras de
            fecha o comentarios. Que una columna no aparezca aquí no la convierte en segura ni
            aprueba las demás.
          </p>

          <div className="sx-c22-tools mt-2 flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(0);
                setBulkError(null);
              }}
              aria-label="Buscar columna"
              placeholder="Buscar columna, p. ej. DNI, Fecha…"
              className={`sx-c22-search min-w-0 flex-1 basis-56 rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
            />
            <div
              role="group"
              aria-label="Filtros de columnas"
              className="sx-c22-filters flex flex-wrap gap-1.5"
            >
              <FilterButton
                active={filter === "priority"}
                onClick={() => resetTo("priority")}
                label={`Prioritarias (${priorityCount})`}
              />
              <FilterButton
                active={filter === "identifiers"}
                onClick={() => resetTo("identifiers")}
                label={`Identificadores (${identifierCount})`}
              />
              <FilterButton
                active={filter === "risk"}
                onClick={() => resetTo("risk")}
                label={`Revisar riesgo (${riskCount})`}
              />
              <FilterButton
                active={filter === "all"}
                onClick={() => resetTo("all")}
                label={`Todas (${columns.length})`}
              />
              <FilterButton
                active={filter === "changed"}
                onClick={() => resetTo("changed")}
                label={`Modificadas (${changedCount})`}
              />
            </div>
          </div>

          {onApplyBulkActions !== undefined && (
            <div className="sx-c22-bulk mt-2" role="group" aria-label="Aplicación masiva">
              <p className="sx-c22-selection text-xs text-neutral-700">
                {selected.size === 0
                  ? "Ninguna columna seleccionada."
                  : `${selected.size} ${
                      selected.size === 1 ? "columna seleccionada" : "columnas seleccionadas"
                    }. La selección se mantiene al cambiar de filtro, búsqueda o página.`}
              </p>
              <div className="sx-c22-bulk-controls mt-1 flex flex-wrap items-end gap-2">
                <div className="min-w-0">
                  <label
                    htmlFor="sx-c22-bulk-action"
                    className="block text-xs font-semibold text-neutral-800"
                  >
                    Tratamiento para seleccionadas
                  </label>
                  <select
                    id="sx-c22-bulk-action"
                    value={bulkAction}
                    onChange={(event) => {
                      setBulkAction(event.target.value as StructuredBulkAction | "");
                      setBulkError(null);
                    }}
                    className={`mt-1 rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
                  >
                    <option value="">Elegir tratamiento…</option>
                    {BULK_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={selected.size === 0 || bulkAction === ""}
                  onClick={applyBulk}
                  className={`sx-c22-apply rounded bg-primary-dark px-3 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] disabled:opacity-60 ${focusRing}`}
                >
                  Aplicar a {selected.size} {selected.size === 1 ? "columna" : "columnas"}
                </button>
              </div>
              <p className="sx-c22-bulk-note mt-1 text-xs text-neutral-700">
                La comprobación es conjunta: si alguna columna está bloqueada o no admite el
                tratamiento, no se aplica nada. Un cambio nunca acepta por ti las columnas
                restantes.
              </p>
              {bulkError !== null && (
                <p
                  role="alert"
                  className="sx-c22-bulk-error mt-1 text-sm font-semibold text-primary-dark"
                >
                  {bulkError}
                </p>
              )}
            </div>
          )}

          <div
            role="region"
            aria-label="Tabla de trabajo por excepciones (desplazable en pantallas estrechas)"
            tabIndex={0}
            className={`sx-c22-table-region mt-2 overflow-x-auto ${focusRing}`}
          >
            <table
              aria-label="Tabla de trabajo por excepciones"
              className="sx-c22-table w-full min-w-[42rem] border-collapse text-sm"
            >
              <thead>
                <tr>
                  <th scope="col" className="sx-c22-th">
                    <input
                      ref={pageSelectRef}
                      type="checkbox"
                      aria-label="Seleccionar columnas visibles de esta página"
                      checked={allPageSelected}
                      disabled={selectableOnPage.length === 0}
                      onChange={(event) => togglePage(event.target.checked)}
                      className={focusRing}
                    />
                  </th>
                  <th scope="col" className="sx-c22-th">
                    Columna
                  </th>
                  <th scope="col" className="sx-c22-th">
                    Clasificación y señal
                  </th>
                  <th scope="col" className="sx-c22-th">
                    Tratamiento efectivo
                  </th>
                  <th scope="col" className="sx-c22-th">
                    Estado
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageColumns.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="sx-c22-empty px-2 py-3 text-sm text-neutral-800">
                      Ninguna columna coincide con este filtro y búsqueda.
                    </td>
                  </tr>
                ) : (
                  pageColumns.map((column) => (
                    <ExceptionRow
                      key={column.columnIndex}
                      column={column}
                      manualKeepPending={manualPending.has(column.columnIndex)}
                      isPatientId={column.columnIndex === patientIdIndex}
                      isSelected={selected.has(column.columnIndex)}
                      isInspected={selectedColumn?.columnIndex === column.columnIndex}
                      onToggle={toggleColumn}
                      onInspect={setSelectedColumnIndex}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="sx-c22-pager mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="sx-c22-range text-xs text-neutral-700">
              Mostrando {rangeFrom}–{rangeTo} de {filtered.length}
            </p>
            <div className="sx-c22-page-actions flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage(Math.max(0, safePage - 1))}
                className={`sx-c22-page rounded border border-primary-dark px-3 py-1 text-xs font-semibold text-primary-dark disabled:opacity-50 ${focusRing}`}
              >
                Página anterior de columnas
              </button>
              <span className="sx-c22-page-label text-xs font-semibold text-neutral-800">
                {safePage + 1} / {pageCount}
              </span>
              <button
                type="button"
                disabled={safePage >= pageCount - 1}
                onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))}
                className={`sx-c22-page rounded border border-primary-dark px-3 py-1 text-xs font-semibold text-primary-dark disabled:opacity-50 ${focusRing}`}
              >
                Siguiente página de columnas
              </button>
            </div>
          </div>
        </section>

        {selectedColumn !== null && (
          <ExceptionInspector
            policyId={policyId}
            key={selectedColumn.columnIndex}
            configuration={configuration}
            column={selectedColumn}
            isPatientId={selectedColumn.columnIndex === patientIdIndex}
            onOverrideClass={onOverrideClass}
            onOverrideAction={onOverrideAction}
            onSetDateRole={onSetDateRole}
          />
        )}
      </div>

      {onApplyBulkClasses !== undefined && (
        <StructuredGroupReview
          configuration={configuration}
          onApplyBulkClasses={onApplyBulkClasses}
          onUndoBulkClasses={onUndoBulkClasses}
        />
      )}

      <section
        aria-labelledby="sx-c22-plan-heading"
        className="sx-c22-plan mt-3 rounded border border-primary bg-surface-light px-3 py-2"
      >
        <h3
          id="sx-c22-plan-heading"
          className="sx-c22-section-title font-display text-base font-bold text-primary-dark"
        >
          Plan de transformaciones y Privacy Gate V4
        </h3>
        <dl className="sx-c22-plan-facts mt-1 grid gap-x-4 gap-y-1 text-sm text-neutral-800 sm:grid-cols-2">
          <div className="flex flex-wrap gap-1">
            <dt className="font-semibold">Eliminar:</dt>
            <dd>{planRemove}</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-semibold">Seudonimizar:</dt>
            <dd>{planPseudonymize}</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-semibold">Revisar el texto de las celdas:</dt>
            <dd>{planText}</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-semibold">Sin decisión manual (no bloqueadas):</dt>
            <dd>{planManualNone}</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-semibold">Columnas que requieren revisión:</dt>
            <dd>{gatePending}</dd>
          </div>
          <div className="flex flex-wrap gap-1">
            <dt className="font-semibold">Exportación estructurada preparada:</dt>
            <dd>{ready ? "Sí" : "No"}</dd>
          </div>
        </dl>
        <p className="sx-c22-plan-note mt-1 text-xs text-neutral-700">
          «Sin tratamiento» no equivale a un tratamiento seguro. Las columnas desconocidas siguen
          pendientes y nunca pasan a formar parte de la salida desde esta pantalla.
        </p>
        {reasons.length > 0 ? (
          <ul
            role="alert"
            aria-label="Motivos de bloqueo del Privacy Gate V4"
            className="sx-c22-gate-reasons mt-2 list-disc space-y-0.5 rounded border border-primary-dark bg-white px-3 py-2 pl-6 text-sm font-semibold text-primary-dark"
          >
            {reasons.map((reason, index) => (
              <li key={index}>{localizeStructuredBlockReason(reason)}</li>
            ))}
          </ul>
        ) : (
          gatePending > 0 && (
            <p
              role="alert"
              className="sx-c22-gate-reasons mt-2 rounded border border-primary-dark bg-white px-3 py-2 text-sm font-semibold text-primary-dark"
            >
              El Privacy Gate V4 mantiene la exportación bloqueada mientras {gatePending}{" "}
              {gatePending === 1 ? "columna requiera" : "columnas requieran"} revisión.
            </p>
          )
        )}
      </section>
    </div>
  );
}

function FilterButton(props: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly label: string;
}): ReactElement {
  const { active, onClick, label } = props;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`sx-c22-filter rounded border px-2 py-1 text-xs font-semibold ${focusRing} ${
        active
          ? "border-primary-dark bg-primary-dark text-white"
          : "border-primary bg-white text-primary-dark"
      }`}
    >
      {label}
    </button>
  );
}

function ExceptionRow(props: {
  readonly column: StructuredColumnState;
  readonly manualKeepPending?: boolean;
  readonly isPatientId: boolean;
  readonly isSelected: boolean;
  readonly isInspected: boolean;
  readonly onToggle: (columnIndex: number, checked: boolean) => void;
  readonly onInspect: (columnIndex: number) => void;
}): ReactElement {
  const { column, isPatientId, isSelected, isInspected, onToggle, onInspect } = props;
  const name = columnName(column);
  const cell = "sx-c22-td border-t border-primary/40 px-2 py-2 align-top";
  return (
    <tr className={isSelected ? "sx-c22-row-selected bg-white" : undefined}>
      <td className={cell}>
        <input
          type="checkbox"
          aria-label={`Seleccionar ${name}`}
          checked={isSelected}
          disabled={column.actionLocked}
          onChange={(event) => onToggle(column.columnIndex, event.target.checked)}
          className={focusRing}
        />
      </td>
      <td className={cell}>
        <span className="mr-1 text-xs font-normal text-neutral-500">{column.columnIndex + 1}.</span>
        <button
          type="button"
          aria-pressed={isInspected}
          onClick={() => onInspect(column.columnIndex)}
          className={`sx-c22-column-button rounded text-left font-semibold text-primary-dark hover:underline ${focusRing}`}
        >
          {name}
        </button>
        {isPatientId && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">columna identificadora</p>
        )}
      </td>
      <td className={cell}>
        {CLASS_LABELS[column.effectiveClass]}
        {column.overridden && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">clasificación modificada</p>
        )}
        {(hasDateSignal(column) || hasCommentSignal(column)) && (
          <p className="mt-1 text-xs text-neutral-700">
            {hasDateSignal(column) ? "Señal de fecha" : "Posible texto libre"}
          </p>
        )}
      </td>
      <td className={cell}>
        {column.effectiveAction === "keep" && column.requiresReview
          ? "Conservar · requiere revisión local"
          : ACTION_LABELS[column.effectiveAction]}
        {column.actionSource === "explicit" && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">tratamiento elegido</p>
        )}
        {column.actionSource === "proposed" &&
          column.effectiveAction === "pseudonymize" &&
          column.effectiveClass === "quasi-identifier" && (
            <p className="mt-1 text-xs font-semibold text-primary-dark">propuesta</p>
          )}
        {column.actionLocked && (
          <p className="mt-1 text-xs font-semibold text-primary-dark">derivado/bloqueado</p>
        )}
      </td>
      <td className={`${cell} font-semibold`}>
        {props.manualKeepPending ? (
          <span className="text-primary-dark">Por confirmar conservación</span>
        ) : column.requiresReview ? (
          <span className="text-primary-dark">Requiere revisión</span>
        ) : (
          <span className="text-neutral-800">Sin pendientes</span>
        )}
      </td>
    </tr>
  );
}

function ExceptionInspector(props: {
  readonly policyId?: PrivacyPolicyId;
  readonly configuration: StructuredConfiguration;
  readonly column: StructuredColumnState;
  readonly isPatientId: boolean;
  readonly onOverrideClass: (columnIndex: number, columnClass: ColumnClass) => void;
  readonly onOverrideAction?: (columnIndex: number, action: StructuredAction) => void;
  readonly onSetDateRole?: (columnIndex: number, role: StructuredDateRole) => void;
}): ReactElement {
  const {
    configuration,
    column,
    policyId,
    isPatientId,
    onOverrideClass,
    onOverrideAction,
    onSetDateRole,
  } = props;
  const name = columnName(column);
  // D-025 C2.3: a group-approved column is read-only here until its group is
  // undone, mirroring the canonical guard in `configuration.ts`.
  const isGroupClassified = configuration.groupClassifiedIndices.includes(column.columnIndex);
  const classSelectId = `sx-c22-class-${column.columnIndex}`;
  const actionSelectId = `sx-c22-action-${column.columnIndex}`;
  const dateRoleSelectId = `sx-c22-date-role-${column.columnIndex}`;
  return (
    <aside
      aria-label="Inspector de la columna"
      className="sx-c22-inspector min-w-0 rounded border border-primary bg-surface-light p-3 lg:sticky lg:top-4"
    >
      <h3 className="sx-c22-inspector-title font-display text-base font-bold text-primary-dark">
        {name}
      </h3>
      <dl className="sx-c22-inspector-facts mt-2 space-y-1 text-sm text-neutral-800">
        <div className="flex flex-wrap gap-2">
          <dt className="font-semibold">Clasificación:</dt>
          <dd>{CLASS_LABELS[column.effectiveClass]}</dd>
        </div>
        <div className="flex flex-wrap gap-2">
          <dt className="font-semibold">Tratamiento efectivo:</dt>
          <dd>
            {column.effectiveAction === "keep" && column.requiresReview
              ? "Conservar · requiere revisión local"
              : ACTION_LABELS[column.effectiveAction]}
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

      {isGroupClassified && (
        <p
          role="status"
          className="mt-3 rounded border border-primary bg-white p-2 text-sm text-neutral-800"
        >
          Esta columna fue clasificada como parte de un grupo. Deshaz primero la decisión del grupo
          para modificarla.
        </p>
      )}

      {column.effectiveAction === "keep" && column.requiresReview && (
        <p className="mt-3 text-sm font-semibold text-primary-dark">
          Conservar sin revisar no autoriza la salida. Elige «Revisar el texto de las celdas» en los
          tratamientos disponibles o vuelve a los campos detectados para comprobar localmente el
          contenido clínico.
        </p>
      )}
      <label htmlFor={classSelectId} className="mt-3 block text-sm font-semibold text-neutral-800">
        Clasificación del revisor para {name}
      </label>
      <select
        id={classSelectId}
        disabled={isGroupClassified}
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
        <details
          open={hasDateSignal(column)}
          className="sx-c22-date-options mt-3 rounded border border-primary bg-white p-2"
        >
          <summary className="cursor-pointer text-sm font-semibold text-primary-dark">
            {hasDateSignal(column)
              ? "Configurar rol de fecha"
              : "Opciones avanzadas: esta columna contiene una fecha"}
          </summary>
          <label
            htmlFor={dateRoleSelectId}
            className="mt-3 block text-sm font-semibold text-neutral-800"
          >
            Rol de fecha para {name}
          </label>
          <select
            id={dateRoleSelectId}
            disabled={isGroupClassified}
            value={column.dateRole}
            onChange={(event) =>
              onSetDateRole(column.columnIndex, event.target.value as StructuredDateRole)
            }
            className={`mt-1 w-full rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
          >
            {(Object.keys(DATE_ROLE_LABELS) as StructuredDateRole[]).map((role) => (
              <option key={role} value={role}>
                {DATE_ROLE_LABELS[role]}
              </option>
            ))}
          </select>
        </details>
      )}

      {onOverrideAction !== undefined &&
        !column.actionLocked &&
        column.allowedActions.length > 1 && (
          <>
            <label
              htmlFor={actionSelectId}
              className="mt-3 block text-sm font-semibold text-neutral-800"
            >
              Acción del revisor para {name}
            </label>
            <select
              id={actionSelectId}
              disabled={isGroupClassified}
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
            ? "la autoridad de identificación del paciente deriva ID de estudio; esta columna no admite un tratamiento masivo."
            : "el rol de fecha explícito deriva la política de fechas; esta columna no admite un tratamiento masivo."}
        </p>
      )}

      <LocalSample configuration={configuration} column={column} />

      <details className="sx-c22-evidence mt-2 rounded border border-neutral-300 bg-white p-2">
        <summary
          className={`cursor-pointer rounded text-sm font-semibold text-primary-dark ${focusRing}`}
        >
          Evidencia detectada de {name}
        </summary>
        <dl className="mt-2 space-y-1 text-xs text-neutral-800">
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold">Clase detectada:</dt>
            <dd>{CLASS_LABELS[column.detectedClass]}</dd>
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
        <ul
          aria-label={`Evidencia de la columna ${name}`}
          className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-neutral-700"
        >
          {column.evidence.map((item, index) => (
            <li key={index}>{localizeStructuredEvidence(item)}</li>
          ))}
        </ul>
      </details>
    </aside>
  );
}

/**
 * Local, explicitly revealed cell sample. Only the reveal boolean and the
 * sample page live in state; the values are read from the in-memory grid at
 * render time and never persisted, logged, copied, downloaded or transmitted.
 * Rendering is capped at 20 rows per page.
 */
function LocalSample(props: {
  readonly configuration: StructuredConfiguration;
  readonly column: StructuredColumnState;
}): ReactElement | null {
  const { configuration, column } = props;
  const [revealed, setRevealed] = useState(false);
  const [samplePage, setSamplePage] = useState(0);
  useEffect(() => {
    setRevealed(false);
    setSamplePage(0);
  }, [configuration.grid]);

  const name = columnName(column);
  const rows = configuration.grid.rows;
  const start = samplePage * SAMPLE_PAGE_SIZE;
  const visible = rows.slice(start, start + SAMPLE_PAGE_SIZE);
  const more = start + SAMPLE_PAGE_SIZE < rows.length;

  if (!revealed) {
    return (
      <div className="sx-c22-sample mt-3">
        <p className="text-xs text-neutral-700">
          Muestra de celdas: oculta por defecto. Se lee solo en este dispositivo.
        </p>
        <button
          type="button"
          onClick={() => {
            setRevealed(true);
            setSamplePage(0);
          }}
          className={`mt-1 rounded border border-primary-dark px-3 py-1.5 text-sm font-semibold text-primary-dark ${focusRing}`}
        >
          Mostrar valores de esta columna
        </button>
      </div>
    );
  }

  return (
    <div className="sx-c22-sample mt-3">
      <p className="text-xs font-semibold text-primary-dark">
        Valores originales de la columna, solo en este dispositivo
      </p>
      <p className="mt-1 text-xs text-neutral-700">
        Pueden identificar a una persona. Se muestran {SAMPLE_PAGE_SIZE} filas como máximo por
        página y se ocultan al cambiar de columna o de trabajo.
      </p>
      <div className="sx-c22-sample-table mt-1 overflow-x-auto">
        <table
          aria-label={`Muestra local de la columna ${name}`}
          className="w-full border-collapse text-xs"
        >
          <thead>
            <tr>
              <th scope="col" className="sx-c22-th">
                Fila
              </th>
              <th scope="col" className="sx-c22-th">
                Valor
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row, index) => {
              const value = row[column.columnIndex];
              return (
                <tr key={start + index}>
                  <td className="sx-c22-sample-cell">{start + index + 1}</td>
                  <td className="sx-c22-sample-cell">
                    {value === null || value === undefined || value === "" ? "—" : String(value)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="sx-c22-sample-pager mt-1 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={samplePage === 0}
          onClick={() => setSamplePage((current) => Math.max(0, current - 1))}
          className={`rounded border border-primary-dark px-2 py-1 text-xs font-semibold text-primary-dark disabled:opacity-50 ${focusRing}`}
        >
          20 filas anteriores
        </button>
        <button
          type="button"
          disabled={!more}
          onClick={() => setSamplePage((current) => current + 1)}
          className={`rounded border border-primary-dark px-2 py-1 text-xs font-semibold text-primary-dark disabled:opacity-50 ${focusRing}`}
        >
          Siguientes 20 filas
        </button>
        <button
          type="button"
          onClick={() => {
            setRevealed(false);
            setSamplePage(0);
          }}
          className={`rounded border border-primary-dark px-2 py-1 text-xs font-semibold text-primary-dark ${focusRing}`}
        >
          Ocultar valores
        </button>
      </div>
    </div>
  );
}
