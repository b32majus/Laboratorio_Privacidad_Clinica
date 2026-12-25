import { hasDirectSignal } from "./direct-signal.d026";
/**
 * D-026 B1 advisory exception inventory for V4 structured ingest
 * (SPEC_PRIVACIDAD_CLINICA_POR_EXCEPCIONES_D026_20261124 §4-§5).
 *
 * This module detects review signals column by column and proposes a
 * treatment; it never executes a treatment, never changes the V4
 * configuration and never turns an unknown column into a safe one. The
 * returned inventory is advisory: `no-signal` is a proposal, not a
 * certification, it never resolves identity and it never authorizes export.
 *
 * Coverage is structural only: every matrix position (blank cells included)
 * is inspected by the header/type/content rules below, not by a complete
 * semantic detector. A bounded `maxCells` budget can only make coverage
 * *less* complete: when the budget is exceeded every column is reported
 * `uncertain`/`review`, even the positions that were inspected.
 *
 * Cell values are memory-only (D-013): they are read to derive structural
 * flags and content-signal codes and then discarded. No cell value and no
 * header text is retained in the result, and nothing is logged.
 */
import {
  detectColumnContentSignals,
  isCenterWardHeader,
  matchesPatientIdHeader,
  type ColumnContentSignal,
} from "./classification";
import type { StructuredConfiguration } from "./configuration";
import { parseStructuredDateCell } from "./date-age";
import { isBlankCell, type StructuredCell } from "./grid";

/** Advisory category of one structured column (D-026 functional matrix). */
export type ExceptionCategory =
  | "patient-id"
  | "patient-name"
  | "direct-contact"
  | "professional"
  | "center"
  | "clinical-service"
  | "clinical-text"
  | "disposable-location"
  | "episode-id"
  | "locality"
  | "age"
  | "birth-date"
  | "care-date"
  | "free-text"
  | "uncertain"
  | "no-signal";

/**
 * Proposed treatment for one category. Always a *proposal* subject to human
 * confirmation: `preserve-proposed` is a proposed preservation, never a KEEP
 * certification, and `review` keeps the column explicitly unresolved.
 */
export type ExceptionProposal = "pseudonymize" | "remove" | "preserve-proposed" | "review";

/** One column's advisory inventory record (value-free and header-free). */
export type ExceptionColumnRecord = {
  readonly columnIndex: number;
  readonly category: ExceptionCategory;
  readonly proposal: ExceptionProposal;
  /** True for every category except `no-signal`. */
  readonly requiresAttention: boolean;
  /** Static codes/labels only: never a cell value or header text. */
  readonly reasons: readonly string[];
};

/** Factual matrix coverage of the structural scan. */
export type ExceptionInventoryCoverage = {
  readonly scannedCells: number;
  readonly totalCells: number;
  readonly complete: boolean;
};

/** Frozen advisory inventory; never an export/action authority. */
export type ExceptionInventory = {
  readonly columns: readonly ExceptionColumnRecord[];
  readonly coverage: ExceptionInventoryCoverage;
};

/** Options of the structural scan; `maxCells` must be an integer >= 0. */
export type ExceptionInventoryOptions = {
  readonly maxCells?: number;
  readonly recognizeDecimalComma?: boolean;
};

/** Conservative temporary bound for one structural scan. */
const DEFAULT_MAX_CELLS = 1_000_000;

/** Categories that own a header family (everything except the fallbacks). */
type HeaderFamily = Exclude<ExceptionCategory, "uncertain" | "no-signal">;

/** Header families plus the explicitly unresolved date role. */
type HeaderMatchFamily = HeaderFamily | "ambiguous-date";

/** Accepted category -> proposal mapping (D-026 functional matrix). */
const PROPOSAL_BY_CATEGORY: Readonly<Record<ExceptionCategory, ExceptionProposal>> = Object.freeze({
  "patient-id": "pseudonymize",
  "patient-name": "remove",
  "direct-contact": "remove",
  professional: "pseudonymize",
  center: "pseudonymize",
  "clinical-service": "preserve-proposed",
  "clinical-text": "preserve-proposed",
  "disposable-location": "remove",
  "episode-id": "pseudonymize",
  locality: "pseudonymize",
  age: "preserve-proposed",
  "birth-date": "review",
  "care-date": "preserve-proposed",
  "free-text": "review",
  uncertain: "review",
  "no-signal": "preserve-proposed",
});

