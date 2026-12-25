/**
 * D-025 C2.3 presentation-only family derivation.
 *
 * Groups the ALREADY-CLASSIFIED columns of a frozen configuration by the
 * legible prefix before the first `_` (for example `NAD_*`). This is a visual
 * aid, never a classification authority: it never infers clinical meaning from
 * a name, never decides a class/action, never reads cell values, and never
 * turns a prefix into a privacy promise.
 *
 * The strict candidate predicate MIRRORS the V4 domain gate in
 * `configuration.ts` (`applyStructuredBulkClasses`): unresolved Unknown,
 * not manually overridden, not locked by patient-ID/date role, no date/
 * identifier/free-text header signal, and an inferred type of number or
 * boolean. The engine remains the authority: if this list ever disagreed with
 * it, the batch would be refused by the domain, not silently accepted here.
 */
import type { StructuredColumnState, StructuredConfiguration } from "./configuration";

/** Why one family member is kept OUT of any joint classification. */
export type GroupExclusionReason =
  "decided" | "locked" | "date-signal" | "identifier-signal" | "free-text-signal" | "type";

export type GroupExcludedMember = {
  readonly column: StructuredColumnState;
  readonly reason: GroupExclusionReason;
};

export type StructuredColumnFamily = {
  /** Lowercase grouping key (the header prefix, case-folded). */
  readonly key: string;
  /** The prefix exactly as written in the headers (display only). */
  readonly label: string;
  readonly members: readonly StructuredColumnState[];
  readonly candidates: readonly StructuredColumnState[];
  readonly excluded: readonly GroupExcludedMember[];
};

/** Columns per member page in the C2.3 panel (approved contract). */
export const GROUP_MEMBER_PAGE_SIZE = 12;

/** Maximum masked cells shown at once for one explicit request. */
export const GROUP_SAMPLE_LIMIT = 20;

const DATE_HEADER = /(?:^|[^a-z0-9])(fecha|date|nacimiento|birth|visita|visit)(?:[^a-z0-9]|$)/i;
const IDENTIFIER_HEADER =
  /(?:^|[^a-z0-9])(paciente|patient|identificador|identifier|id|nombre|name|dni|nie|nif|direccion|address)(?:[^a-z0-9]|$)/i;
const FREE_TEXT_HEADER =
  /(?:^|[^a-z0-9])(nota|notas|observacion|observaciones|comentario|comentarios|texto|text|libre|free|email|correo|mail|telefono|phone|movil)(?:[^a-z0-9]|$)/i;

const SAFE_GROUP_TYPES: readonly StructuredColumnState["inferredType"][] = Object.freeze([
  "number",
  "boolean",
]);

/** The legible prefix before the first `_`, or `null` (never a guess). */
export function familyPrefix(header: string): string | null {
  const separator = header.indexOf("_");
  if (separator <= 0) return null;
  const prefix = header.slice(0, separator).trim();
  return /^[A-Za-z][A-Za-z0-9-]*$/.test(prefix) ? prefix : null;
}

/** Why one member cannot join a joint classification (mirrors the V4 gate). */
export function groupExclusionReason(column: StructuredColumnState): GroupExclusionReason | null {
  if (column.effectiveClass !== "unknown" || column.overridden) return "decided";
  if (column.actionLocked || column.dateRole !== "none") return "locked";
  if (DATE_HEADER.test(column.header)) return "date-signal";
  if (IDENTIFIER_HEADER.test(column.header)) return "identifier-signal";
  if (FREE_TEXT_HEADER.test(column.header)) return "free-text-signal";
  if (!SAFE_GROUP_TYPES.includes(column.inferredType)) return "type";
  return null;
}

/** Reviewer-facing explanation for one excluded member. */
export function groupExclusionLabel(reason: GroupExclusionReason): string {
  switch (reason) {
    case "decided":
      return "Ya tiene una clasificación o una decisión humana";
    case "locked":
      return "Bloqueada por la identidad del paciente o una fecha";
    case "date-signal":
      return "Señal de fecha: requiere una política específica";
    case "identifier-signal":
      return "Posible identificador directo: se revisa por separado";
    case "free-text-signal":
      return "Posible texto libre: requiere revisión de contenido";
    case "type":
      return "Tipo de dato no agrupable: se revisa por separado";
  }
}

/**
 * Derive every header family with its strict candidates and its excluded
 * members. Families keep their first appearance order; the panel decides which
 * ones are actually offered.
 */
export function deriveStructuredColumnFamilies(
  configuration: StructuredConfiguration
): readonly StructuredColumnFamily[] {
  const grouped = new Map<
    string,
    { label: string; members: StructuredColumnState[]; order: number }
  >();
  for (const column of configuration.columns) {
    const prefix = familyPrefix(column.header);
    if (prefix === null) continue;
    const key = prefix.toLowerCase();
    const current = grouped.get(key);
    if (current === undefined) {
      grouped.set(key, { label: prefix, members: [column], order: column.columnIndex });
    } else {
      current.members.push(column);
    }
  }
  return [...grouped.entries()]
    .sort((left, right) => left[1].order - right[1].order)
    .map(([key, entry]) => {
      const candidates: StructuredColumnState[] = [];
      const excluded: GroupExcludedMember[] = [];
      for (const column of entry.members) {
        const reason = groupExclusionReason(column);
        if (reason === null) candidates.push(column);
        else excluded.push({ column, reason });
      }
      return {
        key,
        label: entry.label,
        members: Object.freeze([...entry.members]),
        candidates: Object.freeze(candidates),
        excluded: Object.freeze(excluded),
      };
    });
}

/**
 * Whether a family is worth offering for a joint decision: at least three
 * headers share the prefix and at least two are still strict candidates — or
 * the family already carries group decisions that must stay undoable.
 */
export function isOfferedFamily(
  family: StructuredColumnFamily,
  groupClassifiedIndices: readonly number[]
): boolean {
  if (family.members.length < 3) return false;
  if (family.candidates.length >= 2) return true;
  return family.members.some((member) => groupClassifiedIndices.includes(member.columnIndex));
}
