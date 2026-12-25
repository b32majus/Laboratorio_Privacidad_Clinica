/**
 * V4 ReviewSession domain model (Work Order T01).
 *
 * Pure, DOM-independent, dependency-free ESM module.
 * Owns: immutable source text, normalized detections with stable session IDs,
 * explicit review decisions, manual detections anchored to source offsets,
 * progress, preview and final text. Final output is derived from source
 * offsets + decisions only, never from rendered markup.
 *
 * Decision statuses:
 *   - 'pending'   initial implicit state (no stored decision yet)
 *   - 'accepted'  use the engine/manual proposal (`proposed`, may be '' for
 *                 deletions); rejected for detections without a proposal
 *   - 'modified'  explicit replacement text supplied by the reviewer
 *   - 'restored'  keep the original span; an explicit completed decision that
 *                 stays visible in progress data (Privacy Gate warnings)
 *
 * Fail-closed semantics (D-009): every detection defaults to
 * requiresReview = true unless the caller explicitly supplies a rule or
 * value. Unknown classification never defaults to auto-accept. Export
 * (getFinalText) throws while any requiresReview detection is pending.
 *
 * Low-confidence candidates (Work Order T14 #18, WU-B): a below-threshold
 * engine candidate reaches the session as a NORMAL detection carrying the
 * explicit marker `lowConfidence: true` plus the facts the engine produced
 * (`proposed`, `reason`, immutable offsets). Candidates follow the same
 * fail-closed rule as every other engine detection — they default to
 * `requiresReview: true`, stay pending until the reviewer decides them and
 * therefore block `canFinalize`/`getFinalText`. They are deliberately NOT
 * subject to the `options.requiresReview` rule (which takes an entity): that
 * asymmetry is intentional because unknown privacy state must never silently
 * become KEEP. Adjudication introduces NO new decision kind: `accepted`
 * treats (applies `proposed`), `restored` declines (keeps the original span
 * as an explicit completed decision), `modified` supplies a replacement and
 * `pending` resets. `canFinalize`, `getPendingDetections`, `getFinalText`,
 * `getEffectiveStatus` and `composeText` keep their exact semantics; only the
 * marker, its validation and the `getProgress` low-confidence views are new.
 * `original` keeps being re-derived from the immutable source text by
 * `normalizeDetection`, so candidate/detector metadata can never define a
 * span's text.
 *
 * Immutability style: every mutating operation (applyDecision,
 * addManualDetection) returns a NEW frozen session object; inputs
 * (Processor results, caller detection arrays, prior sessions) are never
 * mutated. Detections and decisions are defensively copied and frozen.
 */

/** Typed error exported by this module; carries a machine-readable code. */
export class ReviewSessionError extends Error {
  /**
   * @param {string} code machine-readable error code
   * @param {string} message human-readable description
   */
  constructor(code, message) {
    super(message);
    this.name = 'ReviewSessionError';
    this.code = code;
  }
}

const DECISION_STATUSES = new Set(['pending', 'accepted', 'modified', 'restored']);
const DETECTION_SOURCES = new Set(['engine', 'manual']);

/**
 * Deterministic 32-bit FNV-1a hash (hex). Plain JS so the module stays
 * runnable in any engine without platform crypto.
 * @param {string} value
 * @returns {string}
 */
function fnv1aHex(value) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Stable detection ID: derived from the session namespace + detection
 * content (source, type, offsets, original text) + a content-duplicate
 * ordinal. Never the array index alone; identical inputs always produce
 * identical IDs, and IDs do not change as decisions accumulate.
 */
function computeStableId(sessionId, detection, duplicateOrdinal) {
  const content = [detection.source, detection.type, detection.start, detection.end, detection.original].join('\u0000');
  const hash = fnv1aHex(`${sessionId}\u0000${content}`);
  const duplicateSuffix = duplicateOrdinal > 0 ? `-${duplicateOrdinal + 1}` : '';
  return `det-${sessionId}-${hash}${duplicateSuffix}`;
}

function assertInteger(name, value) {
  if (!Number.isInteger(value)) {
    throw new ReviewSessionError('INVALID_OFFSET', `${name} must be an integer, got: ${String(value)}`);
  }
}

