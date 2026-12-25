import { isBlankCell, type StructuredGrid, type StructuredCell } from "./grid";
import { buildStudyIdMapping } from "./study-id";

export type IdentityCorrespondenceCheck =
  | {
      readonly valid: true;
      readonly secondaryToStudyId: ReadonlyMap<number, ReadonlyMap<string, string>>;
    }
  | { readonly valid: false; readonly reason: string };

function reliableIdentifier(value: StructuredCell | undefined): boolean {
  return typeof value === "string"
    ? value.trim().length > 0 && value.trim() === value
    : typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Confirms exact, complete one-to-one secondary identifiers against the selected authority. */
export function verifySecondaryIdentityCorrespondence(
  grid: StructuredGrid,
  primaryIndex: number,
  secondaryIndices: readonly number[],
  prefix = "PAC"
): IdentityCorrespondenceCheck {
  const primary = buildStudyIdMapping(
    grid.rows.map((row) => row[primaryIndex]),
    prefix
  );
  const result = new Map<number, ReadonlyMap<string, string>>();
  for (const index of secondaryIndices) {
    const forward = new Map<string, string>();
    const reverse = new Map<string, string>();
    for (const row of grid.rows) {
      const p = row[primaryIndex];
      const s = row[index];
      const hasPrimary = !isBlankCell(p);
      const hasSecondary = !isBlankCell(s);
      const hasData = row.some((cell) => !isBlankCell(cell));
      if (!hasData) continue;
      if (!hasPrimary || !hasSecondary || !reliableIdentifier(p) || !reliableIdentifier(s)) {
        return {
          valid: false,
          reason:
            "La correspondencia de identidad está incompleta; revisa los identificadores sin mostrar sus valores.",
        };
      }
      if (!hasPrimary) continue;
      const pValue = String(p);
      const sValue = String(s);
      const oldPrimary = forward.get(sValue);
      const oldSecondary = reverse.get(pValue);
      if (
        (oldPrimary !== undefined && oldPrimary !== pValue) ||
        (oldSecondary !== undefined && oldSecondary !== sValue)
      ) {
        return {
          valid: false,
          reason:
            "La correspondencia de identidad es ambigua; revisa los identificadores sin mostrar sus valores.",
        };
      }
      forward.set(sValue, pValue);
      reverse.set(pValue, sValue);
    }
    const aliases = new Map<string, string>();
    for (const [secondary, originalPrimary] of forward) {
      const code = primary.mapping.get(originalPrimary);
      if (code === undefined)
        return { valid: false, reason: "No se pudo confirmar la correspondencia de identidad." };
      aliases.set(secondary, code);
    }
    result.set(index, aliases);
  }
  return { valid: true, secondaryToStudyId: result };
}

/**
 * D-06: observed incompatible names for one selected identifier are evidence
 * against that grouping, NOT evidence for linking by name. Use the identical
 * primary key representation as buildStudyIdMapping. Compare each recognized
 * patient-name column independently; cosmetic case/space/NFC differences are
 * not contradictions. Missing names do not certify identity. Values never
 * leave this function; no persistent mapping, logging or automatic correction.
 */
export function findPrimaryNameConflict(
  grid: StructuredGrid,
  primaryIndex: number,
  nameIndices: readonly number[]
): string | null {
  for (const index of nameIndices) {
    if (index === primaryIndex) continue;
    const seen = new Map<string, string>();
    for (const row of grid.rows) {
      const primary = row[primaryIndex];
      const name = row[index];
      if (isBlankCell(primary) || typeof name !== "string" || isBlankCell(name)) continue;
      const key = String(primary);
      const normalized = name.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("es");
      const previous = seen.get(key);
      if (previous !== undefined && previous !== normalized) {
        return "Conflicto de identidad: un mismo identificador de paciente tiene nombres incompatibles. Revisa el archivo de origen o la columna de identidad antes de continuar.";
      }
      seen.set(key, normalized);
    }
  }
  return null;
}
