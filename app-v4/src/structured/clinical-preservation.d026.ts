/** D026 E2a. Advisory clinical-schema evidence, never a productive action.
 * A match needs both an exact supported schema and a complete structural scan.
 * Bounds are deliberately conservative syntax/value-domain guards, not medical
 * reference intervals or a judgement of clinical correctness.
 * No raw values or header strings leave this scan in the advisory result.
 */
import type { StructuredConfiguration } from "./configuration";
import {
  deriveExceptionInventory,
  isControlledSexValue,
  isControlledBloodGroupValue,
  isControlledBloodPressureValue,
  type ExceptionInventoryCoverage,
} from "./exception-inventory.d026";
import { isBlankCell, type StructuredCell } from "./grid";
import { detectColumnContentSignals } from "./classification";

type ClinicalSchema = {
  readonly id: string;
  readonly label: string;
  readonly aliases: readonly string[];
  readonly min: number;
  readonly max: number;
  readonly integer?: boolean;
  readonly categorical?: "sex" | "blood" | "bp";
};
const SCHEMAS: readonly ClinicalSchema[] = [
  {
    id: "blood-group-literal",
    label: "Grupo sanguíneo (literal)",
    aliases: ["grupo sanguineo", "grupo sangre", "blood group"],
    min: 0,
    max: 0,
    categorical: "blood",
  },
  {
    id: "bp-literal",
    label: "Tensión arterial (literal)",
    aliases: ["tension arterial", "presion arterial", "ta", "blood pressure"],
    min: 0,
    max: 0,
    categorical: "bp",
  },
  {
    id: "bp-systolic",
    label: "Tensión sistólica",
    aliases: ["tas", "tension sistolica", "presion sistolica"],
    min: 40,
    max: 350,
  },
  {
    id: "bp-diastolic",
    label: "Tensión diastólica",
    aliases: ["tad", "tension diastolica", "presion diastolica"],
    min: 20,
    max: 250,
  },
  {
    id: "existing-visit-number",
    label: "Número de visita original (sin reordenar)",
    aliases: ["visita num", "numero de visita", "numero visita", "n visita", "visit number"],
    min: 1,
    max: 999,
    integer: true,
  },
  {
    id: "sex-literal",
    label: "Sexo (categoría literal, sin reinterpretar)",
    aliases: ["sexo", "sex"],
    min: 0,
    max: 0,
    categorical: "sex",
  },
  {
    id: "glucose-unit-unspecified",
    label: "Glucosa (unidad no indicada)",
    aliases: ["glucosa", "glucose"],
    min: 0,
    max: 9999,
  },
  {
    id: "crp-mg-l",
    label: "Proteína C reactiva (mg/L)",
    aliases: ["pcr mg l", "proteina c reactiva mg l", "crp mg l"],
    min: 0,
    max: 9999,
  },
  { id: "dlqi", label: "DLQI", aliases: ["dlqi", "dlqi total"], min: 0, max: 30, integer: true },
  {
    id: "weight-kg",
    label: "Peso (kg)",
    aliases: ["peso kg", "weight kg"],
    min: 0.1,
    max: 999,
  },
  {
    id: "height-cm",
    label: "Talla (cm)",
    aliases: ["talla cm", "altura cm", "height cm"],
    min: 1,
    max: 300,
  },
  {
    id: "weight-unspecified",
    label: "Peso (unidad no indicada)",
    aliases: ["peso", "weight"],
    min: 0.1,
    max: 999,
  },
  {
    id: "height-unspecified",
    label: "Talla (unidad no indicada)",
    aliases: ["talla", "altura", "height"],
    min: 0.1,
    max: 300,
  },
  { id: "bmi", label: "Índice de masa corporal", aliases: ["imc", "bmi"], min: 1, max: 200 },
  { id: "das28", label: "DAS28", aliases: ["das28", "das 28"], min: 0, max: 10 },
  { id: "ihs4", label: "IHS4", aliases: ["ihs4", "ihs 4"], min: 0, max: 999, integer: true },
  {
    id: "glucose-mg-dl",
    label: "Glucosa (mg/dL)",
    aliases: ["glucosa mg dl", "glucose mg dl"],
    min: 0,
    max: 9999,
  },
  {
    id: "hemoglobin-g-dl",
    label: "Hemoglobina (g/dL)",
    aliases: ["hemoglobina g dl", "hemoglobin g dl"],
    min: 0,
    max: 99,
  },
];
export type ClinicalPreservationReason =
  | "supported-schema-and-values"
  | "schema-unknown"
  | "already-decided"
  | "coverage-incomplete"
  | "inventory-warning"
  | "no-values"
  | "incompatible-value";