function normalizeDetection(raw, originalText, index) {
  if (!raw || typeof raw !== 'object') {
    throw new ReviewSessionError('INVALID_DETECTION', `detection at index ${index} is not an object`);
  }
  const start = raw.start;
  const end = raw.end;
  assertInteger(`detections[${index}].start`, start);
  assertInteger(`detections[${index}].end`, end);
  if (start < 0 || end < 0) {
    throw new ReviewSessionError('INVALID_OFFSET', `detections[${index}] has a negative offset`);
  }
  if (start > end) {
    throw new ReviewSessionError('INVALID_OFFSET', `detections[${index}] has start > end (${start} > ${end})`);
  }
  if (end > originalText.length) {
    throw new ReviewSessionError(
      'INVALID_OFFSET',
      `detections[${index}] is out of bounds (end ${end} > source length ${originalText.length})`,
    );
  }
  if (typeof raw.type !== 'string' || raw.type.length === 0) {
    throw new ReviewSessionError('INVALID_DETECTION', `detections[${index}] must have a non-empty type`);
  }
  const source = raw.source === undefined ? 'engine' : raw.source;
  if (!DETECTION_SOURCES.has(source)) {
    throw new ReviewSessionError('INVALID_DETECTION', `detections[${index}] has unknown source: ${String(source)}`);
  }
  // Fail-closed default (D-009): requireReview unless explicitly false.
  const requiresReview = raw.requiresReview === undefined ? true : Boolean(raw.requiresReview);
  // Low-confidence candidate marker (T14 #18, WU-B): fail closed on a
  // non-boolean value so a malformed marker can never be silently coerced.
  if (raw.lowConfidence !== undefined && typeof raw.lowConfidence !== 'boolean') {
    throw new ReviewSessionError(
      'INVALID_DETECTION',
      `detections[${index}].lowConfidence must be a boolean when present, got: ${String(raw.lowConfidence)}`,
    );
  }
  // Canonical source span (authority: exact text comes from source offsets):
  // `original` is ALWAYS derived from the immutable source text, so stale or
  // inconsistent detector metadata can never alter pending preview, restored
  // final output or any other rendered span.
  const normalized = { type: raw.type, start, end, source, requiresReview, original: originalText.slice(start, end) };
  // Omit optional keys entirely when undefined so deep-equality snapshots
  // of the session stay stable.
  if (raw.subtype !== undefined) normalized.subtype = raw.subtype;
  if (raw.confidence !== undefined) normalized.confidence = raw.confidence;
  if (raw.proposed !== undefined) normalized.proposed = raw.proposed;
  if (raw.reason !== undefined) normalized.reason = raw.reason;
  if (raw.note !== undefined) normalized.note = raw.note;
  // Copy the marker ONLY when it is literally true; omit it for false or
  // undefined so deep-equality snapshots of unaffected sessions stay stable.
  if (raw.lowConfidence === true) normalized.lowConfidence = true;
  return normalized;
}

/**
 * Create a review session. Caller inputs are never mutated: the source
 * text is captured as-is (strings are immutable) and detections are
 * defensively copied and frozen.
 *
 * @param {object} input
 * @param {string} input.originalText immutable source text
 * @param {Array<object>} input.detections raw detections (engine or manual shape)
 * @param {string} [input.sessionId] namespace for stable detection IDs
 * @returns {object} frozen session
 */
export function createReviewSession({ originalText, detections, sessionId }) {
  if (typeof originalText !== 'string') {
    throw new ReviewSessionError('INVALID_SOURCE', 'originalText must be a string');
  }
  if (!Array.isArray(detections)) {
    throw new ReviewSessionError('INVALID_DETECTION', 'detections must be an array');
  }
  const namespace = sessionId === undefined || sessionId === null ? 'session' : String(sessionId);

  const normalized = detections.map((raw, index) => normalizeDetection(raw, originalText, index));

  // Deterministic ID assignment; duplicates (identical content) get an
  // ordinal that depends only on content, not array position. A finite
  // content hash can map two distinct detections onto the same id, so each
  // resolved id is checked against the ids already assigned in this session
  // and deterministically disambiguated when taken by different content.
  // Uniqueness within the session is therefore enforced, not assumed; the
  // algorithm depends only on detection content and array order, so the same
  // inputs always produce the same ids and existing ids never change when
  // detections are added later.
  const contentCounts = new Map();
  const usedIds = new Map();
  const withIds = normalized.map((detection) => {
    const contentKey = [detection.source, detection.type, detection.start, detection.end, detection.original].join('\u0000');
    const ordinal = contentCounts.get(contentKey) ?? 0;
    contentCounts.set(contentKey, ordinal + 1);
    let id = computeStableId(namespace, detection, ordinal);
    if (usedIds.has(id) && usedIds.get(id) !== contentKey) {
      let n = 1;
      while (usedIds.has(`${id}-x${n}`) && usedIds.get(`${id}-x${n}`) !== contentKey) n += 1;
      id = `${id}-x${n}`;
    }
    usedIds.set(id, contentKey);
    return Object.freeze({ id, ...detection });
  });

  return Object.freeze({
    originalText,
    sessionId: namespace,
    detections: Object.freeze(withIds),
    decisions: Object.freeze({}),
  });
}