/**
 * Delimited header phrases, already normalized (lowercase, no accents, single
 * spaces). Matching is token-prefix based so a family prefix (`NAD_…`) can
 * never silently hide a later signal and arbitrary substrings never match.
 */
const HEADER_PHRASES: readonly (readonly [HeaderMatchFamily, string])[] = [
  ["patient-id", "nhc"],
  ["patient-id", "hc"],
  ["patient-id", "historia"],
  ["patient-id", "historia clinica"],
  ["patient-id", "n historia"],
  ["patient-id", "n historia clinica"],
  ["patient-id", "no historia"],
  ["patient-id", "num historia"],
  ["patient-id", "numero historia"],
  ["patient-id", "numero de historia"],
  ["patient-id", "id paciente"],
  ["patient-id", "id de paciente"],
  ["patient-id", "id del paciente"],
  ["patient-id", "paciente id"],
  ["patient-id", "paciente identificador"],
  ["patient-id", "identificador paciente"],
  ["patient-id", "identificador de paciente"],
  ["patient-id", "num paciente"],
  ["patient-id", "numero paciente"],
  ["patient-id", "numero de paciente"],
  ["patient-id", "codigo paciente"],
  ["patient-id", "codigo de paciente"],
  ["patient-id", "patient id"],
  ["patient-id", "patient identifier"],
  ["patient-name", "nombre"],
  ["patient-name", "nombres"],
  ["patient-name", "nombre completo"],
  ["patient-name", "nombre y apellidos"],
  ["patient-name", "apellido"],
  ["patient-name", "apellidos"],
  ["patient-name", "paciente"],
  ["patient-name", "name"],
  ["patient-name", "first name"],
  ["patient-name", "last name"],
  ["patient-name", "full name"],
  ["patient-name", "surname"],
  ["patient-name", "surnames"],
  ["direct-contact", "dni"],
  ["direct-contact", "nif"],
  ["direct-contact", "nie"],
  ["direct-contact", "pasaporte"],
  ["direct-contact", "passport"],
  ["direct-contact", "documento identidad"],
  ["direct-contact", "documento de identidad"],
  ["direct-contact", "tarjeta"],
  ["direct-contact", "tarjeta sanitaria"],
  ["direct-contact", "numero tarjeta"],
  ["direct-contact", "numero de tarjeta"],
  ["direct-contact", "domicilio"],
  ["direct-contact", "direccion"],
  ["direct-contact", "address"],
  ["direct-contact", "calle"],
  ["direct-contact", "telefono"],
  ["direct-contact", "numero telefono"],
  ["direct-contact", "numero de telefono"],
  ["direct-contact", "phone"],
  ["direct-contact", "movil"],
  ["direct-contact", "mobile"],
  ["direct-contact", "tfno"],
  ["direct-contact", "correo"],
  ["direct-contact", "correo electronico"],
  ["direct-contact", "email"],
  ["direct-contact", "e mail"],
  ["direct-contact", "mail"],
  ["professional", "medico"],
  ["professional", "medica"],
  ["professional", "doctor"],
  ["professional", "doctora"],
  ["professional", "dr"],
  ["professional", "dra"],
  ["professional", "facultativo"],
  ["professional", "facultativa"],
  ["professional", "profesional"],
  ["professional", "clinician"],
  ["professional", "physician"],
  ["professional", "enfermero"],
  ["professional", "enfermera"],
  ["center", "centro"],
  ["center", "centro sanitario"],
  ["center", "hospital"],
  ["center", "clinica"],
  ["center", "servicio"],
  ["center", "planta"],
  ["center", "sala"],
  ["center", "ward"],
  ["center", "center"],
  ["center", "centre"],
  ["locality", "ciudad"],
  ["locality", "localidad"],
  ["locality", "municipio"],
  ["locality", "poblacion"],
  ["locality", "city"],
  ["locality", "town"],
  ["age", "edad"],
  ["age", "age"],
  ["age", "edad en anos"],
  ["birth-date", "fecha nacimiento"],
  ["birth-date", "fecha de nacimiento"],
  ["birth-date", "fecha nac"],
  ["birth-date", "f nac"],
  ["birth-date", "nacimiento"],
  ["birth-date", "birthdate"],
  ["birth-date", "birth date"],
  ["birth-date", "date of birth"],
  ["birth-date", "dob"],
  ["birth-date", "fnac"],
  ["care-date", "fecha visita"],
  ["care-date", "fecha de visita"],
  ["care-date", "fecha consulta"],
  ["care-date", "fecha de consulta"],
  ["care-date", "fecha alta"],
  ["care-date", "fecha de alta"],
  ["care-date", "discharge date"],
  ["care-date", "fecha ingreso"],
  ["care-date", "fecha de ingreso"],
  ["care-date", "fecha asistencial"],
  ["care-date", "fecha atencion"],
  ["care-date", "fecha de atencion"],
  ["care-date", "visit date"],
  ["care-date", "consultation date"],
  ["care-date", "admission date"],
  ["free-text", "observaciones"],
  ["free-text", "observacion"],
  ["free-text", "comentarios"],
  ["free-text", "comentario"],
  ["free-text", "notas"],
  ["free-text", "texto"],
  ["free-text", "texto libre"],
  ["free-text", "free text"],
  ["free-text", "diagnostico"],
  ["free-text", "diagnosticos"],
  ["free-text", "tratamiento"],
  ["free-text", "treatment"],
  ["free-text", "medicacion"],
  ["free-text", "patologia"],
  ["free-text", "prueba"],
  ["free-text", "resultado"],
  ["free-text", "resultados"],
  ["free-text", "procedimiento"],
  ["free-text", "motivo consulta"],
  ["free-text", "motivo de consulta"],
  ["free-text", "pcr"],
  ["free-text", "analitica"],
  ["free-text", "escala"],
  ["free-text", "comorbilidad"],
  ["ambiguous-date", "fecha"],
  ["ambiguous-date", "fechas"],
  ["ambiguous-date", "date"],
  ["ambiguous-date", "dates"],
];

