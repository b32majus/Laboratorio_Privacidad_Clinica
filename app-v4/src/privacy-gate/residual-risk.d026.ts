import { resolveSpan } from "../review/review-domain";
import { purposeTreatmentAllowed } from "./purpose-policy.d026";
import {
  isFreeTextCellSetCurrent,
  enumerateFreeTextCells,
  type StructuredFreeTextState,
} from "../structured/free-text";
import { ageBandWidthAllowed } from "../engine/age-operator";
import { isAdjudicatedTextFalsePositive } from "../review/text-false-positive.d026";
import { confirmedExactTextTreatment } from "../review/text-exact-clinical.d026";
/** E3a · bounded local evidence on the actual canonical Safe artifact.
 * Findings are value-free, factual, and not a quantitative risk score.
 * Used by the E4 output authority; findings do not certify anonymity.
 */
import { canFinalize, getDecision, type ReviewSession } from "../review/review-domain";
import { buildSafeOutput, isSafeOutput, type SafeOutput } from "../output/safe-output";
import { identityReferenceValue } from "../review/text-identity.d026";
import type { PrivacyPolicyId } from "../domain/job";
import type { StructuredConfiguration } from "../structured/configuration";
import type { StructuredTransformPlan } from "../structured/transform-plan";
import type { StructuredSafeDataset } from "../structured/transformed-dataset";
import { deriveExceptionInventory } from "../structured/exception-inventory.d026";
import { detectColumnContentSignals } from "../structured/classification";

export type RiskCode =
  | "review-pending"
  | "invalid-artifact"
  | "coverage-incomplete"
  | "direct-original-retained"
  | "direct-signal"
  | "exact-age-date-unconfirmed"
  | "exact-age-date-incompatible"
  | "exact-precision-in-other-edit"
  | "formula-like-cell"
  | "clinical-values-retained"
  | "quasi-values-retained"
  | "adjudicated-false-positive"
  | "unresolved-false-positive"
  | "population-context-unassessed"
  | "detector-limits";
export type RiskFinding = {
  readonly code: RiskCode;
  readonly severity: "blocker" | "warning" | "limitation";
  readonly count: number;
};
export type ResidualRiskReport = {
  readonly findings: readonly RiskFinding[];
  readonly coverage: {
    readonly inspected: number;
    readonly total: number;
    readonly complete: boolean;
    readonly unit: "characters" | "cells";
  };
  readonly checksPassed: boolean;
};
const MAX_CHARS = 1_000_000,
  MAX_CELLS = 1_000_000,
  MAX_COMPARISON = 20_000_000;
const direct = (type: string) => type === "NOMBRE" || type === "IDENTIFICADOR";
const normal = (s: string) =>
  s.normalize("NFKC").toLocaleLowerCase("es-ES").replace(/\s+/gu, " ").trim();
const escapeRx = (s: string) => s.replace(/[.*+?^$\u007b\u007d()|[\]\\]/g, "\\$&");
function wholeOccurrence(text: string, value: string): boolean {
  return new RegExp("(?:^|[^\\p{L}\\p{N}])" + escapeRx(value) + "(?=$|[^\\p{L}\\p{N}])", "u").test(
    text
  );
}
/** Only D1's two-letter pressure ambiguity qualifies; never a general
 * exception for identifiers, manual marks, edits or unrelated documents. */
function pressureInitial(d: ReviewSession["detections"][number]): boolean {
  return (
    d.type === "IDENTIFICADOR" &&
    d.subtype === "iniciales_identificativas" &&
    d.source === "engine" &&
    d.requiresReview &&
    /^T\.[ \t]*A\.$/u.test(d.original)
  );
}

/** Prove the clinical occurrence originates in an untouched source interval,
 * not a replacement or a newly formed seam. Include the right delimiter in
 * the proof interval, so an edit cannot extend the clinical word or unit.
 * This is a comparison-only mask;
 * the canonical Safe artifact is never altered. Where the review authority
 * performs additional composition/cleanup, the exact comparison may fail:
 * retain the ordinary fail-closed scan in that case. */
