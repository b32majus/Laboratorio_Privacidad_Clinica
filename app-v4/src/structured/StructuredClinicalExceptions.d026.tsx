import { availableExactStructuredTreatment } from "./exact-clinical.d026";
import {
  ClinicalPreservationPanel,
  type ClinicalPreservationControls,
} from "./ClinicalPreservationPanel.d026";
import { useMemo, useRef, useState, type ReactElement } from "react";

import {
  deriveExceptionInventory,
  type ExceptionCategory,
  type ExceptionProposal,
} from "./exception-inventory.d026";
import type { StructuredConfiguration } from "./configuration";
import type { PrivacyPolicyId } from "../domain/job";
import { ageBandActionAllowed } from "./age-band.d026";
import { resolveStructuredDateAgePolicy } from "./date-age-policy";
import { exceptionTreatmentOptions, type ExceptionTreatment } from "./exception-treatment.d026";

const PAGE_SIZE = 50;
const TREATMENT_LABELS: Readonly<Record<ExceptionTreatment, string>> = {
  remove: "Eliminar",
  keep: "Conservar servicio clínico",
  "birth-year": "Conservar únicamente el año",
  "reuse-study-id": "Usar el mismo ID de estudio",
  pseudonymize: "Seudonimizar",
  "generalize-entity": "Generalizar categoría",
  "date-policy": "Aplicar política de fechas",
  "process-as-text": "Revisar texto libre",
  "age-band-5": "Intervalo de edad de 5 años",
  "age-band-10": "Intervalo de edad de 10 años",
  "age-band-15": "Intervalo de edad de 15 años",
  "age-band-20": "Intervalo de edad de 20 años",
};

const CATEGORY_LABELS: Readonly<Record<ExceptionCategory, string>> = {
  "patient-id": "Identificador de paciente",
  "patient-name": "Nombre de paciente",
  "direct-contact": "Dato de contacto directo",
  professional: "Profesional sanitario",
  center: "Centro sanitario",
  locality: "Localidad",
  age: "Edad · intervalo o eliminar",
  "birth-date": "Fecha de nacimiento · revisar",
  "care-date": "Fecha asistencial",
  "free-text": "Texto libre · revisar",
  uncertain: "Detección dudosa · revisar",
  "no-signal": "Sin señales detectadas",
};

/**
 * D-026 B2-A: fixed category reading order of the compact configurator.
 * Empty groups are omitted and rows keep their source column order.
 */
const DETECTION_GROUPS: readonly {
  readonly label: string;
  readonly categories: readonly ExceptionCategory[];
}[] = [
  { label: "Identidad del paciente", categories: ["patient-id", "patient-name"] },
  { label: "Contacto y documentos", categories: ["direct-contact"] },
  { label: "Profesionales y centros", categories: ["professional", "center", "locality"] },
  { label: "Edad y fechas", categories: ["age", "birth-date", "care-date"] },
  { label: "Texto libre", categories: ["free-text"] },
  { label: "Detecciones dudosas", categories: ["uncertain"] },
];

const PROPOSAL_LABELS: Readonly<Record<ExceptionProposal, string>> = {
  pseudonymize: "Propuesta: seudonimizar",
  remove: "Propuesta: eliminar",
  "preserve-proposed": "Propuesta: conservar, pendiente de comprobación",
  review: "Propuesta: revisar",
};

const REVIEW_REASON_LABELS: Readonly<Record<string, string>> = {
  "header-blank": "La columna no tiene nombre.",
  "header-duplicate": "El nombre de columna está repetido.",
  "header-conflict": "El nombre contiene señales de distintas categorías.",
  "header-date-role-unresolved": "No se ha podido determinar qué representa la fecha.",
  "content-in-unrecognised-column":
    "El contenido tiene señales de identificación no explicadas por el nombre.",
  "content-unlabelled-date": "Hay fechas cuyo significado no está determinado.",
  "mixed-value-types": "La columna mezcla distintos tipos de datos.",
  "no-values-to-support-header": "No hay valores suficientes para confirmar la categoría.",
  "incompatible-value-type": "El tipo de dato no concuerda con la categoría detectada.",
  "content-signal-incompatible-with-header":
    "El contenido y el nombre sugieren categorías distintas.",
  "content-signal-in-clinical-column": "Hay posibles identificadores en una columna clínica.",
  "coverage-incomplete": "La comprobación del contenido no se ha completado.",
  "text-needs-review": "El texto libre requiere revisión de su contenido.",
};