function assertSession(session) {
  if (!session || typeof session !== 'object' || !Array.isArray(session.detections)) {
    throw new ReviewSessionError('INVALID_SESSION', 'expected a ReviewSession object');
  }
}

function findDetection(session, id) {
  const detection = session.detections.find((d) => d.id === id);
  if (!detection) {
    throw new ReviewSessionError('UNKNOWN_DETECTION', `no detection with id: ${String(id)}`);
  }
  return detection;
}

/**
 * Return the decision for a detection. Pending is the implicit initial
 * state and is therefore not stored in the decisions map.
 */
export function getDecision(session, id) {
  assertSession(session);
  findDetection(session, id); // validate the id belongs to this session
  const stored = session.decisions[id];
  if (stored) return stored;
  return Object.freeze({ status: 'pending' });
}

/**
 * Effective decision status of one detection — the single coherent
 * derivation every decision-state consumer must use (ARCH-011 coherence,
 * Work Order T11 #15 WU4).
 *
 * Returns:
 *   - the stored decision status ('accepted' | 'modified' | 'restored')
 *     when an explicit decision exists;
 *   - 'pending' when the detection requiresReview AND is undecided (the
 *     implicit initial state; blocks export — D-009 fail-closed);
 *   - 'not-required' when the detection has requiresReview = false AND is
 *     undecided: policy determined that review is not required and no
 *     human decision was recorded. This is factually NOT 'pending'
 *     (nothing awaits a decision) and NEVER 'accepted' (no human accepted
 *     anything — ARCH-011 invariant); the span renders its original per
 *     the resolveSpan rules.
 *
 * Single-sourcing note: getDecision keeps returning the implicit 'pending'
 * for every undecided detection (unchanged T01 semantics) and
 * getPendingDetections/canFinalize/getProgress/getFinalText keep their
 * exact current semantics; only this accessor adds the requiresReview
 * distinction so mapping-level status and aggregate pending/finalize data
 * (e.g. Confidential Audit trace) can never contradict.
 *
 * @param {object} session
 * @param {string} id detection id
 * @returns {'accepted'|'modified'|'restored'|'pending'|'not-required'}
 */
export function getEffectiveStatus(session, id) {
  assertSession(session);
  const detection = findDetection(session, id);
  const stored = session.decisions[id];
  if (stored) return stored.status;
  return detection.requiresReview ? 'pending' : 'not-required';
}

/**
 * Apply a review decision. Returns a NEW frozen session; the input session
 * is never mutated.
 *
 * @param {object} session
 * @param {string} id detection id
 * @param {'accepted'|'modified'|'restored'|'pending'} decision
 * @param {object} [extras]
 * @param {string} [extras.replacement] required for 'modified'
 * @param {string} [extras.note] optional reviewer note
 * @returns {object} new frozen session
 */