function pressureComparisonText(session: ReviewSession, canonical: string): string {
  if (
    session.originalText.length > MAX_CHARS ||
    canonical.length > MAX_CHARS ||
    !session.detections.some(pressureInitial)
  )
    return normal(canonical);
  const source = session.originalText;
  const clauses =
    /(?:^|[.!?;\r\n][ \t]*)(?:(?:en el control,|paciente con)[ \t]+)?(T\.[ \t]*A\.)(?:[ \t]+normal(?:es)?|[ \t]+(\d{2,3})[ \t]*\/[ \t]*(\d{2,3})[ \t]+mmHg)(?=($|[.!?;,\r\n]))/giu;
  const candidates = Array.from(source.matchAll(clauses)).flatMap((m) => {
    if (!/^T\.[ \t]*A\.$/u.test(m[1])) return [];
    if (
      m[2] &&
      !(
        Number(m[2]) >= 40 &&
        Number(m[2]) <= 300 &&
        Number(m[3]) >= 20 &&
        Number(m[3]) < Number(m[2])
      )
    )
      return [];
    const start = m.index + m[0].indexOf(m[1]);
    return [
      {
        clauseStart: m.index,
        clauseEnd: m.index + m[0].length + m[4].length,
        start,
        end: start + m[1].length,
      },
    ];
  });
  if (!candidates.length) return normal(canonical);
  const sorted = [...session.detections].sort((a, b) => a.start - b.start || a.end - b.end);
  let cursor = 0,
    out = "",
    masked = "",
    index = 0;
  function appendUntouched(end: number) {
    const chunk = source.slice(cursor, end);
    out += chunk;
    let at = cursor;
    while (index < candidates.length && candidates[index].clauseStart < end) {
      const c = candidates[index++];
      if (c.clauseStart < cursor || c.clauseEnd > end) continue;
      masked += source.slice(at, c.start) + " ".repeat(c.end - c.start);
      at = c.end;
    }
    masked += source.slice(at, end);
  }
  for (const d of sorted) {
    if (d.start < cursor) return normal(canonical);
    appendUntouched(d.start);
    const value = resolveSpan(session, d);
    if (typeof value !== "string") return normal(canonical);
    out += value;
    masked += value;
    if (out.length > MAX_CHARS) return normal(canonical);
    cursor = d.end;
  }
  appendUntouched(source.length);
  return out === canonical ? normal(masked) : normal(canonical);
}
/** Exact normalized whole-occurrence index. Only boundary starts are
 * considered, with Unicode letters/numbers defining the same boundaries as
 * wholeOccurrence. Work is charged per examined code point and trie edge,
 * never as the Cartesian product of identifiers and cells. No retained cache.
 */