type PhraseMatch = {
  readonly family: HeaderMatchFamily;
  readonly length: number;
  readonly conflict: boolean;
};

function matchHeaderTokens(tokens: readonly string[]): PhraseMatch | null {
  const found: { family: HeaderMatchFamily; length: number; start: number }[] = [];
  for (let start = 0; start < tokens.length; start += 1) {
    for (const [family, phrase] of HEADER_PHRASES) {
      const parts = phrase.split(" ");
      if (start + parts.length > tokens.length) continue;
      if (parts.every((part, i) => tokens[start + i] === part)) {
        found.push({ family, length: parts.length, start });
      }
    }
  }
  if (found.length === 0) return null;
  // Choose the most specific phrase, then compare all independent signals.
  found.sort((a, b) => b.length - a.length);
  const primary = found[0];
  const independent = found.filter(
    (match) =>
      !found.some(
        (other) =>
          other.length > match.length &&
          other.start <= match.start &&
          other.start + other.length >= match.start + match.length
      )
  );
  const families = new Set(independent.map((match) => match.family));
  // "patient" following a birth-date/name phrase is a qualifier, not a second
  // category; other identity terms remain conflicting signals.
  const qualifierOnly =
    families.size === 2 &&
    families.has("birth-date") &&
    families.has("patient-name") &&
    independent
      .filter((m) => m.family === "patient-name")
      .every((m) => m.start > 0 && tokens[m.start - 1] === "nacimiento");
  return {
    family: primary.family,
    length: primary.length,
    conflict: families.size > 1 && !qualifierOnly,
  };
}

/** Normalize case, accents and separators; empty array means a blank header. */
function normalizeHeader(header: string): readonly string[] {
  return header
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((token) => token.length > 0);
}