export function applyDecision(session, id, decision, extras = {}) {
  assertSession(session);
  const detection = findDetection(session, id); // validate the id belongs to this session
  if (!DECISION_STATUSES.has(decision)) {
    throw new ReviewSessionError(
      'INVALID_DECISION',
      `unknown decision status: ${String(decision)} (expected one of ${[...DECISION_STATUSES].join(', ')})`,
    );
  }
  // Accepted means accepting an EXISTING proposal. A detection without one
  // (e.g. a manual detection) must not be completable via 'accepted'; the
  // deletion encoding (proposed === '') is a valid proposal and stays so.
  if (decision === 'accepted' && detection.proposed === undefined) {
    throw new ReviewSessionError(
      'INVALID_DECISION',
      `decision 'accepted' requires an existing proposal; detection ${id} has no proposal (use 'modified' with a replacement, or 'restored')`,
    );
  }
  if (extras.note !== undefined && typeof extras.note !== 'string') {
    throw new ReviewSessionError('INVALID_NOTE', 'note must be a string');
  }
  if (extras.replacement !== undefined && typeof extras.replacement !== 'string') {
    throw new ReviewSessionError('INVALID_REPLACEMENT', 'replacement must be a string');
  }
  if (decision === 'modified' && typeof extras.replacement !== 'string') {
    throw new ReviewSessionError('INVALID_REPLACEMENT', "decision 'modified' requires a replacement string");
  }

  let stored;
  if (decision === 'pending') {
    stored = undefined; // reset to implicit initial state
  } else if (decision === 'modified') {
    stored = Object.freeze(
      extras.note === undefined
        ? { status: decision, replacement: extras.replacement }
        : { status: decision, replacement: extras.replacement, note: extras.note },
    );
  } else {
    // 'accepted' uses the proposal (proposed may be '' for deletions);
    // 'restored' keeps the original span as an explicit completed decision.
    stored = Object.freeze(
      extras.note === undefined
        ? { status: decision }
        : { status: decision, note: extras.note },
    );
  }

  const decisions = { ...session.decisions };
  if (stored === undefined) {
    delete decisions[id];
  } else {
    decisions[id] = stored;
  }
  // Keep the detection list identical (IDs survive decisions).
  return Object.freeze({
    ...session,
    detections: session.detections,
    decisions: Object.freeze(decisions),
  });
}

/**
 * Add a manual detection anchored to the immutable source offsets.
 * Validated: integer offsets, 0 <= start <= end <= source length,
 * non-empty type. Always source 'manual' and requiresReview true.
 * Returns a NEW frozen session.
 */
export function addManualDetection(session, { start, end, type, subtype, note }) {
  assertSession(session);
  const raw = { start, end, type, subtype, note, source: 'manual', requiresReview: true };
  const detection = normalizeDetection(raw, session.originalText, 'manual');

  const namespace = session.sessionId;
  // Rebuild the resolved-id registry from the existing session so the new
  // detection cannot alias an existing identity; existing ids are never
  // recomputed or renumbered.
  const usedIds = new Map();
  for (const d of session.detections) {
    if (!usedIds.has(d.id)) {
      usedIds.set(d.id, [d.source, d.type, d.start, d.end, d.original].join('\u0000'));
    }
  }
  const contentKey = [detection.source, detection.type, detection.start, detection.end, detection.original].join('\u0000');
  const ordinal = session.detections.filter(
    (d) => [d.source, d.type, d.start, d.end, d.original].join('\u0000') === contentKey,
  ).length;
  let id = computeStableId(namespace, detection, ordinal);
  if (usedIds.has(id) && usedIds.get(id) !== contentKey) {
    let n = 1;
    while (usedIds.has(`${id}-x${n}`) && usedIds.get(`${id}-x${n}`) !== contentKey) n += 1;
    id = `${id}-x${n}`;
  }
  const withId = Object.freeze({ id, ...detection });

  return Object.freeze({
    ...session,
    detections: Object.freeze([...session.detections, withId]),
    decisions: session.decisions,
  });
}

/**
 * Decide what a detection's span renders as, given its decision.
 * - pending + requiresReview  → original (preview) / blocked for final
 * - pending + !requiresReview → original (no review needed)
 * - accepted                  → proposal (proposed may be '' for deletion)
 * - modified                  → explicit replacement
 * - restored                  → exact original span
 */
export function resolveSpan(session, detection) {
  const decision = session.decisions[detection.id];
  const status = decision ? decision.status : 'pending';
  const replacement = status === 'modified' ? decision.replacement
    : status === 'accepted' ? (detection.proposed ?? detection.original) : detection.original;
  // An explicit narrative deletion leaves a constant marker, not a value
  // proportional to original length. Pending and restored spans are unchanged.
  return replacement === '' && (status === 'accepted' || status === 'modified')
    ? (session.deletionMarker === 'XXX' ? 'XXX' : '') : replacement;
}

