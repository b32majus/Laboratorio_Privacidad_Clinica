/**
 * D-026 B2.2a bounded bridge from advisory exception signals to the canonical
 * V4 configuration transitions. Inventory is re-derived from the job and
 * never grants a treatment by itself.
 */
import {
  overrideColumnAction,
  overrideColumnClass,
  setStructuredDateRole,
  StructuredConfigurationError,
  type StructuredConfiguration,
} from "./configuration";
import { deriveExceptionInventory, type ExceptionCategory } from "./exception-inventory.d026";

export type ExceptionTreatment =
  | "keep"
  | "birth-year"
  | "care-year"
  | "remove"
  | "reuse-study-id"
  | "pseudonymize"
  | "generalize-entity"
  | "date-policy"
  | "process-as-text"
  | "age-band-5"
  | "age-band-10"
  | "age-band-15"
  | "age-band-20";

/** Preserve only bounded, literal specialty labels; an arbitrary name in a
 * Servicio column must not acquire a new shortcut to KEEP. */
const serviceKey = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[_ -]+/g, " ");
const SERVICE_LABELS = new Set([
  "alergologia",
  "anestesiologia",
  "anestesia",
  "aparato digestivo",
  "cardiologia",
  "cirugia general",
  "cirugia general y del aparato digestivo",
  "cirugia cardiovascular",
  "cirugia toracica",
  "cirugia vascular",
  "dermatologia",
  "digestivo",
  "endocrinologia",
  "endocrinologia y nutricion",
  "farmacia hospitalaria",
  "geriatria",
  "ginecologia",
  "obstetricia y ginecologia",
  "hematologia",
  "medicina familiar y comunitaria",
  "atencion primaria",
  "medicina interna",
  "medicina intensiva",
  "medicina preventiva",
  "medicina nuclear",
  "nefrologia",
  "neumologia",
  "neurocirugia",
  "neurologia",
  "odontologia",
  "oftalmologia",
  "oncologia",
  "oncologia medica",
  "oncologia radioterapica",
  "otorrinolaringologia",
  "pediatria",
  "psiquiatria",
  "radiologia",
  "rehabilitacion",
  "reumatologia",
  "traumatologia",
  "cirugia ortopedica y traumatologia",
  "urgencias",
  "urologia",
  "cuidados intensivos",
  "enfermeria",
  "fisioterapia",
  "nutricion",
  "salud mental",
  "anatomia patologica",
  "microbiologia",
  "analisis clinicos",
]);
export function serviceKeepEligible(
  configuration: StructuredConfiguration,
  index: number
): boolean {
  if (
    !["servicio", "servicio clinico", "servicio asistencial"].includes(
      serviceKey(configuration.grid.headers[index])
    )
  )
    return false;
  const values = configuration.grid.rows
    .map((row) => row[index])
    .filter((value) => value !== null && value !== undefined && value !== "");
  return (
    values.length > 0 &&
    values.every((value) => typeof value === "string" && SERVICE_LABELS.has(serviceKey(value)))
  );
}

function assertIndex(configuration: StructuredConfiguration, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= configuration.columns.length) {
    throw new StructuredConfigurationError(
      "unknown-column",
      `Unknown column index ${String(index)}.`
    );
  }
}