type Props = {
  readonly configuration: StructuredConfiguration;
  readonly policyId?: PrivacyPolicyId;
  readonly onTreatment?: (index: number, treatment: ExceptionTreatment) => void;
  readonly onBulkTreatment?: (
    expected: StructuredConfiguration,
    indices: readonly number[],
    treatment: ExceptionTreatment
  ) => void;
  readonly identityPanel?: ReactElement;
  readonly configurationSummary?: ReactElement;
  readonly advancedPanel?: ReactElement;
  readonly clinicalPreservation?: ClinicalPreservationControls;
};

export function StructuredClinicalExceptions({
  configuration,
  policyId,
  onTreatment,
  onBulkTreatment,
  identityPanel,
  configurationSummary,
  advancedPanel,
  clinicalPreservation,
}: Props): ReactElement {
  const inventory = useMemo(() => deriveExceptionInventory(configuration), [configuration]);
  const treatments = useMemo(
    () => (onTreatment ? exceptionTreatmentOptions(configuration) : []),
    [configuration, onTreatment]
  );
  const [treatmentError, setTreatmentError] = useState(false);
  const [manual, setManual] = useState<ReadonlySet<number>>(() => new Set());
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [acknowledged, setAcknowledged] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // null = follow the initial rule (open for <= 8 detections); explicit
  // entries keep the reviewer's own open/closed choice per group.
  const [groupOpen, setGroupOpen] = useState<Readonly<Record<string, boolean>> | null>(null);
  const advancedRef = useRef<HTMLDivElement>(null);

  const [previousConfiguration, setPreviousConfiguration] = useState(configuration);
  const [previousPolicy, setPreviousPolicy] = useState(policyId);
  // Reset before the next committed render: never carry a confirmation or a
  // selection from a different configuration into the new one.
  if (previousConfiguration !== configuration || previousPolicy !== policyId) {
    setPreviousConfiguration(configuration);
    setPreviousPolicy(policyId);
    setAcknowledged(false);
    setTreatmentError(false);
    if (previousConfiguration.grid !== configuration.grid) {
      setManual(new Set());
      setQuery("");
      setShowAll(false);
      setPage(0);
      setGroupOpen(null);
    }
  }

  const manualColumns = inventory.columns.filter((column) => manual.has(column.columnIndex));
  const detections = inventory.columns.filter(
    (column) => column.requiresAttention && !manual.has(column.columnIndex)
  );
  const remaining = inventory.columns.filter(
    (column) => !column.requiresAttention && !manual.has(column.columnIndex)
  );
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matches = remaining.filter((column) =>
    (configuration.grid.headers[column.columnIndex] ?? "(columna sin nombre)")
      .toLocaleLowerCase()
      .includes(normalizedQuery)
  );
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleMatches = matches.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  const add = (index: number): void => {
    if (clinicalPreservation) clinicalPreservation.onInvalidate(clinicalPreservation.scope);
    setManual((current) => new Set(current).add(index));
    setAcknowledged(false);
  };
  const undo = (index: number): void => {
    if (clinicalPreservation) clinicalPreservation.onInvalidate(clinicalPreservation.scope);
    setManual((current) => {
      const next = new Set(current);
      next.delete(index);
      return next;
    });
    setAcknowledged(false);
  };
  const header = (index: number): string =>
    configuration.grid.headers[index] || "(columna sin nombre)";
  const selectedTreatment = (index: number): ExceptionTreatment | null => {
    const current = configuration.columns[index];
    if (current.actionLocked && current.effectiveAction === "date-policy") return "date-policy";
    if (current.overridden || current.actionSource === "explicit") {
      if (
        current.effectiveAction === "pseudonymize-entity" &&
        treatments[index]?.includes("pseudonymize")
      )
        return "pseudonymize";
      if (current.effectiveAction === "generalize-entity") return "generalize-entity";
      return treatments[index]?.includes(current.effectiveAction as ExceptionTreatment)
        ? (current.effectiveAction as ExceptionTreatment)
        : null;
    }
    return null;
  };
  const treatmentLabel = (
    treatment: ExceptionTreatment,
    category: ExceptionCategory,
    index: number
  ): string => {
    if (!ageBandActionAllowed(treatment, policyId))
      return `${TREATMENT_LABELS[treatment]} · No permitido por la política`;
    if (treatment !== "date-policy" || policyId === undefined) return TREATMENT_LABELS[treatment];
    const assigned = configuration.columns[index].dateRole;
    const role =
      assigned === "birth" || (assigned === "none" && category === "birth-date")
        ? "birth-date"
        : "visit-date";
    const action = resolveStructuredDateAgePolicy(policyId).actions[role];
    switch (action.kind) {
      case "generalize-month":
        return "Conservar mes y año";
      case "shift-per-patient":
        return "Desplazar fechas por paciente";
      case "age-band":
        return "Convertir en intervalo de edad en la visita";
    }
  };
  const confirmedExact = (index: number) =>
    clinicalPreservation?.exactDecisions?.find((r) => r.columnIndex === index);
  const exactOptions = useMemo(() => {
    const choices = new Map<number, "exact-age" | "exact-care-date">();
    if (!clinicalPreservation?.onConfirmExact) return choices;
    for (const c of inventory.columns) {
      if (c.category !== "age" && c.category !== "care-date") continue;
      const choice = availableExactStructuredTreatment(clinicalPreservation.scope, c.columnIndex);
      if (choice) choices.set(c.columnIndex, choice);
    }
    return choices;
  }, [clinicalPreservation?.scope, clinicalPreservation?.onConfirmExact, inventory]);
  /**
   * Advisory row state only: a chosen treatment is a configuration choice, not
   * an authorization, and "Por confirmar" is never presented as unsafe.
   */
  const rowState = (index: number): "chosen" | "pending" => {
    if (configuration.columns[index].effectiveAction === "study-id") return "chosen";
    if (confirmedExact(index)) return "chosen";
    return selectedTreatment(index) === null ? "pending" : "chosen";
  };
  const detectionGroups = DETECTION_GROUPS.map((group) => ({
    label: group.label,
    columns: detections.filter((column) => group.categories.includes(column.category)),
  })).filter((group) => group.columns.length > 0);
  const groupsOpenByDefault = detections.length <= 8;
  const proposalSummary = [...detections, ...manualColumns];
  const freeTextReviewCount = detections.filter((column) => column.category === "free-text").length;

  return (
    <div className="sx-d026-workspace mt-3">
      <section className="sx-d026-stats mt-3" aria-label="Resumen del análisis">
        <div className="sx-d026-stat">
          <p className="sx-d026-stat-number">{inventory.columns.length}</p>
          <p className="sx-d026-stat-desc">Columnas analizadas</p>
        </div>
        <div className="sx-d026-stat">
          <p className="sx-d026-stat-number">{detections.length + manualColumns.length}</p>
          <p className="sx-d026-stat-desc">Campos con tratamiento o revisión</p>
        </div>
        <div className="sx-d026-stat">
          <p className="sx-d026-stat-number">{remaining.length}</p>
          <p className="sx-d026-stat-desc">Sin señales detectadas</p>
        </div>
      </section>

      {identityPanel}
      {advancedPanel && (
        <button
          type="button"
          className="sx-d026-button"
          onClick={() => {
            const details = advancedRef.current?.querySelector("details");
            if (!details) return;
            details.open = true;
            const summary = details.querySelector("summary");
            summary?.focus({ preventScroll: true });
            summary?.scrollIntoView({ block: "start" });
          }}
        >
          Ir a revisión avanzada
        </button>
      )}
      <div className="sx-d026-layout">
        <div className="sx-d026-main">
          <section className="sx-d026-card" aria-label="Campos detectados">
            <div className="sx-d026-section-heading">
              <div>
                <p className="sx-d026-eyebrow">2 · Campos detectados</p>
                <h2>Revisa solo lo que necesita atención</h2>
                <p className="sx-d026-hint">
                  Los identificadores del paciente se configuran arriba. Elige un tratamiento por
                  campo; los casos dudosos y el texto libre se resuelven en la revisión avanzada.
                  Cada grupo muestra cuántas columnas siguen por confirmar: son elecciones de este
                  configurador, no una autorización de salida ni el número exacto de bloqueos.
                </p>
              </div>
            </div>
            {!inventory.coverage.complete && (
              <p role="status">
                Cobertura incompleta: no se han podido revisar todas las celdas; las columnas no
                verificadas requieren revisión.
              </p>
            )}
            {treatmentError && (
              <p role="alert">
                No se pudo aplicar el tratamiento. Revisa la configuración de la columna.
              </p>
            )}
            {detectionGroups.map((group) => {
              const pendingCount = group.columns.filter(
                (column) => rowState(column.columnIndex) === "pending"
              ).length;
              const bulkAction: ExceptionTreatment | null =
                group.label === "Contacto y documentos"
                  ? "remove"
                  : group.label === "Profesionales y centros"
                    ? "pseudonymize"
                    : group.label === "Texto libre"
                      ? "process-as-text"
                      : null;
              const compatible =
                bulkAction === null
                  ? []
                  : group.columns.filter(
                      (c) =>
                        rowState(c.columnIndex) === "pending" &&
                        !configuration.columns[c.columnIndex].actionLocked &&
                        treatments[c.columnIndex]?.includes(bulkAction)
                    );
              return (
                <details
                  key={group.label}
                  className="sx-d026-group"
                  open={groupOpen?.[group.label] ?? groupsOpenByDefault}
                  onToggle={(event) => {
                    const open = event.currentTarget.open;
                    setGroupOpen((current) =>
                      current?.[group.label] === open
                        ? current
                        : { ...(current ?? {}), [group.label]: open }
                    );
                  }}
                >
                  <summary className="sx-d026-group-summary">
                    <span className="sx-d026-group-line">
                      <strong>{group.label}</strong>
                      <small>{group.columns.length} columnas</small>
                    </span>
                    <span className="sx-d026-group-progress">
                      <span className="shrink-0 text-xs font-semibold">
                        {pendingCount} por confirmar
                      </span>
                      <span className="sx-d026-group-chevron" aria-hidden="true" />
                    </span>
                  </summary>
                  <div className="sx-d026-group-body">
                    {onBulkTreatment && bulkAction && compatible.length > 1 && (
                      <div className="sx-d026-reason">
                        <strong>
                          {TREATMENT_LABELS[bulkAction]} · {compatible.length} columnas compatibles
                          pendientes
                        </strong>
                        <p>{compatible.map((c) => header(c.columnIndex)).join(", ")}</p>
                        <button
                          type="button"
                          className="sx-d026-button"
                          onClick={() => {
                            setAcknowledged(false);
                            setTreatmentError(false);
                            try {
                              onBulkTreatment(
                                configuration,
                                compatible.map((c) => c.columnIndex),
                                bulkAction
                              );
                            } catch {
                              setTreatmentError(true);
                            }
                          }}
                        >
                          Confirmar {TREATMENT_LABELS[bulkAction].toLocaleLowerCase("es")} en{" "}
                          {compatible.length} columnas
                        </button>
                      </div>
                    )}

                    {group.columns.map((column) => (
                      <div key={column.columnIndex} className="sx-d026-signal-row">
                        <div className="sx-d026-signal-info">
                          <strong>{header(column.columnIndex)}</strong>
                          <span>{CATEGORY_LABELS[column.category]}</span>
                          <span
                            className={
                              rowState(column.columnIndex) === "chosen"
                                ? "sx-d026-row-state is-chosen"
                                : "sx-d026-row-state"
                            }
                          >
                            {rowState(column.columnIndex) === "chosen"
                              ? "Tratamiento elegido"
                              : "Por confirmar"}
                          </span>
                          {(column.category === "uncertain" || column.category === "free-text") && (
                            <span className="sx-d026-hint">
                              {column.reasons
                                .map((reason) => REVIEW_REASON_LABELS[reason])
                                .filter(Boolean)
                                .join(" ") || "La detección requiere una comprobación adicional."}
                            </span>
                          )}
                        </div>
                        <div className="sx-d026-signal-controls">
                          {configuration.columns[column.columnIndex].effectiveAction ===
                          "study-id" ? (
                            <span className="sx-d026-proposal">
                              ID_ESTUDIO · identificación seleccionada
                            </span>
                          ) : confirmedExact(column.columnIndex) ? (
                            <>
                              <span className="sx-d026-proposal">
                                {clinicalPreservation?.scope.preparation.status === "ready"
                                  ? "Conservación exacta confirmada · comprobación superada"
                                  : "Conservación exacta confirmada · pendiente de comprobación"}
                              </span>
                              <button
                                type="button"
                                aria-label={`Deshacer conservación exacta ${header(column.columnIndex)}`}
                                onClick={() => {
                                  setAcknowledged(false);
                                  if (
                                    !clinicalPreservation?.onUndoExact?.(
                                      clinicalPreservation.scope,
                                      column.columnIndex
                                    )
                                  )
                                    setTreatmentError(true);
                                }}
                              >
                                Deshacer
                              </button>
                            </>
                          ) : onTreatment && treatments[column.columnIndex]?.length > 0 ? (
                            <select
                              className="sx-d026-field"
                              aria-label={`Tratamiento ${header(column.columnIndex)}`}
                              value={selectedTreatment(column.columnIndex) ?? ""}
                              onChange={(event) => {
                                const choice = event.target.value as ExceptionTreatment;
                                if (
                                  !treatments[column.columnIndex]?.includes(choice) ||
                                  !ageBandActionAllowed(choice, policyId)
                                )
                                  return;
                                setAcknowledged(false);
                                setTreatmentError(false);
                                try {
                                  onTreatment(column.columnIndex, choice);
                                } catch {
                                  setTreatmentError(true);
                                }
                              }}
                            >
                              <option value="" disabled>
                                {PROPOSAL_LABELS[column.proposal]}
                              </option>
                              {treatments[column.columnIndex].map((treatment) => (
                                <option
                                  key={treatment}
                                  value={treatment}
                                  disabled={!ageBandActionAllowed(treatment, policyId)}
                                >
                                  {treatmentLabel(treatment, column.category, column.columnIndex)}
                                </option>
                              ))}
                            </select>
                          ) : selectedTreatment(column.columnIndex) === "date-policy" ? (
                            <span className="sx-d026-proposal">
                              {treatmentLabel("date-policy", column.category, column.columnIndex)}
                            </span>
                          ) : (
                            <span className="sx-d026-proposal">
                              {PROPOSAL_LABELS[column.proposal]}
                            </span>
                          )}
                          {!confirmedExact(column.columnIndex) &&
                            exactOptions.has(column.columnIndex) &&
                            !manual.has(column.columnIndex) &&
                            clinicalPreservation?.onConfirmExact && (
                              <button
                                type="button"
                                className="sx-d026-button"
                                aria-label={`Conservar exacta ${header(column.columnIndex)}`}
                                onClick={() => {
                                  setAcknowledged(false);
                                  setTreatmentError(false);
                                  if (
                                    !clinicalPreservation.onConfirmExact?.(
                                      clinicalPreservation.scope,
                                      column.columnIndex,
                                      exactOptions.get(column.columnIndex)!
                                    )
                                  )
                                    setTreatmentError(true);
                                }}
                              >
                                {exactOptions.get(column.columnIndex) === "exact-age"
                                  ? "Conservar edad exacta"
                                  : "Conservar fecha asistencial exacta"}{" "}
                                · pendiente de comprobación
                              </button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              );
            })}
            {manualColumns.map((column) => (
              <div key={`manual-${column.columnIndex}`} className="sx-d026-signal-row">
                <div className="sx-d026-signal-info">
                  <strong>{header(column.columnIndex)}</strong>
                  <span>Excepción añadida manualmente · requiere revisión</span>
                </div>
                <div className="sx-d026-signal-controls">
                  <span className="sx-d026-proposal">Propuesta: revisar</span>
                  <button
                    type="button"
                    aria-label={`Deshacer ${header(column.columnIndex)}`}
                    onClick={() => undo(column.columnIndex)}
                  >
                    Deshacer
                  </button>
                </div>
              </div>
            ))}
            <p className="sx-d026-hint">
              Las detecciones dudosas y el texto libre necesitan revisión antes de autorizar una
              salida. No se confunden con una columna clínica conservada.
            </p>
          </section>

          <section className="sx-d026-card" aria-label="Completar la detección">
            <p className="sx-d026-eyebrow">3 · Completar la detección</p>
            <h2>¿Falta algún campo que pueda identificar al paciente?</h2>
            <p>
              Puedes buscar entre las columnas sin señales detectadas y añadir las que necesiten
              protección.
            </p>
            <div className="sx-d026-search-tools">
              <label className="sr-only" htmlFor="d026-exception-search">
                Buscar otras columnas
              </label>
              <input
                id="d026-exception-search"
                className="sx-d026-search"
                type="search"
                aria-label="Buscar otras columnas"
                placeholder="Buscar columna…"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(0);
                  if (event.target.value.trim() !== "") setShowAll(true);
                }}
              />
              <button
                type="button"
                aria-expanded={showAll}
                onClick={() => setShowAll((visible) => !visible)}
                className="sx-d026-button"
              >
                {showAll ? "Cerrar listado" : "Consultar todas"}
              </button>
            </div>
            {showAll && (
              <div>
                {visibleMatches.map((column) => (
                  <div key={column.columnIndex} className="sx-d026-match">
                    <span>{header(column.columnIndex)}</span>
                    <button
                      type="button"
                      aria-label={`Añadir ${header(column.columnIndex)}`}
                      onClick={() => add(column.columnIndex)}
                    >
                      Añadir {header(column.columnIndex)}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {showAll && (
              <div className="sx-d026-pager">
                <span aria-live="polite">
                  {matches.length === 0
                    ? "Sin columnas coincidentes"
                    : `Página ${currentPage + 1} de ${pageCount}`}
                </span>
                <div className="sx-d026-button-row">
                  <button
                    type="button"
                    aria-label="Página anterior"
                    disabled={currentPage === 0}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    aria-label="Página siguiente"
                    disabled={currentPage + 1 >= pageCount}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )}
            <label className="sx-d026-confirm">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
              />
              <span>
                He revisado las detecciones y he señalado los campos adicionales que conozco.
                (Comprobación orientativa opcional.)
              </span>
            </label>
            <p className="sx-d026-hint">
              Esta casilla es un recordatorio de revisión, no una autorización de salida. Las
              decisiones obligatorias y la confirmación específica de conservación clínica siguen
              siendo necesarias.
            </p>
          </section>
          {clinicalPreservation && (
            <ClinicalPreservationPanel controls={clinicalPreservation} excluded={manual} />
          )}
          {advancedPanel && <div ref={advancedRef}>{advancedPanel}</div>}
        </div>
        <aside className="sx-d026-aside" aria-label="Vista previa y comprobación">
          <section className="sx-d026-card">
            <p className="sx-d026-eyebrow">Vista previa</p>
            <h3>Tu archivo protegido</h3>
            <p className="sx-d026-hint">
              Tratamientos elegidos y propuestas pendientes. No es una salida autorizada.
            </p>
            <ul className="sx-d026-proposal-list">
              {proposalSummary.map((column) => (
                <li key={column.columnIndex}>
                  <span>{header(column.columnIndex)}</span>
                  <strong>
                    {configuration.columns[column.columnIndex].effectiveAction === "study-id"
                      ? "ID_ESTUDIO"
                      : confirmedExact(column.columnIndex)
                        ? clinicalPreservation?.scope.preparation.status === "ready"
                          ? "Conservación exacta confirmada · comprobación superada"
                          : "Conservación exacta confirmada · pendiente de comprobación"
                        : selectedTreatment(column.columnIndex)
                          ? treatmentLabel(
                              selectedTreatment(column.columnIndex)!,
                              column.category,
                              column.columnIndex
                            )
                          : PROPOSAL_LABELS[column.proposal]}
                  </strong>
                  <span
                    className={
                      rowState(column.columnIndex) === "chosen"
                        ? "sx-d026-preview-state is-chosen"
                        : "sx-d026-preview-state"
                    }
                  >
                    {rowState(column.columnIndex) === "chosen"
                      ? "Tratamiento elegido"
                      : "Por confirmar"}
                  </span>
                </li>
              ))}
            </ul>
            <p className="sx-d026-reason">
              <strong>Información clínica</strong>
              Diagnósticos, tratamientos, analíticas y escalas permanecen como propuesta de
              conservación, sujetos a comprobación de privacidad.
            </p>
            <p className="sx-d026-aside-count">
              <span>Campos sin señales detectadas</span>
              <strong>{remaining.length}</strong>
            </p>
            <p className="sx-d026-aside-count">
              <span>Revisión de texto libre</span>
              <strong>
                {freeTextReviewCount > 0 ? `${freeTextReviewCount} pendiente` : "Sin señales"}
              </strong>
            </p>
            <p className="sx-d026-flag">
              Un archivo seudonimizado sigue siendo dato personal. La revisión es orientativa y no
              equivale a una garantía de seguridad.
            </p>
          </section>
          {configurationSummary}
        </aside>
      </div>
    </div>
  );
}