/**
 * B2 longitudinality: only explicit encounter labels at a line or sentence
 * boundary. The sentence boundary also supports flattened digital PDF text. The
 * reviewer attests that they describe encounters of one patient; dates or
 * narrative paragraphs alone are never inferred to be visits. The complete
 * plan is suppressed if existing numbering, overlap or known distinct
 * patient groups would make it ambiguous. No text from the source is copied
 * into the plan. Offsets refer only to the immutable original source.
 */
export function getVisitHeadingPlan(session) {
  assertSession(session);
  const source = session.originalText;
  if (source.length > 1000000 || (session.identityGroups?.length ?? 0) > 1 ||
      /(?:^|[\r\n]|[.!?][ \t]+)[ \t]*(?:Visita|Consulta)[ \t]+[0-9]+\b/imu.test(source)) return Object.freeze([]);
  const headings = [];
  const pattern = /(^|[\r\n]|[.!?][ \t]+)([ \t]*)(Visita|Consulta)([ \t]+(?:inicial|de seguimiento))?([ \t]*):(?=[ \t\r\n]|$)/gimu;
  const known = [...session.detections].sort((a,b) => a.start-b.start || a.end-b.end);
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const start = match.index + match[1].length;
    const end = match.index + match[0].length;
    while (cursor < known.length && known[cursor].end <= start) cursor++;
    if (cursor < known.length && known[cursor].start < end) return Object.freeze([]);
    if (headings.length >= 1000) return Object.freeze([]);
    const number = headings.length + 1;
    const insertionOffset = start + match[2].length + match[3].length + (match[4]?.length ?? 0);
    const suffix = /^visita$/iu.test(match[3]) && !match[4] ? ` ${number}` : ` (Visita ${number})`;
    headings.push(Object.freeze({ insertionOffset, suffix }));
  }
  return Object.freeze(headings.length >= 2 ? headings : []);
}

/**
 * Deterministically compose source text + decisions. Spans are ordered by
 * source offsets (start, then end). The engine de-overlaps detections, but
 * if given adjacent or overlapping spans this still composes deterministically:
 * a span starting before the current cursor contributes no leading text.
 */