export type ClinicalPreservationCandidate = {
  readonly columnIndex: number;
  readonly eligible: boolean;
  readonly schemaId: string | null;
  readonly schemaLabel: string | null;
  readonly nonEmptyCount: number;
  readonly reason: ClinicalPreservationReason;
};
export type ClinicalPreservationCandidates = {
  readonly columns: readonly ClinicalPreservationCandidate[];
  readonly coverage: ExceptionInventoryCoverage;
};
function key(header: string): string {
  return header
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
function numeric(cell: StructuredCell): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  if (typeof cell !== "string" || !/^(?:0|[1-9]\d*)(?:[.,]\d+)?$/.test(cell)) return null;
  const n = Number(cell.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
export function deriveClinicalPreservationCandidates(
  config: StructuredConfiguration,
  options: { readonly maxCells?: number } = {}
): ClinicalPreservationCandidates {
  const maxCells = options.maxCells ?? 1_000_000;
  if (!Number.isInteger(maxCells) || maxCells < 0)
    throw new Error("Invalid clinical coverage budget.");
  const inventory = deriveExceptionInventory(config, {
    maxCells: Math.min(maxCells, 1_000_000),
    recognizeDecimalComma: true,
  });
  const malformed =
    config.grid.rows.some((row) => row.length > config.grid.headers.length) ||
    config.columns.length !== config.grid.headers.length ||
    config.columns.some(
      (column, index) =>
        column.columnIndex !== index || column.header !== config.grid.headers[index]
    );
  const coverage = malformed
    ? Object.freeze({ ...inventory.coverage, complete: false })
    : inventory.coverage;
  const columns = config.columns.map((column) => {
    const columnIndex = column.columnIndex;
    const schema = /^[\p{L}\p{N}][\p{L}\p{N} _/()\-]*$/u.test(column.header)
      ? SCHEMAS.find((s) => {
          const normalized = key(column.header);
          // A recognized measure may be repeated at explicitly numbered visits.
          // Never infer meaning from a generic prefix or an arbitrary number.
          const measure = normalized.replace(/ (?:t|visita )[1-9][0-9]?$/, "");
          return s.aliases.includes(measure);
        })
      : undefined;
    let nonEmptyCount = 0;
    const record = (reason: ClinicalPreservationReason): ClinicalPreservationCandidate =>
      Object.freeze({
        columnIndex,
        eligible: reason === "supported-schema-and-values",
        schemaId: schema?.id ?? null,
        schemaLabel: schema?.label ?? null,
        nonEmptyCount,
        reason,
      });
    if (!coverage.complete) return record("coverage-incomplete");
    if (!schema) return record("schema-unknown");
    if (
      column.effectiveClass !== "unknown" ||
      column.effectiveAction !== "review-required" ||
      column.overridden ||
      column.actionLocked ||
      column.dateRole !== "none" ||
      config.actionOverrides[columnIndex] !== undefined ||
      config.groupClassifiedIndices.includes(columnIndex)
    )
      return record("already-decided");
    if (inventory.columns[columnIndex]?.category !== "no-signal")
      return record("inventory-warning");
    let kind: string | null = null;
    for (const row of config.grid.rows) {
      const cell = row[columnIndex];
      if (isBlankCell(cell)) continue;
      nonEmptyCount++;
      if (schema.categorical) {
        const valid =
          schema.categorical === "sex"
            ? isControlledSexValue(cell)
            : schema.categorical === "blood"
              ? isControlledBloodGroupValue(cell)
              : isControlledBloodPressureValue(cell);
        if (!valid || detectColumnContentSignals(String(cell)).length > 0)
          return record("incompatible-value");
        continue;
      }
      const n = numeric(cell);
      if (
        n === null ||
        n < schema.min ||
        n > schema.max ||
        (schema.integer && !Number.isInteger(n)) ||
        detectColumnContentSignals(String(cell)).length > 0 ||
        (kind !== null && kind !== typeof cell)
      )
        return record("incompatible-value");
      kind = typeof cell;
    }
    return record(nonEmptyCount === 0 ? "no-values" : "supported-schema-and-values");
  });
  return Object.freeze({ columns: Object.freeze(columns), coverage });
}