type HeaderState =
  | { readonly kind: "blank" }
  | { readonly kind: "duplicate" }
  | { readonly kind: "conflict" }
  | { readonly kind: "unresolved-date" }
  | { readonly kind: "family"; readonly family: HeaderFamily }
  | { readonly kind: "categorical-sex" }
  | { readonly kind: "categorical-blood" }
  | { readonly kind: "categorical-bp" }
  | { readonly kind: "unrecognised" };

/**
 * Pre-compute the per-column header state without retaining header text in any
 * result: duplicates/conflicts are reported as generic codes only.
 */
function analyseHeaders(headers: readonly string[]): readonly HeaderState[] {
  const keys = headers.map((header) => normalizeHeader(header).join(" "));
  const counts = new Map<string, number>();
  for (const key of keys) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return headers.map((header, index) => {
    const key = keys[index];
    if (key === "") return { kind: "blank" } as const;
    if ((counts.get(key) ?? 0) > 1) return { kind: "duplicate" } as const;

    if (["servicio", "servicio clinico", "servicio asistencial"].includes(key))
      return { kind: "family", family: "clinical-service" } as const;
    if (
      [
        "planta",
        "cama",
        "numero cama",
        "numero de cama",
        "codigo postal",
        "cp",
        "postal code",
        "zip code",
      ].includes(key)
    )
      return { kind: "family", family: "disposable-location" } as const;
    if (
      [
        "diagnostico",
        "diagnosticos",
        "tratamiento",
        "tratamientos",
        "medicacion",
        "medicamento",
        "medicamentos",
        "dosis",
        "alergia",
        "alergias",
        "motivo consulta",
        "motivo de consulta",
        "motivo ingreso",
        "motivo de ingreso",
      ].includes(key)
    )
      return { kind: "family", family: "clinical-text" } as const;
    if (
      [
        "codigo episodio",
        "codigo del episodio",
        "id episodio",
        "id de episodio",
        "episode id",
      ].includes(key)
    )
      return { kind: "family", family: "episode-id" } as const;
    if (["grupo sanguineo", "grupo sangre", "blood group"].includes(key))
      return { kind: "categorical-blood" } as const;
    if (["tension arterial", "presion arterial", "ta", "blood pressure"].includes(key))
      return { kind: "categorical-bp" } as const;
    if (key === "sexo" || key === "sex") return { kind: "categorical-sex" } as const;
    const match = matchHeaderTokens(key.split(" "));
    if (match !== null) {
      if (match.conflict) return { kind: "conflict" } as const;
      if (match.family === "ambiguous-date") return { kind: "unresolved-date" } as const;
      return { kind: "family", family: match.family } as const;
    }

    // V4 helpers are reused only for headers this table does not already know.
    if (matchesPatientIdHeader(header)) return { kind: "family", family: "patient-id" } as const;
    if (isCenterWardHeader(header)) return { kind: "family", family: "center" } as const;
    return { kind: "unrecognised" } as const;
  });
}

type CellKind = "text" | "number" | "boolean" | "date";

type ColumnFlags = {
  nonEmpty: boolean;
  text: boolean;
  number: boolean;
  boolean: boolean;
  date: boolean;
  signals: Set<ColumnContentSignal>;
  allSexValues: boolean;
  allBloodValues: boolean;
  allBpValues: boolean;
};

/** Literal, controlled vocabulary only; no inference of what M/F means. */
export function isControlledSexValue(cell: StructuredCell): boolean {
  return (
    typeof cell === "string" &&
    /^(?:M|F|H|V|masculino|femenino|hombre|mujer|male|female)$/iu.test(cell)
  );
}