type OriginalTrie = { end: boolean; next: Map<string, OriginalTrie> };
function originalMatcher(values: ReadonlySet<string>) {
  const root: OriginalTrie = { end: false, next: new Map() };
  let work = 0,
    nodes = 1;
  const charge = () => ++work <= MAX_COMPARISON;
  const word = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  for (const value of values) {
    if (!value.length) continue;
    let node = root;
    for (const ch of value) {
      if (!charge()) return null;
      let child = node.next.get(ch);
      if (!child) {
        if (++nodes > 250_000) return null;
        child = { end: false, next: new Map() };
        node.next.set(ch, child);
      }
      node = child;
    }
    node.end = true;
  }
  return (value: string): boolean | null => {
    if (values.has(value)) return true;
    const points = Array.from(value);
    for (let i = 0; i < points.length; i++) {
      if (!charge()) return null;
      if (i > 0 && word(points[i - 1])) continue;
      let node = root;
      for (let j = i; j < points.length; j++) {
        if (!charge()) return null;
        const child = node.next.get(points[j]);
        if (!child) break;
        node = child;
        if (node.end && !word(points[j + 1])) return true;
      }
    }
    return false;
  };
}
// Narrow, high-signal shapes only: not a second NER engine, not a claim of
// exhaustive detection. Reuse V4 scalar detectors for bounded text tokens.
function hasDirectSignal(s: string): boolean {
  const tokens = s.match(/[\p{L}\p{N}.+_%@-]+/gu) ?? [];
  const separatedPhones =
    s.match(/(?:^|[^\p{L}\p{N}])(?:\+34[ .-]?)?[6789](?:[ .-]?\d){8}(?=$|[^\p{L}\p{N}])/gu) ?? [];
  // Explicit document/record labels with a bounded code: high-signal shapes
  // the detector may have missed. The value is never retained or reported.
  const labelledDocument =
    /(?:^|[^\p{L}\p{N}])(?:documento|dni|nif|nie)\s*:?\s*(?:[a-z]{0,3}[\s.\-]?)?\d(?:[\s.\-]?\d){6,}[a-z0-9/.\-]*/iu;
  const labelledRecord =
    /(?:^|[^\p{L}\p{N}])(?:nhc|n\.?h\.?c\.?|n[º°]?\s*historia(?:\s+cl[ií]nica)?|historia\s+cl[ií]nica|h\.?c\.?)\s*[:.\-]?\s*[a-z]{0,4}\d(?:[\s.\-]?\d){2,}[a-z0-9/.\-]*/iu;
  const labelledCard =
    /(?:^|[^\p{L}\p{N}])(?:cip|sip|tis|tsi|ts|tarjeta\s+sanitaria)(?:[ \t]+auton(?:ó|o\u0301?)mic[oa])?\s*[:.\-]?\s*[a-z]{0,4}[\s.\-]?\d(?:[\s.\-]?\d){5,15}[a-z0-9/.\-]*/iu;
  // Independent high-signal check on the actual output, not the detector's
  // inventory. A labelled multiword capitalized identity must not survive.
  // Numeric canonical patient pseudonyms do not match the letter-only field.
  const labelledName =
    /(?:^|[^\p{L}\p{N}])(?:nombre(?:[ \t]+y[ \t]+apellidos)?|paciente)[ \t]*:[ \t]*([^\r\n.;,:]{1,160})(?=[ \t]*(?:[\r\n.;,:]|$))/giu;
  const normalizedNames = s.normalize("NFC");
  const survivingName = Array.from(normalizedNames.matchAll(labelledName)).some((m) => {
    // The exact document label is not a name field. Only the literal removal
    // marker is excluded here; all independent document/contact scans remain.
    if (
      /^(?:DNI|NIE|PASAPORTE) XXX$/u.test(m[1].trim()) &&
      /^[ \t]paciente[ \t]*:/iu.test(m[0]) &&
      /(?:^|[^\p{L}\p{N}])documento[ \t]+del[ \t]*$/iu.test(
        normalizedNames.slice(Math.max(0, m.index - 40), m.index)
      )
    )
      return false;
    const words = m[1].trim().split(/[ \t]+/);
    if (words.length < 2 || words.length > 6) return false;
    const names = words.filter((word) => !/^(?:de|del|la|las|los|y|i)$/iu.test(word));
    if (/^(?:no|sin|ninguno|ninguna|desconocido|desconocida)$/iu.test(names[0] ?? "")) return false;
    return (
      names.length >= 2 &&
      names.every((word) => /^\p{Lu}[\p{L}\p{M}]+(?:[-'’]\p{Lu}[\p{L}\p{M}]+)*$/u.test(word))
    );
  });
  // Independently inspect the output, including manually edited text.
  // Only a bounded code in an explicit identity context is a direct signal.
  const labelledIdentityCode =
    /(?:^|[^\p{L}\p{N}])(?:(?:c[oó]digo|identificador|id)[ \t]+(?:(?:de|del)[ \t]+(?:la[ \t]+)?)?(?:centro|profesional|paciente)|(?:centro|profesional)[ \t]+fictici[oa]|paciente[ \t]+identificad[oa][ \t]+como|n[uú]mero[ \t]+de[ \t]+colegiad[oa])(?:[ \t]*[:\-][ \t]*|[ \t]+)(?=[a-z0-9_/-]{4,64}(?![a-z0-9_/-]))(?=[a-z0-9_/-]*\d)[a-z0-9]+(?:[_/-][a-z0-9]+)*(?![\p{L}\p{N}_/-])/iu;
  // Inspect the actual artifact independently of the detector inventory.
  // Punctuation around a labelled identity and nearby clinical measurements
  // cannot authorize retaining initials. Explicit expansion of a clinical
  // abbreviation removes the ambiguous original rather than waiving it.
  const labelledInitials =
    /(?<![\p{L}\p{N}])(?:paciente|nombre(?:[ \t]+y[ \t]+apellidos)?|(?:dr\.|dra\.)|profesional)[\p{Zs}\t\p{Ps}\p{Pe}\p{Pi}\p{Pf}\p{Pd}:/"']+((?:\p{L}\p{M}*\.[\p{Zs}\t]*){1,3}\p{L}\p{M}*\.)(?![\p{Zs}\t]*\p{L}\p{M}*\.)(?=$|[\p{Zs}\t\r\n\p{P}])/giu;
  const survivingInitials = Array.from(s.normalize("NFC").matchAll(labelledInitials)).some((m) =>
    /^(?:\p{Lu}\p{M}*\.[\p{Zs}\t]*){1,3}\p{Lu}\p{M}*\.$/u.test(m[1])
  );
  const labelledPassport =
    /(?:^|[^\p{L}\p{N}])(?:pasaporte|passport)(?:[ \t]+(?:fictici[oa]|n[úu]mero|n[º°]|number))?[ \t]*[:.\-]?[ \t]*(?=[A-Z0-9/-]{5,40}(?![A-Z0-9/-]))(?=[A-Z0-9/-]*\d)[A-Z0-9]+(?:[-/][A-Z0-9]+)*(?![\p{L}\p{N}/-])/iu;
  return (
    survivingName ||
    survivingInitials ||
    labelledIdentityCode.test(s.normalize("NFC")) ||
    labelledPassport.test(s) ||
    separatedPhones.length > 0 ||
    tokens.some((t) =>
      detectColumnContentSignals(t.replace(/[.]+$/u, "")).some(
        (k) => k === "dni-nie-like" || k === "email-like" || k === "phone-like"
      )
    ) ||
    labelledDocument.test(s) ||
    labelledRecord.test(s) ||
    labelledCard.test(s)
  );
}
// Recognize exact precision even if free edits change the original format
// or insert it into a different type of finding. No date-role inference
// from a replacement. Only an explicit receipt can authorize exactness.
const FULL_EDIT_DATE =
  /(?:^|[^\p{L}\p{N}])(?:\d{1,4}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,4}|\d{1,2}\s+(?:de\s+)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:(?:de|del)\s+)?\d{2,4})(?=$|[^\p{L}\p{N}])/iu;
const AGE_BAND_LABEL = /^(\d{1,3})\s*[-–]\s*(\d{1,3})\s+años?$/iu;
const AGE_WORD =
  /(?:^|[^\p{L}\p{N}])(?:\d{1,3}|(?:un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\p{L}+|veinte|veinti\p{L}+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento)(?:\s+y\s+\p{L}+)?)\s+(?:años?|meses?|semanas?|días?)(?=$|[^\p{L}\p{N}])/iu;
function editedExactPrecision(value: string, type: string, policy: PrivacyPolicyId): boolean {
  const normalized = normal(value);
  if (FULL_EDIT_DATE.test(normalized)) return true;
  if (type === "EDAD" && /^\d{1,3}$/u.test(normalized)) return true;
  const band = AGE_BAND_LABEL.exec(normalized);
  if (band) return !ageBandWidthAllowed(Number(band[2]) - Number(band[1]) + 1, policy);
  return AGE_WORD.test(normalized);
}
// Only literal negative decimal quantities with a small fixed unit vocabulary
// are exempt. No operators, exponents, cell references, arbitrary suffixes,
// leading control characters, or whitespace other than ordinary spaces.
function isFormulaLikeCell(raw: string): boolean {
  if (/^[\t\r\n]/u.test(raw)) return true;
  if (!/^[\s\uFEFF]*[=+@-]/u.test(raw)) return false;
  return !/^ *-\d+(?:[.,]\d+)?(?: +(?:kg|g|mg|µg|μg|mcg|ng|ml|l|mm|cm|m|mmhg|%|°c))? *$/iu.test(
    raw
  );
}
function report(
  unit: "characters" | "cells",
  total: number,
  inspected: number,
  complete: boolean,
  findings: Map<RiskCode, RiskFinding>
): ResidualRiskReport {
  const rows = Object.freeze([...findings.values()].map((f) => Object.freeze(f)));
  return Object.freeze({
    findings: rows,
    coverage: Object.freeze({ unit, total, inspected, complete }),
    checksPassed: complete && !rows.some((f) => f.severity === "blocker"),
  });
}
function collector() {
  const findings = new Map<RiskCode, RiskFinding>();
  const add = (code: RiskCode, severity: RiskFinding["severity"], count = 1) => {
    if (count > 0)
      findings.set(code, { code, severity, count: (findings.get(code)?.count ?? 0) + count });
  };
  add("detector-limits", "limitation");
  add("population-context-unassessed", "limitation");
  return { findings, add };
}
export function assessTextResidualRisk(
  session: ReviewSession,
  policy: PrivacyPolicyId,
  artifact?: SafeOutput
): ResidualRiskReport {
  const { findings, add } = collector();
  if (!canFinalize(session)) {
    add("review-pending", "blocker");
    return report("characters", 0, 0, false, findings);
  }
  let canonical: SafeOutput;
  try {
    canonical = buildSafeOutput(session);
  } catch {
    add("invalid-artifact", "blocker");
    return report("characters", 0, 0, false, findings);
  }
  const total = canonical.text.length;
  if (artifact !== undefined && (!isSafeOutput(artifact) || artifact.text !== canonical.text)) {
    add("invalid-artifact", "blocker");
    return report("characters", total, 0, false, findings);
  }
  if (total > MAX_CHARS) {
    add("coverage-incomplete", "blocker");
    return report("characters", total, 0, false, findings);
  }
  const text = normal(canonical.text);
  let budget = 0;
  let pressureText: string | undefined;
  for (const d of session.detections) {
    const decision = getDecision(session, d.id);
    const effective =
      decision.status === "restored"
        ? d.original
        : decision.status === "modified"
          ? decision.replacement
          : d.proposed;
    if (isAdjudicatedTextFalsePositive(session, d.id, policy, canonical.text)) {
      add("adjudicated-false-positive", "warning");
      continue;
    }
    if (d.source === "manual" && decision.status === "restored")
      add("unresolved-false-positive", "blocker");
    if (d.lowConfidence && decision.status === "restored")
      add("unresolved-false-positive", "blocker");
    const editedExact =
      decision.status === "modified" &&
      typeof effective === "string" &&
      editedExactPrecision(effective, d.type, policy);
    if (editedExact && d.type !== "EDAD" && d.type !== "FECHA")
      add("exact-precision-in-other-edit", "blocker");
    if (direct(d.type)) {
      const original = normal(
        d.subtype === "nhc" ? (identityReferenceValue(d.original) ?? d.original) : d.original
      );
      budget += text.length + original.length;
      if (budget > MAX_COMPARISON) {
        add("coverage-incomplete", "blocker");
        return report("characters", total, 0, false, findings);
      }
      if (
        decision.status === "restored" ||
        (original.length > 0 &&
          wholeOccurrence(
            pressureInitial(d)
              ? (pressureText ??= pressureComparisonText(session, canonical.text))
              : text,
            original
          ))
      )
        add("direct-original-retained", "blocker");
    } else if (d.type === "EDAD" || d.type === "FECHA") {
      if (effective !== undefined && (normal(effective) === normal(d.original) || editedExact)) {
        if (!purposeTreatmentAllowed(policy, d.type === "EDAD" ? "exact-age" : "exact-care-date"))
          add("exact-age-date-incompatible", "blocker");
        else if (confirmedExactTextTreatment(session, d.id, policy) !== null)
          add("quasi-values-retained", "warning");
        else add("exact-age-date-unconfirmed", "blocker");
      }
    } else if (decision.status === "restored") add("quasi-values-retained", "warning");
  }
  if (hasDirectSignal(canonical.text)) add("direct-signal", "blocker");
  return report("characters", total, total, true, findings);
}
/** Bounded whole-occurrence scan across a work's narrative sessions.
 * This is evidence of repeated original material, NOT an identity linkage.
 * A contextual false positive is not added to the protected-original index.
 * Other actual direct detections of the same value still take precedence.
 */
export function assessNarrativeCollectionOriginals(
  sessions: readonly ReviewSession[],
  policy: PrivacyPolicyId
): { readonly complete: boolean; readonly blocked: readonly number[] } {
  const originals = new Set<string>();
  const pressureOriginals = new Set<string>();
  const prepared: { text: string; pressure: string }[] = [];
  let chars = 0,
    sourceChars = 0;
  try {
    for (const session of sessions) {
      if (!canFinalize(session)) return { complete: false, blocked: [] };
      const artifact = buildSafeOutput(session);
      chars += artifact.text.length;
      sourceChars += session.originalText.length;
      if (chars > MAX_COMPARISON || sourceChars > MAX_COMPARISON)
        return { complete: false, blocked: [] };
      prepared.push({
        text: normal(artifact.text),
        pressure: pressureComparisonText(session, artifact.text),
      });
      for (const d of session.detections) {
        if (!direct(d.type) || isAdjudicatedTextFalsePositive(session, d.id, policy, artifact.text))
          continue;
        const value = normal(
          d.subtype === "nhc" ? (identityReferenceValue(d.original) ?? d.original) : d.original
        );
        if (value) (pressureInitial(d) ? pressureOriginals : originals).add(value);
      }
    }
    if (!originals.size && !pressureOriginals.size) return { complete: true, blocked: [] };
    const matcher = originals.size ? originalMatcher(originals) : () => false;
    const pressureMatcher = pressureOriginals.size
      ? originalMatcher(pressureOriginals)
      : () => false;
    if (!matcher || !pressureMatcher) return { complete: false, blocked: [] };
    const blocked: number[] = [];
    for (const [i, text] of prepared.entries()) {
      const match = matcher(text.text);
      const pressureMatch = pressureMatcher(text.pressure);
      if (match === null || pressureMatch === null) return { complete: false, blocked };
      if (match || pressureMatch) blocked.push(i);
    }
    return { complete: true, blocked };
  } catch {
    return { complete: false, blocked: [] };
  }
}
export function assessStructuredResidualRisk(
  configuration: StructuredConfiguration,
  plan: StructuredTransformPlan,
  artifact: StructuredSafeDataset,
  candidateEvidence?: {
    readonly confirmedClinical: ReadonlyMap<number, string>;
    readonly confirmedExact: ReadonlyMap<number, "exact-age" | "exact-care-date">;
  },
  freeText?: StructuredFreeTextState | null
): ResidualRiskReport {
  const { findings, add } = collector();
  if (
    artifact === null ||
    typeof artifact !== "object" ||
    Object.keys(artifact).sort().join(",") !== "headers,kind,rows" ||
    artifact.kind !== "structured-safe-dataset" ||
    !Array.isArray(artifact.headers) ||
    !Array.isArray(artifact.rows) ||
    artifact.rows.length !== configuration.grid.rows.length ||
    artifact.headers.some((h) => typeof h !== "string") ||
    artifact.rows.some((row) => !Array.isArray(row) || row.length !== artifact.headers.length)
  ) {
    add("invalid-artifact", "blocker");
    return report("cells", 0, 0, false, findings);
  }
  const total = (artifact.rows.length + 1) * artifact.headers.length;
  const inventory = deriveExceptionInventory(configuration);
  if (total > MAX_CELLS || !inventory.coverage.complete) {
    add("coverage-incomplete", "blocker");
    return report("cells", total, 0, false, findings);
  }
  if (
    plan.columns.length !== configuration.columns.length ||
    plan.columns.some(
      (c, i) =>
        c.columnIndex !== i ||
        c.header !== configuration.grid.headers[i] ||
        c.effectiveClass !== configuration.columns[i]?.effectiveClass ||
        c.effectiveAction !== configuration.columns[i]?.effectiveAction
    )
  ) {
    add("invalid-artifact", "blocker");
    return report("cells", total, 0, false, findings);
  }
  if (configuration.groupClassifiedIndices.length > 0)
    add("review-pending", "blocker", configuration.groupClassifiedIndices.length);
  const originalValues = new Set<string>();
  // A short numeric patient ID can coincide with a genuine clinical scalar.
  // Any other protected source of the same token keeps the strict rule.
  const shortPatientOriginals = new Set<string>();
  const strictOriginals = new Set<string>();
  const shortScalar = /^(?:0|[1-9]\d{0,2})$/u;
  let characterBudget = 0;
  const protectedIndices = inventory.columns
    .filter(
      (c) =>
        ["patient-id", "patient-name", "direct-contact", "professional", "episode-id"].includes(
          c.category
        ) || configuration.columns[c.columnIndex]?.effectiveClass === "identifier"
    )
    .map((c) => c.columnIndex);
  // The selected patient authority is protected even if the header was arbitrary.
  if (
    configuration.patientId.status === "resolved" &&
    !protectedIndices.includes(configuration.patientId.columnIndex)
  )
    protectedIndices.push(configuration.patientId.columnIndex);
  for (const row of configuration.grid.rows)
    for (const i of protectedIndices) {
      const cell = row[i];
      if (cell !== null && cell !== undefined) {
        const raw = String(cell);
        characterBudget += raw.length;
        if (raw.length > MAX_CHARS || characterBudget > MAX_COMPARISON) {
          add("coverage-incomplete", "blocker");
          return report("cells", total, 0, false, findings);
        }
        if (raw.trim() !== "") {
          const value = normal(raw);
          originalValues.add(value);
          if (
            shortScalar.test(value) &&
            (inventory.columns[i]?.category === "patient-id" ||
              (configuration.patientId.status === "resolved" &&
                configuration.patientId.columnIndex === i))
          )
            shortPatientOriginals.add(value);
          else strictOriginals.add(value);
        }
      }
    }
  // F3: include evidence of the exact canonical cell reviews, and extend the
  // protected-original index to every narrative detection in the table.
  if (
    plan.columns.some((c) => c.disposition.kind === "free-text") &&
    enumerateFreeTextCells(configuration).length > 0
  ) {
    if (
      !freeText ||
      freeText.jobId !== plan.jobSeed ||
      !isFreeTextCellSetCurrent(configuration, freeText, plan.policyId)
    ) {
      add("invalid-artifact", "blocker");
      return report("cells", total, 0, false, findings);
    }
    let narrativeBudget = 0;
    for (const cell of freeText.cells) {
      if (!cell.ok || !canFinalize(cell.session)) {
        add("review-pending", "blocker");
        continue;
      }
      const session = cell.session;
      const result = buildSafeOutput(session);
      narrativeBudget += session.originalText.length + result.text.length;
      if (narrativeBudget > MAX_COMPARISON) {
        add("coverage-incomplete", "blocker");
        return report("cells", total, 0, false, findings);
      }
      const risk = assessTextResidualRisk(session, plan.policyId, result);
      for (const f of risk.findings)
        if (f.severity !== "limitation") add(f.code, f.severity, f.count);
      if (!risk.coverage.complete) {
        add("coverage-incomplete", "blocker");
        return report("cells", total, 0, false, findings);
      }
      for (const d of session.detections) {
        if (
          !direct(d.type) ||
          isAdjudicatedTextFalsePositive(session, d.id, plan.policyId, result.text)
        )
          continue;
        const value = normal(
          d.subtype === "nhc" ? (identityReferenceValue(d.original) ?? d.original) : d.original
        );
        characterBudget += value.length;
        if (characterBudget > MAX_COMPARISON) {
          add("coverage-incomplete", "blocker");
          return report("cells", total, 0, false, findings);
        }
        if (value) {
          originalValues.add(value);
          strictOriginals.add(value);
        }
      }
    }
  }
  for (const column of plan.columns) {
    const kind = column.disposition.kind;
    if (kind === "preserve-clinical-pending") {
      if (
        candidateEvidence?.confirmedClinical.get(column.columnIndex) === column.disposition.schemaId
      )
        add("clinical-values-retained", "warning");
      else add("review-pending", "blocker");
    } else if (kind === "preserve-exact-pending") {
      if (
        purposeTreatmentAllowed(plan.policyId, column.disposition.treatment) &&
        candidateEvidence?.confirmedExact.get(column.columnIndex) === column.disposition.treatment
      )
        add("quasi-values-retained", "warning");
      else add("review-pending", "blocker");
    } else if (kind === "unsupported") add("review-pending", "blocker");
    if (kind === "keep") {
      if (protectedIndices.includes(column.columnIndex)) add("direct-original-retained", "blocker");
      if (column.effectiveClass === "sensitive") add("clinical-values-retained", "warning");
      if (column.effectiveClass === "quasi-identifier") add("quasi-values-retained", "warning");
      if (
        ["age", "care-date", "birth-date"].includes(
          inventory.columns[column.columnIndex]?.category ?? ""
        )
      )
        add(
          purposeTreatmentAllowed(
            plan.policyId,
            inventory.columns[column.columnIndex]?.category === "age"
              ? "exact-age"
              : "exact-care-date"
          )
            ? "exact-age-date-unconfirmed"
            : "exact-age-date-incompatible",
          "blocker"
        );
    }
  }
  const matchesOriginal = originalMatcher(originalValues);
  if (!matchesOriginal) {
    add("coverage-incomplete", "blocker");
    return report("cells", total, 0, false, findings);
  }

  // Only the exact, unchanged scalar in a confirmed, non-identifying source
  // column can disambiguate a numeric collision. Header names must be unique
  // on both sides. This is not a general exemption for KEEP or narrative text.
  const uniqueIndices = (headers: readonly string[]) => {
    const indices = new Map<string, number>();
    headers.forEach((header, index) => indices.set(header, indices.has(header) ? -1 : index));
    return indices;
  };
  const sourceIndices = uniqueIndices(configuration.grid.headers);
  const outputIndices = uniqueIndices(artifact.headers);
  const clinicalScalarSources = new Map<number, number>();
  for (const column of plan.columns) {
    const index = column.columnIndex;
    const kind = column.disposition;
    const confirmed =
      (kind.kind === "preserve-clinical-pending" &&
        candidateEvidence?.confirmedClinical.get(index) === kind.schemaId) ||
      (kind.kind === "preserve-exact-pending" &&
        kind.treatment === "exact-age" &&
        purposeTreatmentAllowed(plan.policyId, "exact-age") &&
        candidateEvidence?.confirmedExact.get(index) === "exact-age");
    if (
      !confirmed ||
      protectedIndices.includes(index) ||
      sourceIndices.get(column.header) !== index
    )
      continue;
    const outputIndex = outputIndices.get(column.header);
    if (outputIndex !== undefined && outputIndex >= 0)
      clinicalScalarSources.set(outputIndex, index);
  }

  let inspected = 0;
  for (const [rowIndex, row] of [artifact.headers, ...artifact.rows].entries())
    for (const [columnIndex, value] of row.entries()) {
      inspected++;
      if (value === null) continue;
      if (
        (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") ||
        (typeof value === "number" && !Number.isFinite(value))
      ) {
        add("invalid-artifact", "blocker");
        continue;
      }
      const raw = String(value);
      characterBudget += raw.length;
      if (raw.length > MAX_CHARS || characterBudget > MAX_COMPARISON) {
        add("coverage-incomplete", "blocker");
        return report("cells", total, inspected - 1, false, findings);
      }
      const normalized = normal(raw);
      const matched = matchesOriginal(normalized);
      if (matched === null) {
        add("coverage-incomplete", "blocker");
        return report("cells", total, inspected - 1, false, findings);
      }
      const sourceIndex = clinicalScalarSources.get(columnIndex);
      const contextualScalar =
        matched &&
        rowIndex > 0 &&
        sourceIndex !== undefined &&
        shortScalar.test(raw) &&
        shortPatientOriginals.has(normalized) &&
        !strictOriginals.has(normalized) &&
        configuration.grid.rows[rowIndex - 1]?.[sourceIndex] === value;
      if (matched && !contextualScalar) add("direct-original-retained", "blocker");
      if (hasDirectSignal(raw)) add("direct-signal", "blocker");
      if (typeof value === "string" && isFormulaLikeCell(raw)) add("formula-like-cell", "blocker");
    }
  return report("cells", total, inspected, true, findings);
}