function composeText(session) {
  const sorted = [...session.detections].sort((a, b) => a.start - b.start || a.end - b.end);
  let cursor = 0;
  const headingPlan = session.visitNumbering === true ? getVisitHeadingPlan(session) : [];
  // Only augment copied source segments, never an engine/manual replacement.
  // The plan contains no insertion within a reviewed detection.
  let headingCursor = 0;
  const sourceSegment = (start, end) => {
    let text = '';
    let from = start;
    while (headingCursor < headingPlan.length && headingPlan[headingCursor].insertionOffset < end) {
      const heading = headingPlan[headingCursor++];
      if (heading.insertionOffset < from) continue;
      text += session.originalText.slice(from, heading.insertionOffset) + heading.suffix;
      from = heading.insertionOffset;
    }
    return text + session.originalText.slice(from, end);
  };
  let out = '';
  let afterDeletedField = false;
  let priorAddressGeneralization = false;
  let priorAddressPostal = false;
  for (const [index, detection] of sorted.entries()) {
    if (detection.end <= cursor) continue; // fully covered by a previous span
    let before = sourceSegment(cursor, Math.max(cursor, detection.start));
    let replacement = resolveSpan(session, detection);
    const decision = session.decisions[detection.id];
    if (
      replacement === '' && (decision?.status === 'accepted' || decision?.status === 'modified') &&
      (detection.type === 'IDENTIFICADOR' || (detection.type === 'FECHA' && decision.status === 'accepted' && detection.source === 'engine'))
    ) {
      // Match only a recognized label for this specific deleted identifier.
      // No global cleanup, no inference about clinical prose, and no edits
      // to undecided/restored spans. Horizontal whitespace only.
      // A standalone DNI at the end of a field may have no colon or
      // closing punctuation. Keep the preceding clinical sentence intact.
      const lastDni = detection.subtype === 'dni' &&
        /^[ \t]*\.?[ \t]*$/u.test(session.originalText.slice(detection.end)) &&
        /(^|[.;\r\n])[ \t]*DNI(?:[ \t]*:[ \t]*|[ \t]+)$/iu.exec(before);
      if (lastDni && (lastDni[1] || cursor === 0 || afterDeletedField) &&
          index === sorted.length - 1) {
        out += before.slice(0, lastDni.index) + lastDni[1];
        cursor = session.originalText.length;
        continue;
      }
      const labels = {
        email: /(^|[.;\n\r][ \t]*)(?:Correo|Email|E-mail)[ \t]*:[ \t]*$/iu,
        telefono: /(^|[.;\n\r][ \t]*)(?:(?:Tel[eé]fono|Tfno|M[oó]vil|Tel)[ \t]*(?::[ \t]*|[ \t]+)(?:\+34[ \t]+)?|\+34[ \t]+)$/iu,
        nhc: /(^|[.;\n\r][ \t]*)(?:N[úu]mero[ \t]+de[ \t]+historia(?:[ \t]+cl[ií]nica)?|NHC)[ \t]*[:\-][ \t]*$/iu,
        tarjeta_sanitaria: /(^|[.;\n\r][ \t]*)(?:CIP|SIP|TIS|TSI|Tarjeta[ \t]+sanitaria)(?:[ \t]+auton(?:ó|o\u0301?)mic[oa])?[ \t]*[:\-][ \t]*$/iu,
        dni: /(^|[.;\n\r][ \t]*)(?:DNI|NIF|NIE)(?:[ \t]+fictici[oa][ \t]*:?[ \t]*|[ \t]*:[ \t]*)$/iu,
        nie: /(^|[.;\n\r][ \t]*)(?:NIE)(?:[ \t]+fictici[oa][ \t]*:?[ \t]*|[ \t]*:[ \t]*)$/iu,
        fecha_completa: /(^|[.;\n\r][ \t]*)(?:Fecha[ \t]+(?:de[ \t]+)?nacimiento)[ \t]*:?[ \t]*$/iu,
        pasaporte: /(^|[.;\n\r][ \t]*)(?:pasaporte|passport)(?:[ \t]+fictici[oa][ \t]*:?[ \t]*|[ \t]*:[ \t]*)$/iu,
      };
      const label = Object.prototype.hasOwnProperty.call(labels, detection.subtype)
        ? labels[detection.subtype] : null;
      const prefix = label?.exec(before);
      const suffix = /^(?:\.[ \t]*(?=[A-ZÁÉÍÓÚÑ]|[\r\n]|$)|[ \t]*;[ \t]*(?=\S))/u.exec(session.originalText.slice(detection.end));
      // An earlier edited span is not a new field boundary unless it was
      // itself a complete deleted field. Keep the preceding delimiter.
      if (prefix && suffix &&
          (prefix[1] !== '' || cursor === 0 || afterDeletedField) &&
          (sorted[index + 1]?.start ?? Infinity) >= detection.end + suffix[0].length) {
        out += before.slice(0, prefix.index) + prefix[1];
        cursor = detection.end + suffix[0].length;
        // Only drop the line terminator of a fully removed leading field.
        // Never trim source whitespace generally.
        if (out === '' && (sorted[index + 1]?.start ?? Infinity) > cursor) {
          const leadingBreak = /^(?:\r\n|\n|\r)/.exec(session.originalText.slice(cursor));
          if (leadingBreak) cursor += leadingBreak[0].length;
        }
        priorAddressGeneralization = false;
        priorAddressPostal = false;
        afterDeletedField = true;
        continue;
      }
    }
    // Repair a duplicate label only at the seam of an accepted engine
    // transformation. Manual edits and existing literal repetitions remain
    // untouched; restoration recomposes the original.
    const acceptedEngine = decision?.status === 'accepted' && detection.source === 'engine';
    if (acceptedEngine && detection.type === 'FECHA' &&
        /^Visita[ \t]+\d+\b/u.test(replacement) &&
        /(?:^|[.;\n\r][ \t]*)Visita[ \t]*:?[ \t]+$/iu.test(before)) {
      before = before.replace(/\bVisita[ \t]*:?[ \t]+$/iu, '');
    }
    if (acceptedEngine && detection.type === 'UBICACION' &&
        detection.subtype === 'direccion' && replacement === 'Zona Geografica') {
      before = before.replace(/(^|[.;\n\r][ \t]*)(direcci[oó]n)[ \t]+$/iu, '$1$2: ');
    }
    // A single address followed by its postal code/locality can yield two
    // identical generalizations. Collapse only that exact adjacent seam;
    // do not merge separate location mentions or modified/restored spans.
    if (priorAddressPostal && acceptedEngine &&
        detection.type === 'UBICACION' && detection.subtype === 'ciudad' &&
        replacement === 'Zona Geografica' && /^[, \t]*$/u.test(before)) {
      before = '';
      replacement = '';
    }
    const next = sorted[index + 1];
    const retainAddressSeam = priorAddressGeneralization && acceptedEngine &&
      detection.type === 'IDENTIFICADOR' && detection.subtype === 'codigo_postal' &&
      replacement === '' && /^[, \t]*$/u.test(before) &&
      next?.type === 'UBICACION' && next.subtype === 'ciudad' &&
      next.source === 'engine' && session.decisions[next.id]?.status === 'accepted' &&
      next.proposed === 'Zona Geografica' &&
      /^[ \t]*$/u.test(session.originalText.slice(detection.end, next.start));
    if (retainAddressSeam) before = '';
    priorAddressPostal = retainAddressSeam;
    priorAddressGeneralization = acceptedEngine && detection.type === 'UBICACION' &&
        detection.subtype === 'direccion' && replacement === 'Zona Geografica';
    afterDeletedField = false;
    out += before;
    out += replacement;
    cursor = detection.end;
  }
  out += sourceSegment(cursor, session.originalText.length);
  return out;
}

