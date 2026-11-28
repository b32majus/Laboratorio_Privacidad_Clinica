import {
  AGE_BAND_WIDTHS,
  ageBandWidthAllowed,
  generalizeCompletedYears as generalizeShared,
  type AgeBandWidth,
} from "../engine/age-operator";
import { isBlankCell, type StructuredCell } from "./grid";
import type { PrivacyPolicyId } from "../domain/job";

export { AGE_BAND_WIDTHS, type AgeBandWidth } from "../engine/age-operator";

/** D026 policy eligibility; legacy UI calls without a policy remain accepted. */
export function ageBandActionAllowed(action: string, policyId?: PrivacyPolicyId): boolean {
  if (action === "care-year")
    return policyId === undefined || ["standard", "strict", "external-ai"].includes(policyId);
  if (action === "birth-year")
    return policyId === undefined || policyId === "standard" || policyId === "strict";
  if (!action.startsWith("age-band-")) return true;
  const width = Number(action.slice("age-band-".length));
  if (!AGE_BAND_WIDTHS.includes(width as AgeBandWidth)) return false;
  return policyId === undefined || ageBandWidthAllowed(width, policyId);
}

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
  return { kind: "transformed", value: generalizeShared(years, width) };
}