/** Narrow literal forms; do not reinterpret blood type or blood pressure. */
export function isControlledBloodGroupValue(cell: StructuredCell): boolean {
  return (
    typeof cell === "string" &&
    /^(?:A|B|AB|0|O)(?:[ ]?(?:[+-]|Rh[ ]?[+-]|positivo|negativo))?$/iu.test(cell)
  );
}
export function isControlledBloodPressureValue(cell: StructuredCell): boolean {
  if (typeof cell !== "string") return false;
  const match = /^(\d{2,3})\s*\/\s*(\d{2,3})(?:\s*mmHg)?$/iu.exec(cell);
  return (
    !!match &&
    Number(match[1]) >= 40 &&
    Number(match[1]) <= 350 &&
    Number(match[2]) >= 20 &&
    Number(match[2]) <= 250 &&
    Number(match[1]) >= Number(match[2])
  );
}
function cellKind(cell: StructuredCell, recognizeDecimalComma = false): CellKind | null {
  if (cell === null) return null;
  if (typeof cell === "number") return Number.isFinite(cell) ? "number" : "text";
  if (typeof cell === "boolean") return "boolean";
  const trimmed = cell.trim();
  if (trimmed === "") return "text";
  if (parseStructuredDateCell(cell).kind === "parsed") return "date";
  if (Number.isFinite(Number(trimmed))) return "number";
  // Decimal-comma scalars in CSV are numeric evidence, not a KEEP decision.
  // Only canonical decimal notation; no grouping separators or exponents.
  if (
    recognizeDecimalComma &&
    /^(?:0|[1-9]\d*),\d+$/.test(trimmed) &&
    Number.isFinite(Number(trimmed.replace(",", ".")))
  )
    return "number";
  return "text";
}

/**
 * Content-signal codes of one cell, reusing the V4 detectors. Long numeric
 * values beyond the legacy 5-12 digit window stay ambiguous instead of being
 * treated as signal-free. Never returns the value itself.
 */
function cellSignals(cell: StructuredCell): readonly ColumnContentSignal[] {
  if (typeof cell === "boolean") return [];
  const raw = typeof cell === "string" ? cell.trim() : String(cell);
  if (raw === "") return [];
  const signals = detectColumnContentSignals(raw);
  if (signals.length > 0) return signals;
  if (/^\d{5,}$/.test(raw)) return ["numeric-id-like"];
  return [];
}

type ColumnResult = {
  readonly columnIndex: number;
  readonly category: ExceptionCategory;
  readonly reasons: readonly string[];
};

function uncertainResult(columnIndex: number, reasons: readonly string[]): ColumnResult {
  return { columnIndex, category: "uncertain", reasons };
}

function classifyUnrecognised(columnIndex: number, flags: ColumnFlags): ColumnResult {
  const contentReasons = [...flags.signals].map((signal) => `content:${signal}`);
  if (flags.signals.size > 0) {
    return uncertainResult(columnIndex, [...contentReasons, "content-in-unrecognised-column"]);
  }
  if (flags.date) return uncertainResult(columnIndex, ["content-unlabelled-date"]);
  if (flags.text) {
    if (flags.number || flags.boolean) return uncertainResult(columnIndex, ["mixed-value-types"]);
    return { columnIndex, category: "free-text", reasons: ["text-needs-review"] };
  }
  return { columnIndex, category: "no-signal", reasons: ["no-signal"] };
}