/**
 * Derived purely from state (source text + detections + decisions).
 * Pending detections render their original span. No DOM involved.
 */
export function getPreview(session) {
  assertSession(session);
  return composeText(session);
}

/**
 * Detections that still require an explicit decision before export.
 */
export function getPendingDetections(session) {
  assertSession(session);
  return session.detections.filter(
    (detection) => detection.requiresReview && !(session.decisions[detection.id]),
  );
}

/**
 * Non-throwing export gate: true when no requiresReview detection is pending.
 */
export function canFinalize(session) {
  return getPendingDetections(session).length === 0;
}

/**
 * Factual progress data for the review surface and the Privacy Gate.
 * Restored originals remain visible here (never silently dropped), and the
 * low-confidence candidate view (`lowConfidence` count plus the frozen
 * `lowConfidenceDetections` list, in detection order) mirrors the existing
 * `pendingDetections`/`restoredDetections` style. Every pre-T14 field and
 * derivation is unchanged.
 */
export function getProgress(session) {
  assertSession(session);
  const pending = getPendingDetections(session);
  const restoredDetections = session.detections.filter(
    (detection) => session.decisions[detection.id]?.status === 'restored',
  );
  const lowConfidenceDetections = session.detections.filter(
    (detection) => detection.lowConfidence === true,
  );
  const counts = { accepted: 0, modified: 0, restored: 0 };
  for (const detection of session.detections) {
    const status = session.decisions[detection.id]?.status;
    if (status && status in counts) counts[status] += 1;
  }
  return Object.freeze({
    total: session.detections.length,
    pending: pending.length,
    decided: session.detections.length - pending.length,
    accepted: counts.accepted,
    modified: counts.modified,
    restored: counts.restored,
    manual: session.detections.filter((detection) => detection.source === 'manual').length,
    lowConfidence: lowConfidenceDetections.length,
    pendingDetections: Object.freeze(pending),
    restoredDetections: Object.freeze(restoredDetections),
    lowConfidenceDetections: Object.freeze(lowConfidenceDetections),
    canFinalize: pending.length === 0,
  });
}

/**
 * Exact final text computed from source offsets and decisions.
 * Throws a typed ReviewSessionError (code MANDATORY_REVIEW_PENDING) while
 * any requiresReview detection is pending — fail-closed export gate.
 */
export function getFinalText(session) {
  assertSession(session);
  const pending = getPendingDetections(session);
  if (pending.length > 0) {
    throw new ReviewSessionError(
      'MANDATORY_REVIEW_PENDING',
      `cannot finalize: ${pending.length} mandatory review decision(s) pending`,
    );
  }
  return composeText(session);
}
