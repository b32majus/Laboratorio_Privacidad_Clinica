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