function treatmentOptions(
  configuration: StructuredConfiguration,
  index: number,
  category: ExceptionCategory
): readonly ExceptionTreatment[] {
  const column = configuration.columns[index];
  if (configuration.groupClassifiedIndices.includes(index) || column.effectiveAction === "study-id")
    return [];
  if (category === "birth-date" || category === "care-date") {
    if (
      column.dateRole !== "none" &&
      column.dateRole !== (category === "birth-date" ? "birth" : "visit")
    )
      return ["date-policy", "remove"];
    if (column.dateRole !== "none")
      return category === "birth-date"
        ? ["date-policy", "birth-year", "remove"]
        : ["date-policy", "care-year", "remove"];
    const role = category === "birth-date" ? "birth" : "visit";
    const assignedElsewhere = Object.entries(configuration.dateRoles).some(
      ([key, value]) => Number(key) !== index && value === role
    );
    return category === "birth-date"
      ? assignedElsewhere
        ? ["birth-year", "remove"]
        : ["date-policy", "birth-year", "remove"]
      : ["date-policy", "care-year", "remove"];
  }
  if (column.actionLocked) return [];
  switch (category) {
    case "patient-id":
      if (
        configuration.patientId.status === "resolved" &&
        configuration.patientId.columnIndex !== index &&
        column.effectiveClass === "identifier" &&
        !configuration.groupClassifiedIndices.includes(index)
      )
        return ["remove", "reuse-study-id"];
      return ["remove"];
    case "episode-id":
      return ["pseudonymize", "remove"];
    case "patient-name":
    case "direct-contact":
      return ["remove"];
    case "professional":
      return ["pseudonymize", "remove"];
    case "clinical-service":
      return serviceKeepEligible(configuration, index)
        ? ["keep", "remove"]
        : column.inferredType === "text"
          ? ["process-as-text", "remove"]
          : ["remove"];
    case "clinical-text":
      return column.inferredType === "text" ? ["process-as-text", "remove"] : ["remove"];
    case "disposable-location":
      return ["remove"];
    case "center":
      return ["pseudonymize", "generalize-entity", "remove"];
    case "locality":
      return ["pseudonymize", "generalize-entity", "remove"];
    case "age":
      return ["age-band-5", "age-band-10", "age-band-15", "age-band-20", "remove"];
    case "free-text":
    case "uncertain":
    case "no-signal":
      // Explicit removal is always a loss-only choice. Text review never
      // grants KEEP; it still requires the current per-cell review and gate.
      return column.inferredType === "text" &&
        (column.allowedActions.includes("process-as-text") ||
          (column.effectiveAction === "keep" && column.requiresReview))
        ? ["process-as-text", "remove"]
        : ["remove"];
    default:
      return [];
  }
}

function deriveAvailable(
  configuration: StructuredConfiguration,
  index: number
): readonly ExceptionTreatment[] {
  assertIndex(configuration, index);
  const inventory = deriveExceptionInventory(configuration);
  if (!inventory.coverage.complete) return [];
  const record = inventory.columns[index];
  if (!record || record.columnIndex !== index) {
    return [];
  }
  return Object.freeze([...treatmentOptions(configuration, index, record.category)]);
}

/** Productive choices currently supported by the canonical V4 operators. */
export function availableExceptionTreatments(
  configuration: StructuredConfiguration,
  index: number
): readonly ExceptionTreatment[] {
  return deriveAvailable(configuration, index);
}

/** One inventory pass for rendering all choices, rather than rescanning each column. */
export function exceptionTreatmentOptions(
  configuration: StructuredConfiguration
): readonly (readonly ExceptionTreatment[])[] {
  const inventory = deriveExceptionInventory(configuration);
  return Object.freeze(
    configuration.columns.map((column, index) => {
      const record = inventory.columns[index];
      return Object.freeze(
        inventory.coverage.complete && record?.columnIndex === column.columnIndex
          ? [...treatmentOptions(configuration, index, record.category)]
          : []
      );
    })
  );
}