function classifyFamily(
  columnIndex: number,
  family: HeaderFamily,
  flags: ColumnFlags
): ColumnResult {
  const familyReason = `header:${family}`;
  const contentReasons = [...flags.signals].map((signal) => `content:${signal}`);

  if (family === "disposable-location")
    return { columnIndex, category: family, reasons: [familyReason] };
  if (!flags.nonEmpty) {
    return uncertainResult(columnIndex, [familyReason, "no-values-to-support-header"]);
  }

  if (family === "clinical-service" || family === "clinical-text") {
    if (flags.date || flags.boolean || (flags.text && flags.number))
      return uncertainResult(columnIndex, [
        familyReason,
        ...contentReasons,
        "incompatible-value-type",
      ]);
    // This is a semantic proposal, not permission to copy these cells. The
    // local text-review engine remains the productive route for arbitrary text.
    return {
      columnIndex,
      category: family,
      reasons: [
        familyReason,
        ...contentReasons,
        ...(flags.signals.size ? ["content-signal-in-clinical-column"] : []),
      ],
    };
  }
  if (family === "patient-id" || family === "direct-contact" || family === "episode-id") {
    if (flags.date || flags.boolean) {
      return uncertainResult(columnIndex, [
        familyReason,
        ...contentReasons,
        "incompatible-value-type",
      ]);
    }
    return { columnIndex, category: family, reasons: [familyReason, ...contentReasons] };
  }

  if (
    family === "patient-name" ||
    family === "professional" ||
    family === "center" ||
    family === "locality"
  ) {
    if (flags.number || flags.boolean || flags.date) {
      return uncertainResult(columnIndex, [familyReason, "incompatible-value-type"]);
    }
    if (flags.signals.size > 0) {
      return uncertainResult(columnIndex, [
        familyReason,
        ...contentReasons,
        "content-signal-incompatible-with-header",
      ]);
    }
    return { columnIndex, category: family, reasons: [familyReason] };
  }

  if (family === "age") {
    if (flags.text || flags.date || flags.boolean || flags.signals.size > 0) {
      return uncertainResult(columnIndex, [
        familyReason,
        ...contentReasons,
        "incompatible-value-type",
      ]);
    }
    return { columnIndex, category: "age", reasons: [familyReason] };
  }

  if (family === "birth-date" || family === "care-date") {
    if (flags.number || flags.boolean || flags.text) {
      return uncertainResult(columnIndex, [familyReason, "incompatible-value-type"]);
    }
    return { columnIndex, category: family, reasons: [familyReason] };
  }

  if (flags.signals.size > 0) {
    return uncertainResult(columnIndex, [
      familyReason,
      ...contentReasons,
      "content-signal-in-clinical-column",
    ]);
  }
  if (flags.date) return uncertainResult(columnIndex, ["content-unlabelled-date"]);
  if (flags.text && (flags.number || flags.boolean)) {
    return uncertainResult(columnIndex, ["mixed-value-types"]);
  }
  if (!flags.text && !flags.date) {
    return { columnIndex, category: "no-signal", reasons: ["no-signal"] };
  }
  return { columnIndex, category: "free-text", reasons: [familyReason, "text-needs-review"] };
}

function classifyColumn(columnIndex: number, state: HeaderState, flags: ColumnFlags): ColumnResult {
  switch (state.kind) {
    case "blank":
      return uncertainResult(columnIndex, ["header-blank"]);
    case "duplicate":
      return uncertainResult(columnIndex, ["header-duplicate"]);
    case "conflict":
      return uncertainResult(columnIndex, ["header-conflict"]);
    case "unresolved-date":
      return uncertainResult(columnIndex, ["header-date-role-unresolved"]);
    case "categorical-blood":
      return flags.nonEmpty && flags.allBloodValues && flags.signals.size === 0
        ? { columnIndex, category: "no-signal", reasons: ["controlled-blood-group"] }
        : uncertainResult(columnIndex, ["incompatible-value-type"]);
    case "categorical-bp":
      return flags.nonEmpty && flags.allBpValues && flags.signals.size === 0
        ? { columnIndex, category: "no-signal", reasons: ["controlled-blood-pressure"] }
        : uncertainResult(columnIndex, ["incompatible-value-type"]);
    case "categorical-sex":
      if (flags.nonEmpty && flags.allSexValues && flags.signals.size === 0)
        return { columnIndex, category: "no-signal", reasons: ["controlled-sex-category"] };
      return classifyUnrecognised(columnIndex, flags);
    case "unrecognised":
      return classifyUnrecognised(columnIndex, flags);
    case "family":
      return classifyFamily(columnIndex, state.family, flags);
  }
}

function freezeRecord(result: ColumnResult): ExceptionColumnRecord {
  return Object.freeze({
    columnIndex: result.columnIndex,
    category: result.category,
    proposal: PROPOSAL_BY_CATEGORY[result.category],
    requiresAttention: result.category !== "no-signal",
    reasons: Object.freeze([...result.reasons]),
  });
}

/**
 * Derive the advisory exception inventory of a frozen structured
 * configuration. The configuration (and its V4 gate) is only read: this
 * function never mutates it, never resolves an unknown column and never grants
 * an export action.
 */
