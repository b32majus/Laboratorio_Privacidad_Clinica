import { manualKeepKind, manualKeepConfirmed } from "./manual-keep-confirmation.d026";
import { getPendingDetections, canFinalize } from "../review/review-domain";
import { assessTextResidualRisk } from "../privacy-gate/residual-risk.d026";
import { isFreeTextCellSetCurrent, type StructuredFreeTextState } from "./free-text";
import { clinicalRecommendations } from "./clinical-recommendations.d026";
import { availableExactStructuredTreatment } from "./exact-clinical.d026";
import {
  ClinicalPreservationPanel,
  type ClinicalPreservationControls,
} from "./ClinicalPreservationPanel.d026";
import { useMemo, useState, type ReactElement } from "react";

import {
  deriveExceptionInventory,
  type ExceptionCategory,
  type ExceptionColumnRecord,
  type ExceptionProposal,
} from "./exception-inventory.d026";
import {
  STRUCTURED_COLUMN_CLASSES,
  STRUCTURED_DATE_ROLES,
  type StructuredConfiguration,
  type ColumnClass,
  type StructuredAction,
  type StructuredDateRole,
} from "./configuration";
import type { PrivacyPolicyId } from "../domain/job";
import { ageBandActionAllowed } from "./age-band.d026";
import { resolveStructuredDateAgePolicy } from "./date-age-policy";
import { exceptionTreatmentOptions, type ExceptionTreatment } from "./exception-treatment.d026";

const PAGE_SIZE = 50;
const TREATMENT_LABELS: Readonly<Record<ExceptionTreatment, string>> = {
  remove: "Eliminar",
  keep: "Conservar",
  "birth-year": "Conservar únicamente el año",
  "care-year": "Conservar únicamente el año",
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
  "clinical-service": "Servicio clínico",
  "clinical-text": "Información clínica",
  "disposable-location": "Dato prescindible",
  "episode-id": "Código de episodio",
  locality: "Localidad",
  age: "Edad · exacta o intervalo",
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
  { label: "Identidad del paciente", categories: ["patient-id", "patient-name", "episode-id"] },
  { label: "Contacto y documentos", categories: ["direct-contact", "disposable-location"] },
  { label: "Profesionales y centros", categories: ["professional", "center", "locality"] },
  { label: "Información clínica", categories: ["clinical-service", "clinical-text"] },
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
  readonly onOverrideClass?: (index: number, value: ColumnClass) => void;
  readonly onOverrideAction?: (index: number, value: StructuredAction) => void;
  readonly onSetDateRole?: (index: number, value: StructuredDateRole) => void;
  readonly clinicalPreservation?: ClinicalPreservationControls;
  readonly freeText?: StructuredFreeTextState | null;
};