/** Apply exactly one advertised treatment through existing V4 authorities. */
export function applyExceptionTreatment(
  configuration: StructuredConfiguration,
  index: number,
  treatment: ExceptionTreatment
): StructuredConfiguration {
  assertIndex(configuration, index);
  if (!deriveAvailable(configuration, index).includes(treatment)) {
    throw new StructuredConfigurationError(
      "invalid-action",
      `Treatment "${String(treatment)}" is not available for this column.`
    );
  }
  const category = deriveExceptionInventory(configuration).columns[index].category;
  switch (treatment) {
    case "keep":
      return overrideColumnAction(
        overrideColumnClass(configuration, index, "quasi-identifier"),
        index,
        "keep"
      );
    case "birth-year":
    case "care-year":
      return overrideColumnAction(
        overrideColumnClass(
          setStructuredDateRole(configuration, index, "none"),
          index,
          "quasi-identifier"
        ),
        index,
        treatment
      );
    case "remove":
      if (category === "birth-date" || category === "care-date") {
        const cleared = setStructuredDateRole(configuration, index, "none");
        return overrideColumnAction(
          overrideColumnClass(cleared, index, "quasi-identifier"),
          index,
          "remove"
        );
      }
      return category === "age" ||
        category === "professional" ||
        category === "center" ||
        category === "locality" ||
        category === "free-text" ||
        category === "clinical-text" ||
        category === "clinical-service" ||
        category === "disposable-location"
        ? overrideColumnAction(
            overrideColumnClass(configuration, index, "quasi-identifier"),
            index,
            "remove"
          )
        : overrideColumnAction(
            overrideColumnClass(configuration, index, "identifier"),
            index,
            "remove"
          );
    case "pseudonymize":
      if (category === "episode-id")
        return overrideColumnAction(
          overrideColumnClass(configuration, index, "quasi-identifier"),
          index,
          "pseudonymize"
        );
      return category === "professional" || category === "center" || category === "locality"
        ? overrideColumnAction(
            overrideColumnClass(configuration, index, "quasi-identifier"),
            index,
            "pseudonymize-entity"
          )
        : overrideColumnAction(configuration, index, "pseudonymize");
    case "generalize-entity":
      return overrideColumnAction(
        overrideColumnClass(configuration, index, "quasi-identifier"),
        index,
        "generalize-entity"
      );
    case "reuse-study-id":
      return overrideColumnAction(
        overrideColumnClass(configuration, index, "identifier"),
        index,
        "reuse-study-id"
      );
    case "date-policy":
      if (configuration.columns[index].dateRole !== "none") return configuration;
      if (
        category === "care-date" &&
        Object.entries(configuration.dateRoles).some(
          ([key, role]) => Number(key) !== index && role === "visit"
        )
      ) {
        return overrideColumnAction(
          overrideColumnClass(configuration, index, "quasi-identifier"),
          index,
          "care-date-policy"
        );
      }
      return setStructuredDateRole(
        configuration,
        index,
        category === "birth-date" ? "birth" : "visit"
      );
    case "age-band-5":
    case "age-band-10":
    case "age-band-15":
    case "age-band-20":
      return overrideColumnAction(
        overrideColumnClass(configuration, index, "quasi-identifier"),
        index,
        treatment
      );
    case "process-as-text":
      return overrideColumnAction(
        category === "clinical-text" ||
          category === "clinical-service" ||
          !configuration.columns[index].allowedActions.includes("process-as-text")
          ? overrideColumnClass(configuration, index, "quasi-identifier")
          : configuration,
        index,
        "process-as-text"
      );
  }
}

/** B2: stage the existing per-column transitions; publish only the completed configuration. */
export function applyBulkExceptionTreatment(
  configuration: StructuredConfiguration,
  indices: readonly number[],
  treatment: ExceptionTreatment
): StructuredConfiguration {
  if (
    !indices.length ||
    new Set(indices).size !== indices.length ||
    !["remove", "pseudonymize", "process-as-text"].includes(treatment)
  ) {
    throw new StructuredConfigurationError("invalid-action", "Selección conjunta no válida.");
  }
  const available = exceptionTreatmentOptions(configuration);
  for (const index of indices) {
    assertIndex(configuration, index);
    if (configuration.columns[index].actionLocked || !available[index]?.includes(treatment)) {
      throw new StructuredConfigurationError(
        "invalid-action",
        "Hay columnas incompatibles en la selección. No se ha aplicado ningún cambio."
      );
    }
  }
  return indices.reduce(
    (current, index) => applyExceptionTreatment(current, index, treatment),
    configuration
  );
}