export function deriveExceptionInventory(
  configuration: Pick<StructuredConfiguration, "grid">,
  options: ExceptionInventoryOptions = {}
): ExceptionInventory {
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS;
  if (typeof maxCells !== "number" || !Number.isInteger(maxCells) || maxCells < 0) {
    throw new Error("Exception inventory requires maxCells to be an integer >= 0.");
  }

  const grid = configuration.grid;
  const headers = grid.headers;
  const rows = grid.rows;
  const totalCells = headers.length * rows.length;
  const headerStates = analyseHeaders(headers);
  const limit = Math.min(totalCells, maxCells);
  const flags: ColumnFlags[] = headers.map(() => ({
    nonEmpty: false,
    text: false,
    number: false,
    boolean: false,
    date: false,
    signals: new Set<ColumnContentSignal>(),
    allSexValues: true,
    allBloodValues: true,
    allBpValues: true,
  }));

  let scannedCells = 0;
  for (let rowIndex = 0; rowIndex < rows.length && scannedCells < limit; rowIndex += 1) {
    const row = rows[rowIndex];
    for (
      let columnIndex = 0;
      columnIndex < headers.length && scannedCells < limit;
      columnIndex += 1
    ) {
      scannedCells += 1;
      const cell = columnIndex < row.length ? row[columnIndex] : null;
      if (isBlankCell(cell)) continue;
      const columnFlags = flags[columnIndex];
      columnFlags.nonEmpty = true;
      if (headerStates[columnIndex].kind === "categorical-sex" && !isControlledSexValue(cell))
        columnFlags.allSexValues = false;
      if (
        headerStates[columnIndex].kind === "categorical-blood" &&
        !isControlledBloodGroupValue(cell)
      )
        columnFlags.allBloodValues = false;
      if (
        headerStates[columnIndex].kind === "categorical-bp" &&
        !isControlledBloodPressureValue(cell)
      )
        columnFlags.allBpValues = false;
      const kind = cellKind(cell, options.recognizeDecimalComma === true);
      if (kind !== null) columnFlags[kind] = true;
      for (const signal of cellSignals(cell)) columnFlags.signals.add(signal);
    }
  }

  const complete = scannedCells >= totalCells;
  const columns = headers.map((_, columnIndex) =>
    freezeRecord(
      complete
        ? classifyColumn(columnIndex, headerStates[columnIndex], flags[columnIndex])
        : uncertainResult(columnIndex, ["coverage-incomplete"])
    )
  );

  return Object.freeze({
    columns: Object.freeze(columns),
    coverage: Object.freeze({ scannedCells, totalCells, complete }),
  });
}

/** Early, bounded guard for the observed advanced KEEP ambiguity. Reuse
 * the high-signal predicate from residual risk before permitting raw KEEP,
 * irrespective of class. An explicit legacy override of a recognized
 * clinical or narrative field also cannot substitute for local text review.
 * Unmodified, signal-free legacy defaults are deliberately not redefined
 * here; D026 recommendations still route clinical strings through review. */
export function rawKeepRequiresLocalReview(
  grid: StructuredConfiguration["grid"],
  record: ExceptionColumnRecord | undefined,
  manual: boolean
): boolean {
  if (!record || record.reasons.includes("coverage-incomplete")) return true;
  const recognizedText =
    record.category === "clinical-text" ||
    record.reasons.includes("header:clinical-text") ||
    record.reasons.includes("header:free-text");
  if (!recognizedText && !["free-text", "uncertain", "clinical-service"].includes(record.category))
    return false;
  let characters = 0;
  for (const row of grid.rows) {
    const value = row[record.columnIndex];
    if (isBlankCell(value)) continue;
    const raw = String(value);
    characters += raw.length;
    if (raw.length > 1_000_000 || characters > 20_000_000) return true;
    if (typeof value === "string" && hasDirectSignal(raw)) return true;
    if (manual && recognizedText && typeof value === "string" && cellKind(value) !== "number")
      return true;
  }
  return false;
}
