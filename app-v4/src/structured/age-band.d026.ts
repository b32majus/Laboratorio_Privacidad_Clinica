import { generalizeCompletedYears as generalizeDecade } from "../engine/age-operator";
import { isBlankCell, type StructuredCell } from "./grid";
import type { PrivacyPolicyId } from "../domain/job";

/** D026 provisional policy matrix: narrow bands only under Standard. */
export function ageBandActionAllowed(action: string, policyId?: PrivacyPolicyId): boolean {
  return action !== "age-band-5" || policyId === undefined || policyId === "standard";
}

export const AGE_BAND_WIDTHS = [5, 10, 15, 20] as const;
export type AgeBandWidth = (typeof AGE_BAND_WIDTHS)[number];
export type AgeBandOutcome =
  | { readonly kind: "transformed"; readonly value: string }
  | { readonly kind: "absent" }
  | { readonly kind: "review-required"; readonly reason: string };

/** Parse only integer ages; malformed nonblank cells never retain their input. */
export function generalizeCompletedYears(
  cell: StructuredCell,
  width: AgeBandWidth
): AgeBandOutcome {
  if (!AGE_BAND_WIDTHS.includes(width)) throw new Error("Unsupported age-band width.");
  if (isBlankCell(cell)) return { kind: "absent" };
  let years: number;
  if (typeof cell === "number") years = cell;
  else if (typeof cell === "string" && /^\d+$/.test(cell.trim())) years = Number(cell.trim());
  else return { kind: "review-required", reason: "invalid-age" };
  if (!Number.isSafeInteger(years) || years < 0)
    return { kind: "review-required", reason: "invalid-age" };
  if (width === 10 || years >= 90) return { kind: "transformed", value: generalizeDecade(years) };
  const start = Math.floor(Math.min(years, 89) / width) * width;
  return { kind: "transformed", value: `${start}–${Math.min(start + width - 1, 89)} años` };
}