export function StructuredClinicalExceptions({
  configuration,
  policyId,
  onTreatment,
  onBulkTreatment,
  identityPanel,
  configurationSummary,
  advancedPanel,
  onOverrideClass,
  onOverrideAction,
  onSetDateRole,
  clinicalPreservation,
  freeText,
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

  // Canonical choices must remain visible after returning to Configure;
  // the transient list is not a second source of treatment state.
  const manualIndices = useMemo(
    () =>
      new Set([
        ...manual,
        ...inventory.columns
          .filter(
            (column) =>
              !column.requiresAttention &&
              (configuration.columns[column.columnIndex].overridden ||
                configuration.columns[column.columnIndex].actionSource === "explicit" ||
                configuration.columns[column.columnIndex].actionLocked)
          )
          .map((column) => column.columnIndex),
      ]),
    [manual, inventory, configuration]
  );
  const manualColumns = inventory.columns.filter((column) => manualIndices.has(column.columnIndex));
  const detections = inventory.columns.filter(
    (column) => column.requiresAttention && !manualIndices.has(column.columnIndex)
  );
  const remaining = inventory.columns.filter(
    (column) => !column.requiresAttention && !manualIndices.has(column.columnIndex)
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
  const extraActions = (index: number): readonly StructuredAction[] => {
    const current = configuration.columns[index];
    if (
      !onOverrideAction ||
      current.actionLocked ||
      configuration.groupClassifiedIndices.includes(index) ||
      (inventory.columns[index]?.category !== "uncertain" && !manualIndices.has(index))
    )
      return [];
    return current.allowedActions.filter(
      (action) =>
        action !== "review-required" &&
        action !== "study-id" &&
        action !== "date-policy" &&
        (action !== "keep" ||
          (inventory.columns[index]?.category === "no-signal" &&
            (current.inferredType === "number" || current.inferredType === "boolean") &&
            current.overridden)) &&
        !treatments[index]?.includes(action as ExceptionTreatment)
    );
  };
  const manualKeepStatus = (index: number) => {
    const scope = clinicalPreservation?.scope;
    if (!scope || manualKeepKind(configuration, index, inventory.columns[index]) === null)
      return null;
    return manualKeepConfirmed(configuration, index, {
      jobId: scope.jobId,
      policyId: scope.plan.policyId,
    })
      ? "confirmed"
      : "pending";
  };
  const displayedOptions = (index: number): readonly (ExceptionTreatment | StructuredAction)[] => [
    ...new Set([
      ...(treatments[index] ?? []),
      ...extraActions(index),
      ...(manualKeepStatus(index) !== null ? ["keep" as const] : []),
    ]),
  ];
  const selectedTreatment = (index: number): ExceptionTreatment | StructuredAction | null => {
    const current = configuration.columns[index];
    if (
      current.effectiveAction === "care-date-policy" ||
      (current.actionLocked && current.effectiveAction === "date-policy")
    )
      return "date-policy";
    if (current.overridden || current.actionSource === "explicit") {
      if (
        current.effectiveAction === "pseudonymize-entity" &&
        treatments[index]?.includes("pseudonymize")
      )
        return "pseudonymize";
      if (current.effectiveAction === "generalize-entity") return "generalize-entity";
      return displayedOptions(index).includes(current.effectiveAction)
        ? current.effectiveAction
        : null;
    }
    return null;
  };
  const treatmentLabel = (
    treatment: ExceptionTreatment | StructuredAction,
    category: ExceptionCategory,
    index: number
  ): string => {
    const label =
      treatment === "process-as-text" &&
      (category === "clinical-text" || category === "clinical-service")
        ? "Conservar tras comprobación local"
        : treatment === "keep" && manualKeepStatus(index) === "confirmed"
          ? "Conservar · confirmado por el profesional"
          : treatment === "keep" && !treatments[index]?.includes("keep")
            ? "Conservar, sujeto a comprobación"
            : treatment === "pseudonymize-entity"
              ? "Seudonimizar por categoría"
              : (TREATMENT_LABELS[treatment as ExceptionTreatment] ?? treatment);
    if (!ageBandActionAllowed(treatment, policyId))
      return `${label} · No permitido por la política`;
    if (treatment !== "date-policy" || policyId === undefined) return label;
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
    if (manualKeepStatus(index) === "pending") return "pending";
    if (
      configuration.columns[index].effectiveAction === "keep" &&
      configuration.columns[index].requiresReview
    )
      return "pending";
    return selectedTreatment(index) === null ? "pending" : "chosen";
  };
  const reconfirmationChoices = useMemo(
    () =>
      (clinicalPreservation?.reconfirmationChoices ?? []).filter(
        (c) => !manualIndices.has(c.index)
      ),
    [clinicalPreservation?.reconfirmationChoices, manualIndices]
  );
  const recommendations = useMemo(
    () =>
      clinicalPreservation?.onApplyRecommendations
        ? clinicalRecommendations(
            clinicalPreservation.scope,
            new Set([...manualIndices, ...reconfirmationChoices.map((c) => c.index)]),
            new Set([
              ...(clinicalPreservation.decision?.columns.map((c) => c.columnIndex) ?? []),
              ...(clinicalPreservation.exactDecisions?.map((c) => c.columnIndex) ?? []),
            ])
          )
        : [],
    [clinicalPreservation, manualIndices, reconfirmationChoices]
  );
  const exactRecommendations = recommendations.filter(
    (c) => c.action === "exact-age" || c.action === "exact-care-date"
  );
  const compatibleClinicalRecommendations = recommendations.filter(
    (c) => c.action === "preserve-clinical"
  );
  const recommendedByIndex = new Map(
    [...recommendations, ...reconfirmationChoices].map((c) => [c.index, c.action])
  );
  const recommendationLabel = (index: number, category: ExceptionCategory): string => {
    const recommended = recommendedByIndex.get(index);
    return recommended === undefined
      ? PROPOSAL_LABELS[inventory.columns[index].proposal]
      : recommended === "exact-age"
        ? "Propuesta: conservar edad exacta"
        : recommended === "exact-care-date"
          ? "Propuesta: conservar fecha exacta"
          : recommended === "preserve-clinical"
            ? "Propuesta: conservar"
            : `Propuesta: ${treatmentLabel(recommended, category, index).toLocaleLowerCase("es")}`;
  };
  const detectionGroups = DETECTION_GROUPS.map((group) => ({
    label: group.label,
    columns: detections.filter((column) => group.categories.includes(column.category)),
  })).filter((group) => group.columns.length > 0);
  const groupsOpenByDefault = detections.length <= 8;
  const proposalSummary = [...detections, ...manualColumns];
  const freeTextReviewCount = configuration.columns.filter(
    (column) => column.effectiveAction === "process-as-text"
  ).length;

  const textReviewSummary = useMemo(() => {
    if (freeTextReviewCount === 0) return "Ninguna columna configurada para analizar";
    if (
      !freeText ||
      !isFreeTextCellSetCurrent(configuration, freeText, policyId ?? freeText.policyId)
    )
      return `${freeTextReviewCount} columnas por analizar`;
    const failures = freeText.cells.filter((c) => !c.ok).length;
    const pending = freeText.cells.reduce(
      (n, c) => n + (c.ok ? getPendingDetections(c.session).length : 0),
      0
    );
    const residual = freeText.cells.filter(
      (c) =>
        c.ok &&
        canFinalize(c.session) &&
        !assessTextResidualRisk(c.session, freeText.policyId).checksPassed
    ).length;
    return (
      `${freeText.cells.length} celdas procesadas · ${pending} decisiones pendientes · ${failures} errores` +
      (residual ? ` · ${residual} celdas requieren comprobación de privacidad` : "")
    );
  }, [freeTextReviewCount, freeText, configuration, policyId]);

  const classLabels: Record<ColumnClass, string> = {
    identifier: "Identificador directo · eliminar",
    "quasi-identifier": "Cuasi-identificador",
    sensitive: "Dato clínico · conservar",
    insensitive: "Dato no sensible · conservar",
    unknown: "Sin determinar",
  };
  const dateLabels: Record<StructuredDateRole, string> = {
    none: "Sin rol de fecha",
    visit: "Fecha asistencial",
    birth: "Fecha de nacimiento",
  };
  const renderResolution = (column: ExceptionColumnRecord) => {
    const index = column.columnIndex;
    const current = configuration.columns[index];
    if (
      current.effectiveAction === "study-id" ||
      configuration.groupClassifiedIndices.includes(index) ||
      (!onOverrideClass && !onSetDateRole)
    )
      return null;
    const canClassifyAsPreserved =
      column.category === "no-signal" &&
      (current.inferredType === "number" || current.inferredType === "boolean");
    const classAllowed = (value: ColumnClass) =>
      value === current.effectiveClass ||
      (value !== "sensitive" && value !== "insensitive") ||
      canClassifyAsPreserved;
    const run = (change: () => void) => {
      setAcknowledged(false);
      setTreatmentError(false);
      try {
        change();
      } catch {
        setTreatmentError(true);
      }
    };
    return (
      <details className="sx-d026-inline-resolution">
        <summary>Precisar variable</summary>
        {onOverrideClass && !current.actionLocked && (
          <label className="sx-d026-inline-field">
            Tipo de dato
            <select
              className="sx-d026-field"
              aria-label={`Tipo de dato ${header(index)}`}
              value={current.effectiveClass}
              onChange={(e) => {
                const value = e.target.value as ColumnClass;
                if (STRUCTURED_COLUMN_CLASSES.includes(value) && classAllowed(value))
                  run(() => onOverrideClass(index, value));
              }}
            >
              {STRUCTURED_COLUMN_CLASSES.map((value) => (
                <option key={value} value={value} disabled={!classAllowed(value)}>
                  {classLabels[value]}
                </option>
              ))}
            </select>
          </label>
        )}
        {onSetDateRole && (
          <label className="sx-d026-inline-field">
            Significado temporal
            <select
              className="sx-d026-field"
              aria-label={`Significado temporal ${header(index)}`}
              value={current.dateRole}
              onChange={(e) =>
                run(() => onSetDateRole(index, e.target.value as StructuredDateRole))
              }
            >
              {STRUCTURED_DATE_ROLES.map((role) => (
                <option key={role} value={role}>
                  {dateLabels[role]}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="sx-d026-hint">
          Tratamiento vigente:{" "}
          {current.effectiveAction === "keep"
            ? "Conservar, sujeto a comprobación"
            : current.effectiveAction === "review-required"
              ? "Pendiente"
              : current.effectiveAction === "date-policy"
                ? "Política de fechas"
                : (TREATMENT_LABELS[current.effectiveAction as ExceptionTreatment] ??
                  current.effectiveAction)}
          . No autoriza la salida.
        </span>
      </details>
    );
  };
  const compactTreatmentLabel = (
    treatment: ExceptionTreatment | StructuredAction,
    category: ExceptionCategory,
    index: number
  ) => {
    const full = treatmentLabel(treatment, category, index);
    if (!ageBandActionAllowed(treatment, policyId))
      return (
        "No permitido · " +
        (treatment.startsWith("age-band-")
          ? treatment.slice(9) + " años"
          : treatment === "birth-year" || treatment === "care-year"
            ? "Solo año"
            : full)
      );
    if (
      treatment === "process-as-text" &&
      (category === "clinical-text" || category === "clinical-service")
    )
      return "Conservar y revisar";
    if (treatment === "birth-year" || treatment === "care-year") return "Solo año";
    if (treatment.startsWith("age-band-")) return "Intervalo " + treatment.slice(9) + " años";
    if (treatment === "date-policy" && full.startsWith("Desplazar")) return "Desplazar fechas";
    if (treatment === "date-policy" && full.startsWith("Convertir")) return "Intervalo de edad";
    if (treatment === "keep" && manualKeepStatus(index) === "confirmed") return "Conservar";
    if (treatment === "keep" && manualKeepStatus(index) === "pending") return "Por confirmar";
    if (treatment === "keep" && full.includes("comprobación")) return "Conservar y revisar";
    if (treatment === "reuse-study-id") return "Mismo ID de estudio";
    return full;
  };
  const renderTreatment = (column: ExceptionColumnRecord) => {
    const index = column.columnIndex;
    const selected = selectedTreatment(index);
    const exact = confirmedExact(index);
    // Keep the full label where the compact control would lose meaning, or
    // show the pending proposal. Avoid duplicating an already readable label.
    const fullDescription = exact
      ? exact.treatment === "exact-age"
        ? "Mantiene la edad original sin agrupar, tras confirmación específica."
        : "Mantiene día, mes y año tras confirmación específica."
      : selected
        ? treatmentLabel(selected, column.category, index)
        : recommendationLabel(index, column.category);
    const description =
      !exact &&
      selected &&
      compactTreatmentLabel(selected, column.category, index) === fullDescription
        ? null
        : fullDescription;
    return (
      <>
        {configuration.columns[column.columnIndex].effectiveAction === "study-id" ? (
          <span className="sx-d026-proposal">ID_ESTUDIO · identificación seleccionada</span>
        ) : displayedOptions(column.columnIndex).length > 0 ||
          exactOptions.has(column.columnIndex) ? (
          <select
            className="sx-d026-field"
            aria-label={`Tratamiento ${header(column.columnIndex)}`}
            aria-describedby={
              description ? `treatment-description-${column.columnIndex}` : undefined
            }
            value={
              confirmedExact(column.columnIndex)?.treatment ??
              selectedTreatment(column.columnIndex) ??
              ""
            }
            onChange={(event) => {
              const raw = event.target.value;
              const exact = exactOptions.get(column.columnIndex);
              if (raw === "" && confirmedExact(column.columnIndex)) {
                setTreatmentError(
                  !clinicalPreservation?.onUndoExact?.(
                    clinicalPreservation.scope,
                    column.columnIndex
                  )
                );
                return;
              }
              if (
                (raw === "exact-age" || raw === "exact-care-date") &&
                raw === exact &&
                clinicalPreservation?.onConfirmExact
              ) {
                setAcknowledged(false);
                setTreatmentError(
                  !clinicalPreservation.onConfirmExact(
                    clinicalPreservation.scope,
                    column.columnIndex,
                    raw
                  )
                );
                return;
              }
              const choice = event.target.value as ExceptionTreatment | StructuredAction;
              if (
                !displayedOptions(column.columnIndex).includes(choice) ||
                !ageBandActionAllowed(choice, policyId)
              )
                return;
              setAcknowledged(false);
              setTreatmentError(false);
              try {
                if (treatments[column.columnIndex]?.includes(choice as ExceptionTreatment))
                  onTreatment?.(column.columnIndex, choice as ExceptionTreatment);
                else if (extraActions(column.columnIndex).includes(choice as StructuredAction))
                  onOverrideAction?.(column.columnIndex, choice as StructuredAction);
              } catch {
                setTreatmentError(true);
              }
            }}
          >
            <option value="" disabled={!confirmedExact(column.columnIndex)}>
              {confirmedExact(column.columnIndex) ? "Deshacer exacta" : "Elegir tratamiento"}
            </option>
            {exactOptions.has(column.columnIndex) && !manual.has(column.columnIndex) && (
              <option value={exactOptions.get(column.columnIndex)}>
                {exactOptions.get(column.columnIndex) === "exact-age"
                  ? "Conservar edad exacta"
                  : "Conservar fecha exacta"}
              </option>
            )}
            {displayedOptions(column.columnIndex).map((treatment) => (
              <option
                key={treatment}
                value={treatment}
                disabled={!ageBandActionAllowed(treatment, policyId)}
              >
                {compactTreatmentLabel(treatment, column.category, column.columnIndex)}
              </option>
            ))}
          </select>
        ) : selectedTreatment(column.columnIndex) === "date-policy" ? (
          <span className="sx-d026-proposal">
            {treatmentLabel("date-policy", column.category, column.columnIndex)}
          </span>
        ) : (
          <span className="sx-d026-proposal">{PROPOSAL_LABELS[column.proposal]}</span>
        )}
        {description &&
          (displayedOptions(column.columnIndex).length > 0 ||
            exactOptions.has(column.columnIndex)) &&
          configuration.columns[column.columnIndex].effectiveAction !== "study-id" && (
            <span
              className="sx-d026-hint sx-d026-treatment-description"
              id={`treatment-description-${column.columnIndex}`}
            >
              {description}
            </span>
          )}
        {selectedTreatment(column.columnIndex) === "process-as-text" && (
          <span className="sx-d026-hint">
            Se comprobarán las celdas al continuar. Solo se revisan los hallazgos; el contenido
            clínico se conserva.
          </span>
        )}
        {(column.category === "uncertain" || manualIndices.has(column.columnIndex)) &&
          renderResolution(column)}
      </>
    );
  };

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
      <div className="sx-d026-layout">
        <div className="sx-d026-main">
          <section className="sx-d026-card" aria-label="Campos detectados">
            <div className="sx-d026-section-heading">
              <div>
                <p className="sx-d026-eyebrow">2 · Campos detectados</p>
                <h2>Revisa solo lo que necesita atención</h2>
                <p className="sx-d026-hint">
                  Los identificadores del paciente se configuran arriba. Elige un tratamiento por
                  campo. Las columnas dudosas se precisan aquí mismo; el texto libre se analiza al
                  continuar. Cada grupo muestra cuántas columnas siguen por confirmar: son
                  elecciones de este configurador, no una autorización de salida ni el número exacto
                  de bloqueos.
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
                No se pudo completar la confirmación. Revisa los tratamientos elegidos y las
                confirmaciones pendientes antes de continuar.
              </p>
            )}
            {reconfirmationChoices.length > 0 && clinicalPreservation?.onApplyRecommendations && (
              <div
                className="sx-d026-reason"
                aria-label="Elecciones anteriores pendientes de reconfirmar"
              >
                <strong>Elecciones anteriores guardadas como borrador</strong>
                <p>
                  La configuración cambió. Estas elecciones compatibles no se han perdido, pero no
                  autorizan la salida hasta volver a confirmarlas.
                </p>
                <ul className="sx-d026-proposal-list">
                  {reconfirmationChoices.map((c) => (
                    <li key={c.index}>
                      <span>{header(c.index)}</span>
                      <strong>
                        {c.action === "exact-age"
                          ? "Edad exacta"
                          : c.action === "exact-care-date"
                            ? "Fecha exacta"
                            : "Conservar dato clínico"}
                      </strong>
                    </li>
                  ))}
                </ul>
                <p>
                  Los datos exactos pueden aumentar el riesgo de reidentificación. Puedes cambiar su
                  precisión antes de confirmar.
                </p>
                <button
                  className="sx-d026-button"
                  type="button"
                  onClick={() => {
                    setAcknowledged(false);
                    setTreatmentError(false);
                    if (
                      !clinicalPreservation.onApplyRecommendations?.(
                        clinicalPreservation.scope,
                        [...manualIndices],
                        reconfirmationChoices
                          .filter((c) => c.action !== "preserve-clinical")
                          .map((c) => c.index),
                        "reconfirm"
                      )
                    )
                      setTreatmentError(true);
                  }}
                >
                  Reconfirmar las elecciones indicadas
                </button>
              </div>
            )}
            {recommendations.length > 0 && clinicalPreservation?.onApplyRecommendations && (
              <div className="sx-d026-reason">
                <strong>{recommendations.length} propuestas compatibles</strong>
                <p>
                  Conservar información clínica, tratar identificadores y eliminar datos
                  prescindibles según las propuestas. Las elecciones que ya has realizado no
                  cambian. Las cadenas clínicas se comprueban localmente al continuar.
                </p>
                {compatibleClinicalRecommendations.length > 0 && (
                  <p>
                    <strong>Conservar valores clínicos compatibles:</strong>{" "}
                    {compatibleClinicalRecommendations.map((c) => header(c.index)).join(", ")}.
                    Confirma solo si reconoces su significado clínico.
                  </p>
                )}
                {exactRecommendations.length > 0 && (
                  <div aria-label="Datos que se conservarán exactos">
                    <p>
                      <strong>Se conservarán sin reducir la precisión:</strong>
                    </p>
                    <ul className="sx-d026-proposal-list">
                      {exactRecommendations.map((c) => (
                        <li key={c.index}>
                          <span>{header(c.index)}</span>
                          <strong>
                            {c.action === "exact-age" ? "Edad exacta" : "Fecha exacta"}
                          </strong>
                        </li>
                      ))}
                    </ul>
                    <p>
                      Estos valores pueden aumentar el riesgo de reidentificación. Si prefieres
                      reducir la precisión, elige un intervalo de edad o una precisión menor de
                      fecha en «Edad y fechas» antes de aplicar.
                    </p>
                  </div>
                )}
                <button
                  type="button"
                  className="sx-d026-button"
                  onClick={() => {
                    setTreatmentError(false);
                    setAcknowledged(false);
                    if (
                      !clinicalPreservation.onApplyRecommendations?.(
                        clinicalPreservation.scope,
                        [...manualIndices],
                        exactRecommendations.map((c) => c.index)
                      )
                    )
                      setTreatmentError(true);
                  }}
                >
                  {exactRecommendations.length > 0
                    ? "Aplicar propuestas recomendadas y confirmar datos exactos indicados"
                    : "Aplicar propuestas recomendadas"}
                </button>
              </div>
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
                    : group.label === "Texto libre" || group.label === "Información clínica"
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
                      <small>
                        {group.columns.length} {group.columns.length === 1 ? "columna" : "columnas"}
                      </small>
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
                          {group.label === "Información clínica"
                            ? "Conservar tras comprobación local"
                            : TREATMENT_LABELS[bulkAction]}{" "}
                          · {compatible.length} columnas compatibles pendientes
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
                          Confirmar{" "}
                          {group.label === "Información clínica"
                            ? "conservar tras comprobación local"
                            : TREATMENT_LABELS[bulkAction].toLocaleLowerCase("es")}{" "}
                          en {compatible.length} columnas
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
                          {(column.category === "uncertain" || column.category === "free-text") &&
                            selectedTreatment(column.columnIndex) !== "remove" && (
                              <span className="sx-d026-hint">
                                {column.reasons
                                  .map((reason) => REVIEW_REASON_LABELS[reason])
                                  .filter(Boolean)
                                  .join(" ") || "La detección requiere una comprobación adicional."}
                              </span>
                            )}
                        </div>
                        <div className="sx-d026-signal-controls">{renderTreatment(column)}</div>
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
                  <span>Excepción añadida manualmente</span>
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
                </div>
                <div className="sx-d026-signal-controls">
                  {renderTreatment(column)}
                  {rowState(column.columnIndex) === "pending" && (
                    <button
                      type="button"
                      aria-label={`Deshacer ${header(column.columnIndex)}`}
                      onClick={() => undo(column.columnIndex)}
                    >
                      Quitar de la lista
                    </button>
                  )}
                </div>
              </div>
            ))}
            <p className="sx-d026-hint">
              El texto libre seleccionado se revisa antes de autorizar una salida. Las columnas
              eliminadas no se incluyen en el resultado.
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
            <ClinicalPreservationPanel controls={clinicalPreservation} excluded={manualIndices} />
          )}
          {advancedPanel}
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
            <p className="sx-d026-aside-count sx-d026-text-review-status">
              <span>Revisión de texto libre</span>
              <strong>{textReviewSummary}</strong>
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
