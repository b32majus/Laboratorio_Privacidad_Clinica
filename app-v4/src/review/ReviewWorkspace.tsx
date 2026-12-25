import { canAdjudicateTextFalsePositive } from "./text-false-positive.d026";
import {
  availableExactTextTreatment,
  type ExactClinicalTreatment,
} from "./text-exact-clinical.d026";
import {
  getTextIdentityGroups,
  type TextIdentityInput,
  type ReferenceKind,
  type ReferenceIdentityPlan,
} from "./text-identity.d026";
import { availableTextLocationTreatments, type TextLocationTreatment } from "./text-location.d026";
import type { PrivacyPolicyId } from "../domain/job";
import type { AgeBandWidth } from "../engine/age-operator";
import { availableTextAgeBands } from "./text-age.d026";
import {
  TextExceptionCategories,
  TextExceptionTreatment,
  TextIdentityPanel,
  TextReferencePanel,
} from "./TextExceptionPanels.d026";
import {
  nextExceptionPending,
  type SelectedProposalAction,
  textExceptionCategory,
  textExceptionGroups,
} from "./text-exceptions.d026";
/**
 * Review workspace (Work Order T07; SPEC_V4_APP_AND_REVIEW.md §4/§5/§9).
 *
 * Three-pane desktop layout, single-column stacked on tablet/mobile:
 *   first  — current entity, pending navigation and explicit decisions;
 *   center — document surface rendering the immutable source text with
 *            detection spans from session offsets (never parsed back into
 *            state), plus the preview derived from the session;
 *   last   — factual progress and filters, followed by the detection list.
 * On entry the local Review task is revealed without moving keyboard focus.
 *
 * Issue #83 evaluates but does not adopt grouped confirmation: identifiers,
 * low-confidence candidates, manual data and contextual retention need
 * item-specific review; no demonstrated benefit justifies another authority.
 * This is a bounded non-adoption, not a permanent prohibition.
 *
 * The component is CONTROLLED: the ReviewSession comes in as a prop and all
 * decisions go out through `onDecide`/`onAddManual` to the domain state
 * bridge. Selected entity, filters, drafts and the manual form are transient
 * UI state held here; they can never certify or mutate review state.
 *
 * Accessibility (SPEC §9): everything is native button/input semantics,
 * keyboard-operable with visible focus rings, status is conveyed as text
 * (never color alone), and there is no hover-only essential information.
 * No floating action bar (SPEC §5). No export surface (T08 owns it).
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactElement,
  type Ref,
} from "react";

import type { ReviewDetection, ReviewSession } from "../../../js/domain/review-session.js";
import { getPreview, getProgress, getVisitHeadingPlan } from "../../../js/domain/review-session.js";
import {
  type DecisionExtras,
  type ExplicitDecisionStatus,
  type ManualDetectionInput,
} from "./review-domain";
import {
  type DecisionStatus,
  type DocumentSegment,
  type StatusFilter,
  type WorkspaceFilters,
  buildDocumentSegments,
  decisionStatusOf,
  detectionTypes,
  statusLabel,
  visibleDetections,
} from "./reviewWorkspaceModel";

const focusRing =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

const CURRENT_DECISION_LABELS = {
  pending: "Pendiente",
  accepted: "Aceptada",
  modified: "Modificada",
  restored: "Original conservado",
};

const STATUS_LEGEND: readonly DecisionStatus[] = ["pending", "accepted", "modified", "restored"];

const STATUS_FILTERS: readonly { readonly value: StatusFilter; readonly label: string }[] = [
  { value: "all", label: "Todos los estados" },
  { value: "pending", label: "Pendientes" },
  { value: "decided", label: "Decididos" },
  { value: "accepted", label: "Aceptadas" },
  { value: "restored", label: "Conservados" },
  { value: "manual", label: "Manuales" },
  { value: "low-confidence", label: "Baja confianza" },
];

/**
 * D-025 C3: the five V3 manual-classification categories. Choosing one only
 * PREFILLS the existing editable manual type; the reviewer confirms it in the
 * canonical form and the domain remains the only authority that appends a
 * pending manual detection. They are a gesture vocabulary, not a detector
 * list, and never certify a diagnosis.
 */
const V3_MANUAL_TYPES: readonly { readonly label: string; readonly type: string }[] = [
  { label: "Nombre", type: "NOMBRE" },
  { label: "ID", type: "IDENTIFICADOR" },
  { label: "Fecha", type: "FECHA" },
  { label: "Lugar", type: "UBICACION" },
  { label: "Sospechoso", type: "SOSPECHOSO" },
];

/** Transient popover placement (pixels). Never an offset authority. */
type ManualPopoverAnchor = { readonly top: number; readonly left: number };

type KeepOriginalIntent = {
  readonly session: ReviewSession;
  readonly id: string;
  readonly type: string;
};

type ManualCapture = {
  readonly session: ReviewSession;
  readonly start: number;
  readonly end: number;
  readonly text: string;
};

type ManualReceipt = { readonly capture: ManualCapture; readonly type: string };
type ManualAdded = { readonly session: ReviewSession; readonly id: string };

type DecisionReceipt = {
  readonly session: ReviewSession;
  readonly id: string;
  readonly decision: ExplicitDecisionStatus;
  readonly replacement: string;
  readonly note: string | undefined;
};

export type ReviewWorkspaceProps = {
  /** The frozen domain session; the single review authority (D-004). */
  readonly session: ReviewSession;
  readonly clinicalExceptions?: boolean;
  readonly policyId?: PrivacyPolicyId;
  readonly onConfirmAgeBand?: (
    expected: ReviewSession,
    id: string,
    width: AgeBandWidth,
    policy: PrivacyPolicyId
  ) => void;
  readonly onConfirmFalsePositive?: (
    expected: ReviewSession,
    id: string,
    policy: PrivacyPolicyId,
    reason: string
  ) => void;
  readonly onConfirmExactClinical?: (
    expected: ReviewSession,
    id: string,
    treatment: ExactClinicalTreatment,
    policy: PrivacyPolicyId
  ) => void;
  readonly onConfirmLocationTreatment?: (
    expected: ReviewSession,
    id: string,
    action: TextLocationTreatment,
    policy: PrivacyPolicyId
  ) => void;
  readonly onConfirmSelectedProposals?: (
    expected: ReviewSession,
    ids: readonly string[],
    action: SelectedProposalAction,
    policy: PrivacyPolicyId
  ) => void;
  readonly onSetVisitNumbering?: (
    expected: ReviewSession,
    enabled: boolean,
    policy: PrivacyPolicyId
  ) => void;
  readonly onSetDeletionMarker?: (
    expected: ReviewSession,
    enabled: boolean,
    policy: PrivacyPolicyId
  ) => void;
  readonly onConfirmDirectDeletions?: (expected: ReviewSession, ids: readonly string[]) => void;
  readonly onConfirmReferencePlan?: (
    expected: ReviewSession,
    kind: ReferenceKind,
    ids: readonly string[],
    policy: PrivacyPolicyId,
    plan: ReferenceIdentityPlan
  ) => void;
  readonly onConfirmIdentity?: (
    expected: ReviewSession,
    input: TextIdentityInput,
    policy: PrivacyPolicyId,
    code: string
  ) => void;
  readonly onUndoIdentity?: (
    expected: ReviewSession,
    code: string,
    policy: PrivacyPolicyId
  ) => void;
  readonly onResetDecision?: (expected: ReviewSession, id: string) => void;
  /** Apply an explicit decision through the domain state bridge. */
  readonly onDecide: (
    id: string,
    decision: ExplicitDecisionStatus,
    extras?: DecisionExtras
  ) => void;
  /** Add a manual detection anchored to source offsets. */
  readonly onAddManual: (detection: ManualDetectionInput) => void;
  /**
   * Which already-accepted Review composition this workspace renders. The
   * three semantic panes are identical; only their source/visual/focus order
   * and responsive threshold differ. Presentation only — never review
   * authority. Defaults to the direct single Review.
   */
  readonly layout?: "single" | "batch" | "cells";
};

type ReviewLayout = "single" | "batch" | "cells";
type ReviewPane = "document" | "findings" | "inspector";
const REVIEW_STACK_QUERY: Record<ReviewLayout, string> = {
  single: "(max-width: 1023px)",
  batch: "(max-width: 720px)",
  cells: "(max-width: 1100px)",
};

function useReviewStacked(layout: ReviewLayout): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return () => {};
      }
      const media = window.matchMedia(REVIEW_STACK_QUERY[layout]);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    [layout]
  );
  const getSnapshot = useCallback(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(REVIEW_STACK_QUERY[layout]).matches,
    [layout]
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export function ReviewWorkspace(props: ReviewWorkspaceProps): ReactElement {
  const { session, onDecide, onAddManual } = props;
  const layout = props.layout ?? "single";
  const clinical = props.clinicalExceptions === true;
  const firstException = () => nextExceptionPending(session, "");
  const stacked = useReviewStacked(layout);

  const ordered = useMemo(
    () => [...session.detections].sort((a, b) => a.start - b.start || a.end - b.end),
    [session.detections]
  );
  const pending = ordered.filter((d) => decisionStatusOf(session, d.id) === "pending");
  // D-025 UX-F01: only a single Review's own work can be declared finished.
  // An empty document never asserts reviewed proposals; a new pending manual
  // datum (or any pending decision) revokes the notice automatically.
  const reviewComplete =
    layout === "single" && session.detections.length > 0 && pending.length === 0;

  // Transient UI state — never review authority.
  const [contextSession, setContextSession] = useState(session);
  const workspaceRef = useRef<HTMLElement>(null);
  const lastClickButton = useRef<HTMLButtonElement | null>(null);
  const replacementRef = useRef<HTMLInputElement>(null);
  const shortcutHelpRef = useRef<HTMLButtonElement>(null);
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    clinical ? firstException() : (pending[0]?.id ?? null)
  );
  const [filters, setFilters] = useState<WorkspaceFilters>({ status: "all", type: null });
  // D-025 C1: which accepted V3 mobile pane is visible on small screens.
  // Presentation only; it never selects, filters or decides anything.
  const [mobileView, setMobileView] = useState<"document" | "findings">("document");
  const [referenceMode, setReferenceMode] = useState<{
    session: ReviewSession;
    category: string;
  } | null>(null);
  const [replacementDraft, setReplacementDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const [manualCapture, setManualCapture] = useState<ManualCapture | null>(null);
  const [manualType, setManualType] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualReceipt, setManualReceipt] = useState<ManualReceipt | null>(null);
  const [manualAdded, setManualAdded] = useState<ManualAdded | null>(null);
  // D-025 C3: transient presence/placement of the contextual classifier. It
  // carries no text, offsets or session reference and disappears on any
  // session change, form opening or cancellation.
  const [manualPopover, setManualPopover] = useState<ManualPopoverAnchor | null>(null);
  const manualAuthorityRef = useRef(manualCapture);
  const sourceRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLButtonElement>(null);
  const manualPanelRef = useRef<HTMLFormElement>(null);
  const manualTypeRef = useRef<HTMLInputElement>(null);
  const manualNextRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const source = sourceRef.current;
    return () => {
      const selection = window.getSelection();
      if (
        selection &&
        (source?.contains(selection.anchorNode) || source?.contains(selection.focusNode))
      ) {
        selection.removeAllRanges();
      }
    };
  }, [session]);
  const [error, setError] = useState<string | null>(null);
  const [decisionReceipt, setDecisionReceipt] = useState<DecisionReceipt | null>(null);
  const [groupReceipt, setGroupReceipt] = useState<{
    session: ReviewSession;
    ids: readonly string[];
    code?: string;
    undo?: boolean;
    action?: SelectedProposalAction;
    referencePlan?: ReferenceIdentityPlan;
  } | null>(null);
  const [keepOriginalIntent, setKeepOriginalIntent] = useState<KeepOriginalIntent | null>(null);
  // Canonical decisions retain detection identity; manual appends retain the
  // existing prefix. A new session with repeated IDs/text is NOT continuity.
  const sameContext =
    contextSession === session ||
    (contextSession.sessionId === session.sessionId &&
      contextSession.originalText === session.originalText &&
      (contextSession.detections === session.detections ||
        ((contextSession.detections.length > 0 || session.decisions === contextSession.decisions) &&
          session.detections.length >= contextSession.detections.length &&
          contextSession.detections.every((d, i) => session.detections[i] === d))));
  if (!sameContext) {
    setContextSession(session);
    setSelectedId(clinical ? firstException() : (pending[0]?.id ?? null));
    setReplacementDraft("");
    setNoteDraft("");
    setError(null);
    setNavigationError(null);
    setKeepOriginalIntent(null);
    setDecisionReceipt(null);
    setGroupReceipt(null);
    setShortcutHelpOpen(false);
    setMobileView("document");
    setManualPopover(null);
  }
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && workspaceRef.current?.contains(active)) active.blur();
    // Entering Review (or a new source) reveals its local task, not the shell
    // or a long queue. No focus theft and no scrolling on decisions/rerenders.
    if (
      contextSession.detections.some((d) => decisionStatusOf(contextSession, d.id) === "pending")
    ) {
      workspaceRef.current?.scrollIntoView?.({ block: "start" });
    }
  }, [contextSession]);
  const intentRef = useRef(keepOriginalIntent);
  const keepOriginalRef = useRef<HTMLButtonElement>(null);
  const disposedRef = useRef(false);
  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      intentRef.current = null;
      manualAuthorityRef.current = null;
    };
  }, []);

  /**
   * Programmatic focus target for the small-viewport wayfinding route. The
   * inspector is focusable (`tabIndex={-1}`) so the route can hand focus to the
   * decision controls; this only ever runs on an explicit user activation.
   */
  const inspectorRef = useRef<HTMLElement>(null);
  const detectionListRef = useRef<HTMLElement>(null);
  const focusInspector = () => {
    inspectorRef.current?.focus();
  };
  // A refused, user-initiated navigation must reveal its explanation even
  // when the inspector spans more than one mobile viewport.
  useLayoutEffect(() => {
    const inspector = inspectorRef.current;
    if (navigationError && inspector && document.activeElement === inspector) {
      inspector
        .querySelector("[data-review-navigation-warning]")
        ?.scrollIntoView?.({ block: "nearest" });
    }
  }, [navigationError, mobileView]);

  // D-025 C1 corrective: the destination is CSS-hidden while the opposite
  // mobile tab is active. Reveal it first, then restore meaningful focus.
  const focusAfterViewRef = useRef<"inspector" | "findings" | null>(null);
  const revealWithFocus = (view: "document" | "findings", focus: "inspector" | "findings") => {
    if (mobileView === view) {
      // No state transition means no layout effect: focus the already-visible
      // destination immediately (including repeated visits to the same tab).
      focusAfterViewRef.current = null;
      const target = focus === "inspector" ? inspectorRef.current : detectionListRef.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "start" });
      return;
    }
    focusAfterViewRef.current = focus;
    setMobileView(view);
  };
  useLayoutEffect(() => {
    if (layout !== "single") return;
    const focus = focusAfterViewRef.current;
    if (focus === "inspector" && mobileView === "document") {
      focusAfterViewRef.current = null;
      inspectorRef.current?.focus({ preventScroll: true });
      inspectorRef.current?.scrollIntoView?.({ block: "start" });
    } else if (focus === "findings" && mobileView === "findings") {
      focusAfterViewRef.current = null;
      detectionListRef.current?.focus({ preventScroll: true });
      detectionListRef.current?.scrollIntoView?.({ block: "start" });
    }
  }, [mobileView, layout]);

  const segments = useMemo(() => buildDocumentSegments(session), [session]);
  const detections = useMemo(() => visibleDetections(session, filters), [session, filters]);
  const selected = selectedId
    ? (session.detections.find((d) => d.id === selectedId) ?? null)
    : null;
  const selectedIndex = ordered.findIndex((d) => d.id === selectedId);
  const previousPending = ordered
    .slice(0, Math.max(0, selectedIndex))
    .reverse()
    .find((d) => decisionStatusOf(session, d.id) === "pending");
  const nextPending = ordered
    .slice(selectedIndex + 1)
    .find((d) => decisionStatusOf(session, d.id) === "pending");
  const currentContextRef = useRef({ session, selected, policyId: props.policyId });
  currentContextRef.current = { session, selected, policyId: props.policyId };
  const currentManual = manualCapture?.session === session ? manualCapture : null;
  if (manualCapture !== null && currentManual === null) {
    manualAuthorityRef.current = null;
    setManualCapture(null);
    setManualType("");
    setManualPopover(null);
    setManualError(
      "El documento ha cambiado. Selecciona de nuevo un fragmento del texto original."
    );
  }
  if (manualAdded !== null && manualAdded.session !== session) setManualAdded(null);
  useEffect(() => {
    if (!currentManual) return;
    manualPanelRef.current?.scrollIntoView?.({ block: "start" });
    manualTypeRef.current?.focus({ preventScroll: true });
  }, [currentManual]);
  useEffect(() => {
    if (!manualReceipt) return;
    const { capture, type } = manualReceipt;
    const previous = capture.session;
    const added = session.detections.filter(
      (d) => !previous.detections.some((old) => old.id === d.id)
    );
    const detection = added[0];
    // A void bridge callback is not proof of success. Announce only the actual
    // canonical append, preserving the immutable source and prior review work.
    const applied =
      session !== previous &&
      session.originalText === previous.originalText &&
      session.sessionId === previous.sessionId &&
      session.decisions === previous.decisions &&
      session.detections.length === previous.detections.length + 1 &&
      previous.detections.every((old, i) => session.detections[i] === old) &&
      added.length === 1 &&
      detection.source === "manual" &&
      detection.requiresReview === true &&
      detection.start === capture.start &&
      detection.end === capture.end &&
      detection.original === capture.text &&
      detection.type === type;
    setManualReceipt(null);
    if (applied) {
      setManualCapture(null);
      setManualType("");
      setManualError(null);
      setManualAdded({ session, id: detection.id });
    } else if (session === previous) {
      manualAuthorityRef.current = capture;
      setManualError("No se pudo añadir el dato. Revisa el tipo y vuelve a intentarlo.");
    }
  }, [manualReceipt, session]);
  useEffect(() => {
    if (!manualAdded) return;
    manualNextRef.current?.scrollIntoView?.({ block: "nearest" });
    manualNextRef.current?.focus();
  }, [manualAdded]);
  const keepOriginalPending =
    keepOriginalIntent !== null &&
    keepOriginalIntent.session === session &&
    keepOriginalIntent.id === selected?.id &&
    keepOriginalIntent.type === selected.type;
  // Invalidate in render, not just after paint: intent cannot appear valid in
  // another context, or revive if the caller switches away and back.
  if (keepOriginalIntent !== null && !keepOriginalPending) {
    setKeepOriginalIntent(null);
  }
  intentRef.current = keepOriginalPending ? keepOriginalIntent : null;
  const clearKeepOriginal = () => {
    intentRef.current = null;
    setKeepOriginalIntent(null);
  };

  useEffect(() => {
    if (!decisionReceipt) return;
    const result = session.decisions[decisionReceipt.id];
    const applied =
      sameContext &&
      session !== decisionReceipt.session &&
      result?.status === decisionReceipt.decision &&
      result.note === decisionReceipt.note &&
      (result.status !== "modified" || result.replacement === decisionReceipt.replacement);
    setDecisionReceipt(null);
    if (applied) {
      setError(null);
      setNavigationError(null);
      setReplacementDraft("");
      setNoteDraft("");
      // D-025 C2: after a confirmed acceptance of the detection that is still
      // selected, reveal the next pending detection in text order. This moves
      // transient navigation only (selectedId): it never decides, so the next
      // detection stays pending until the reviewer acts on it explicitly.
      if (clinical && selectedId === decisionReceipt.id) {
        setSelectedId(nextExceptionPending(session, decisionReceipt.id));
      } else if (
        layout === "single" &&
        decisionReceipt.decision === "accepted" &&
        selectedId === decisionReceipt.id
      ) {
        const index = ordered.findIndex((detection) => detection.id === decisionReceipt.id);
        const next =
          index >= 0
            ? ordered
                .slice(index + 1)
                .find((detection) => decisionStatusOf(session, detection.id) === "pending")
            : undefined;
        if (next) setSelectedId(next.id);
      }
    } else {
      setError("No se pudo aplicar la decisión. El borrador se conserva; vuelve a intentarlo.");
    }
  }, [decisionReceipt, session, sameContext, layout, selectedId, ordered, clinical]);

  useEffect(() => {
    if (!groupReceipt) return;
    setGroupReceipt(null);
    if (
      sameContext &&
      session !== groupReceipt.session &&
      (groupReceipt.referencePlan
        ? groupReceipt.referencePlan.every((wanted) =>
            getTextIdentityGroups(session).some(
              (g) =>
                g.code === wanted.code &&
                g.referenceKind === wanted.referenceKind &&
                g.referenceId === wanted.referenceId &&
                g.memberIds.length === wanted.memberIds.length &&
                g.memberIds.every((id, i) => id === wanted.memberIds[i])
            )
          )
        : groupReceipt.code
          ? groupReceipt.undo
            ? !getTextIdentityGroups(session).some((g) => g.code === groupReceipt.code) &&
              groupReceipt.ids.every((id) => !session.decisions[id])
            : getTextIdentityGroups(session).some(
                (g) =>
                  g.code === groupReceipt.code &&
                  g.memberIds.length === groupReceipt.ids.length &&
                  g.memberIds.every((id, i) => id === groupReceipt.ids[i])
              )
          : groupReceipt.ids.every((id) => {
              const d = groupReceipt.session.detections.find((x) => x.id === id);
              const decision = session.decisions[id];
              return groupReceipt.action === "delete" && d?.proposed !== ""
                ? decision?.status === "modified" && decision.replacement === ""
                : decision?.status === "accepted";
            }))
    ) {
      setSelectedId(
        groupReceipt.undo
          ? groupReceipt.ids[0]
          : nextExceptionPending(session, groupReceipt.ids[groupReceipt.ids.length - 1])
      );
      setError(null);
    } else {
      setError("No se pudo confirmar la selección. Revisa los hallazgos actuales.");
    }
  }, [groupReceipt, session, sameContext]);

  /**
   * Single coherent detection-selection transition used by every selection
   * path (left detection list, document surface). Transient inspector drafts
   * belong to the current detection. Refuse navigation until the reviewer
   * submits or explicitly discards them; never silently lose typed work.
   */
  const selectDetection = (id: string | null) => {
    if (id === selectedId) return true;
    if (replacementDraft !== "" || noteDraft !== "") {
      setNavigationError(
        "Hay un borrador sin guardar. Aplica la decisión o descarta el borrador antes de cambiar de hallazgo."
      );
      focusInspector();
      return false;
    }
    clearKeepOriginal();
    setReferenceMode(null);
    setNavigationError(null);
    setError(null);
    setSelectedId(id);
    setReplacementDraft("");
    setNoteDraft("");
    return true;
  };

  /**
   * D-025 C1: selecting a finding from the left list on the V3 single layout
   * also reveals the document (where the decision controls live) on mobile.
   * A refused transition (unsaved inspector draft) keeps the current tab.
   */
  const selectFromList = (id: string) => {
    if (selectDetection(id)) {
      setMobileView("document");
    } else {
      // The existing warning is in the Inspector. A refused navigation with
      // an unsaved draft must never leave that warning behind a hidden pane.
      revealWithFocus("document", "inspector");
    }
  };

  const decide = (id: string, decision: ExplicitDecisionStatus) => {
    clearKeepOriginal();
    const note = noteDraft.trim().length > 0 ? { note: noteDraft.trim() } : {};
    try {
      if (decision === "modified") {
        onDecide(id, decision, { ...note, replacement: replacementDraft });
      } else {
        onDecide(id, decision, note);
      }
      setDecisionReceipt({ session, id, decision, replacement: replacementDraft, note: note.note });
    } catch {
      setError("No se pudo aplicar la decisión. El borrador se conserva; vuelve a intentarlo.");
    }
  };

  const submitManual = (event: { preventDefault(): void }) => {
    event.preventDefault();
    const capture = manualCapture;
    if (
      disposedRef.current ||
      !capture ||
      manualAuthorityRef.current !== capture ||
      currentContextRef.current.session !== capture.session
    )
      return;
    if (manualType.trim().length === 0) {
      setManualError("Escribe un tipo de dato para continuar.");
      return;
    }
    if (!validCapture(capture)) {
      setManualError(
        "No se puede comprobar el texto seleccionado. Selecciona de nuevo el texto original."
      );
      return;
    }
    manualAuthorityRef.current = null;
    try {
      onAddManual({ start: capture.start, end: capture.end, type: manualType.trim() });
      setManualReceipt({ capture, type: manualType.trim() });
    } catch {
      if (currentContextRef.current.session === capture.session && !disposedRef.current) {
        manualAuthorityRef.current = capture;
        setManualError("No se pudo añadir el dato. Revisa el tipo y vuelve a intentarlo.");
      }
    }
  };

  const keepOriginal = () => {
    if (!selected) return;
    if (["FECHA", "EDAD", "UBICACION"].includes(selected.type)) {
      decide(selected.id, "restored");
    } else {
      setKeepOriginalIntent({ session, id: selected.id, type: selected.type });
    }
  };

  /**
   * The single manual-capture entry point. `prefill` (D-025 C3) only seeds the
   * editable type; the capture itself is always re-proved by
   * {@link selectionOffsets} at activation time, so an invalidated selection
   * fails closed through the existing message.
   */
  const captureSelection = (prefill?: string) => {
    setManualPopover(null);
    const capture = selectionOffsets(sourceRef.current, session);
    manualAuthorityRef.current = capture;
    setManualCapture(capture);
    setManualType(prefill ?? "");
    setManualAdded(null);
    setManualError(
      capture ? null : "Selecciona un fragmento del texto original y vuelve a marcarlo."
    );
  };

  /**
   * D-025 C3: after a selection gesture inside the original document only
   * OFFER the V3 categories. Validity is decided by the existing offset
   * authority; the range rect is read solely to place the popover inside the
   * viewport. No text, offset or range is copied into the DOM or CSS, and an
   * in-progress manual form never opens a second one.
   */
  const handleSourceSelection = () => {
    if (layout !== "single" || currentManual) {
      setManualPopover(null);
      return;
    }
    if (!selectionOffsets(sourceRef.current, session)) {
      setManualPopover(null);
      return;
    }
    setManualPopover(manualPopoverPosition(rangeRect()));
  };

  const chooseManualType = (type: string) => {
    captureSelection(type);
  };

  const handleShortcut = (event: KeyboardEvent<HTMLElement>) => {
    const active = document.activeElement;
    if (
      !sameContext ||
      disposedRef.current ||
      !active ||
      !workspaceRef.current?.contains(active) ||
      !(event.target instanceof HTMLElement) ||
      event.target.closest(
        "input, textarea, select, [contenteditable]:not([contenteditable='false'])"
      ) ||
      active.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])") ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.repeat ||
      currentManual ||
      keepOriginalPending ||
      decisionReceipt ||
      groupReceipt ||
      (clinical &&
        !(event.key.toLowerCase() === "f" && event.target === markRef.current && !event.altKey) &&
        !event.target.closest(
          '.sx-review-inspector, [aria-label="Texto del documento con hallazgos"]'
        )) ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    if (event.altKey) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const target = event.key === "ArrowDown" ? nextPending : previousPending;
      if (target) selectDetection(target.id);
      return;
    }
    if (
      clinical &&
      selected &&
      getTextIdentityGroups(session).some((g) => g.memberIds.includes(selected.id))
    )
      return;
    switch (event.key.toLowerCase()) {
      case "a":
        if (!selected || selected.proposed === undefined) return;
        event.preventDefault();
        decide(selected.id, "accepted");
        break;
      case "m":
        if (!selected) return;
        event.preventDefault();
        replacementRef.current?.focus();
        break;
      case "k":
        if (!selected) return;
        event.preventDefault();
        keepOriginal();
        break;
      case "f":
        if (!selectionOffsets(sourceRef.current, session)) return;
        event.preventDefault();
        captureSelection();
        break;
    }
  };

  // Single authority for source/DOM order, spatial order, sequential Tab and
  // screen-reader order across the three accepted Review layouts. The three
  // semantic panes render exactly once; only their sequence changes. The panes
  // keep their full prop values, callbacks, refs and focus semantics.
  const paneOrder: readonly ReviewPane[] = stacked
    ? ["inspector", "document", "findings"]
    : layout === "single"
      ? ["document", "findings", "inspector"]
      : ["document", "inspector", "findings"];

  const category = selected
    ? textExceptionCategory(selected)
    : (textExceptionGroups(session)[0]?.category ?? null);
  const referenceExpanded =
    referenceMode?.session === session &&
    referenceMode.category === category &&
    props.policyId === "standard";
  const categoryProps = {
    session,
    category,
    selectedId,
    onSelect: (id: string) => {
      if (selectDetection(id)) {
        setMobileView("findings");
      } else revealWithFocus("document", "inspector");
    },
  };
  // A category click opens the occurrence list; a row's explicit Review action
  // opens the decision inspector even when the occurrence is already selected.
  const reviewOccurrence = (id: string) => {
    const changed = selectDetection(id);
    if (layout === "single") {
      revealWithFocus("document", "inspector");
    } else if (changed) {
      focusInspector();
      inspectorRef.current?.scrollIntoView?.({ block: "start" });
    }
  };
  const groupBlocked = Boolean(
    replacementDraft ||
    noteDraft ||
    currentManual ||
    keepOriginalPending ||
    decisionReceipt ||
    groupReceipt
  );

  // Shared step-navigation guard (including native browser Back/Forward).
  // Only transient inspector content can be discarded here; canonical
  // decisions stay with the existing ReviewSession.
  useEffect(() => {
    const guard = (event: Event) => {
      if (
        groupBlocked &&
        !window.confirm(
          "Hay un borrador o una confirmación sin aplicar. ¿Salir de esta pantalla sin aplicarlo?"
        )
      )
        event.preventDefault();
    };
    window.addEventListener("lab:before-step-navigation", guard);
    return () => window.removeEventListener("lab:before-step-navigation", guard);
  }, [groupBlocked]);

  const confirmSelectedProposals =
    props.onConfirmSelectedProposals && props.policyId
      ? (expected: ReviewSession, ids: readonly string[], action: SelectedProposalAction) => {
          if (
            groupBlocked ||
            currentContextRef.current.session !== expected ||
            disposedRef.current ||
            currentContextRef.current.policyId !== props.policyId
          )
            return;
          try {
            props.onConfirmSelectedProposals?.(expected, ids, action, props.policyId!);
            setGroupReceipt({ session: expected, ids, action });
          } catch {
            setError("No se pudo confirmar la selección. Revisa los hallazgos actuales.");
          }
        }
      : undefined;

  const secondaryTreatment = layout !== "single" && clinical && props.onConfirmDirectDeletions && (
    <div className="min-w-0">
      <TextExceptionTreatment
        {...categoryProps}
        onSelect={reviewOccurrence}
        onConfirmProposals={confirmSelectedProposals}
        blocked={groupBlocked}
        onConfirm={(expected, ids) => {
          if (groupBlocked || currentContextRef.current.session !== expected || disposedRef.current)
            return;
          try {
            props.onConfirmDirectDeletions?.(expected, ids);
            setGroupReceipt({ session: expected, ids });
          } catch {
            setError("No se pudo confirmar la selección. Revisa los hallazgos actuales.");
          }
        }}
      />
    </div>
  );
  const paneElements: Record<ReviewPane, ReactElement> = {
    document: (
      <DocumentPane
        key="document"
        sourceRef={sourceRef}
        markRef={markRef}
        manualError={currentManual ? null : manualError}
        session={session}
        segments={segments}
        selectedId={selectedId}
        onSelect={selectDetection}
        onUseSelection={() => captureSelection()}
        onSourceSelection={handleSourceSelection}
        typedChoice={chooseManualType}
        contextualPopover={manualPopover}
        showStatusLegend={layout === "single"}
        hidePreview={clinical && layout === "single"}
      />
    ),
    findings: (
      <FilterProgressPane
        key="findings"
        secondaryTreatment={secondaryTreatment}
        detectionListRef={detectionListRef}
        session={session}
        filters={filters}
        detections={detections}
        selectedId={selectedId}
        onFilterStatus={(status) => setFilters((current) => ({ ...current, status }))}
        onFilterType={(type) => setFilters((current) => ({ ...current, type }))}
        onSelect={layout === "single" ? selectFromList : selectDetection}
        onJumpToInspector={() => {
          if (layout === "single") revealWithFocus("document", "inspector");
          else focusInspector();
        }}
      />
    ),
    inspector: (
      <InspectorPane
        key="inspector"
        error={error}
        onViewSource={() => {
          sourceRef.current?.focus();
          sourceRef.current
            ?.querySelector<HTMLElement>('[aria-current="true"]')
            ?.scrollIntoView?.({ block: "nearest" });
        }}
        replacementRef={replacementRef}
        shortcutHelpRef={shortcutHelpRef}
        shortcutHelpOpen={shortcutHelpOpen}
        onToggleShortcutHelp={() => setShortcutHelpOpen((open) => !open)}
        onCloseShortcutHelp={() => {
          setShortcutHelpOpen(false);
          shortcutHelpRef.current?.focus();
        }}
        onReturnToDetections={() => {
          if (layout === "single") revealWithFocus("findings", "findings");
          else detectionListRef.current?.focus();
        }}
        previousPending={previousPending ?? null}
        nextPending={nextPending ?? null}
        onNavigate={(id) => selectDetection(id)}
        navigationError={navigationError}
        onDiscardDraft={() => {
          setReplacementDraft("");
          setNoteDraft("");
          setNavigationError(null);
        }}
        hiddenByFilter={selected !== null && !detections.some((d) => d.id === selected.id)}
        onShowAll={() => {
          setFilters({ status: "all", type: null });
          detectionListRef.current?.focus();
        }}
        inspectorRef={inspectorRef}
        session={session}
        selected={selected}
        replacementDraft={replacementDraft}
        noteDraft={noteDraft}
        manualCapture={currentManual}
        manualPanelRef={manualPanelRef}
        manualTypeRef={manualTypeRef}
        manualNextRef={manualNextRef}
        manualError={currentManual ? manualError : null}
        manualAdded={manualAdded?.session === session ? manualAdded : null}
        manualType={manualType}
        onReplacementDraft={setReplacementDraft}
        onNoteDraft={setNoteDraft}
        onDecide={decide}
        keepOriginalRef={keepOriginalRef}
        keepOriginalPending={keepOriginalPending}
        onKeepOriginal={keepOriginal}
        onCancelKeepOriginal={() => {
          clearKeepOriginal();
          keepOriginalRef.current?.focus();
        }}
        onConfirmKeepOriginal={() => {
          const requested = keepOriginalIntent;
          const current = currentContextRef.current;
          if (
            disposedRef.current ||
            requested === null ||
            intentRef.current !== requested ||
            current.session !== requested.session ||
            current.selected?.id !== requested.id ||
            current.selected.type !== requested.type
          )
            return;
          // Consume synchronously before the sole mutation bridge, including
          // repeated activation before React has committed the next render.
          clearKeepOriginal();
          decide(requested.id, "restored");
          keepOriginalRef.current?.focus();
        }}
        onCancelManual={() => {
          manualAuthorityRef.current = null;
          setManualCapture(null);
          setManualType("");
          setManualError(null);
          setManualPopover(null);
          markRef.current?.scrollIntoView?.({ block: "nearest" });
          markRef.current?.focus();
        }}
        onReviewManual={() => {
          if (manualAdded?.session !== currentContextRef.current.session) return;
          if (!selectDetection(manualAdded.id)) return;
          inspectorRef.current?.scrollIntoView?.({ block: "start" });
          focusInspector();
        }}
        onManualType={setManualType}
        onSubmitManual={submitManual}
        reviewComplete={reviewComplete}
        clinicalExceptions={clinical}
        policyId={props.policyId}
        ageBandBlocked={Boolean(
          replacementDraft ||
          noteDraft ||
          currentManual ||
          keepOriginalPending ||
          decisionReceipt ||
          groupReceipt
        )}
        onConfirmAgeBand={
          clinical && props.onConfirmAgeBand
            ? (expected, id, width, policy, label) => {
                const current = currentContextRef.current;
                if (
                  disposedRef.current ||
                  current.session !== expected ||
                  current.selected?.id !== id ||
                  current.policyId !== policy ||
                  replacementDraft ||
                  noteDraft ||
                  currentManual ||
                  keepOriginalPending ||
                  decisionReceipt ||
                  groupReceipt
                )
                  return;
                try {
                  const choice = availableTextAgeBands(expected, id, policy).find(
                    (x) => x.width === width
                  );
                  if (!choice || choice.label !== label) return;
                  props.onConfirmAgeBand?.(expected, id, width, policy);
                  setDecisionReceipt({
                    session: expected,
                    id,
                    decision: "modified",
                    replacement: choice.label,
                    note: undefined,
                  });
                } catch {
                  setError("No se pudo aplicar el intervalo de edad. Revisa el hallazgo actual.");
                }
              }
            : undefined
        }
        onConfirmFalsePositive={
          clinical && props.onConfirmFalsePositive
            ? (expected, id, policy, reason) => {
                const current = currentContextRef.current;
                if (
                  disposedRef.current ||
                  current.session !== expected ||
                  current.selected?.id !== id ||
                  current.policyId !== policy ||
                  replacementDraft ||
                  currentManual ||
                  keepOriginalPending ||
                  decisionReceipt ||
                  groupReceipt ||
                  reason !== noteDraft.trim()
                )
                  return;
                try {
                  props.onConfirmFalsePositive?.(expected, id, policy, reason);
                  setDecisionReceipt({
                    session: expected,
                    id,
                    decision: "restored",
                    replacement: "",
                    note: reason,
                  });
                } catch {
                  setError(
                    "No se pudo adjudicar el falso positivo. Comprueba el contexto y la nota."
                  );
                }
              }
            : undefined
        }
        onConfirmExactClinical={
          clinical && props.onConfirmExactClinical
            ? (expected, id, treatment, policy, label) => {
                const current = currentContextRef.current;
                if (
                  disposedRef.current ||
                  current.session !== expected ||
                  current.selected?.id !== id ||
                  current.policyId !== policy ||
                  replacementDraft ||
                  noteDraft ||
                  currentManual ||
                  keepOriginalPending ||
                  decisionReceipt ||
                  groupReceipt
                )
                  return;
                try {
                  if (
                    availableExactTextTreatment(expected, id, policy) !== treatment ||
                    current.selected.original !== label
                  )
                    return;
                  props.onConfirmExactClinical?.(expected, id, treatment, policy);
                  setDecisionReceipt({
                    session: expected,
                    id,
                    decision: "modified",
                    replacement: label,
                    note: undefined,
                  });
                } catch {
                  setError(
                    "No se pudo confirmar la conservación clínica. Revisa el hallazgo actual."
                  );
                }
              }
            : undefined
        }
        onConfirmLocationTreatment={
          clinical && props.onConfirmLocationTreatment
            ? (expected, id, action, policy, label) => {
                const current = currentContextRef.current;
                if (
                  disposedRef.current ||
                  current.session !== expected ||
                  current.selected?.id !== id ||
                  current.policyId !== policy ||
                  replacementDraft ||
                  noteDraft ||
                  currentManual ||
                  keepOriginalPending ||
                  decisionReceipt ||
                  groupReceipt
                )
                  return;
                try {
                  const choice = availableTextLocationTreatments(expected, id, policy).find(
                    (x) => x.action === action
                  );
                  if (!choice || choice.label !== label) return;
                  props.onConfirmLocationTreatment?.(expected, id, action, policy);
                  setDecisionReceipt({
                    session: expected,
                    id,
                    decision: "modified",
                    replacement: choice.label,
                    note: undefined,
                  });
                } catch {
                  setError(
                    "No se pudo aplicar el tratamiento de ubicación. Revisa el hallazgo actual."
                  );
                }
              }
            : undefined
        }
        onResetDecision={
          props.onResetDecision
            ? (id) => {
                if (
                  replacementDraft ||
                  noteDraft ||
                  currentManual ||
                  keepOriginalPending ||
                  decisionReceipt ||
                  groupReceipt
                )
                  return;
                props.onResetDecision?.(session, id);
              }
            : undefined
        }
        onRemove={
          clinical
            ? (id) => {
                clearKeepOriginal();
                try {
                  onDecide(id, "modified", { replacement: "" });
                  setDecisionReceipt({
                    session,
                    id,
                    decision: "modified",
                    replacement: "",
                    note: undefined,
                  });
                } catch {
                  setError("No se pudo eliminar el fragmento.");
                }
              }
            : undefined
        }
      />
    ),
  };

  // Factual pending status: inside the single V3 review region (two-column
  // composition) and above the accepted batch/cells grid, which is unchanged.
  const pendingStatus = (
    <p role="status" className="mt-2 text-sm font-semibold text-primary-dark">
      {pending.length === 0
        ? "Sin pendientes. Puedes corregir las decisiones desde la lista o el texto original."
        : `Pendientes de revisar: ${pending.length}.`}
    </p>
  );

  const headingCount = props.onSetVisitNumbering ? getVisitHeadingPlan(session).length : 0;
  const visitControl = props.onSetVisitNumbering &&
    props.policyId &&
    (headingCount > 0 || session.visitNumbering) && (
      <div className="mb-3 rounded border border-primary/30 bg-surface-light p-3 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={session.visitNumbering === true && headingCount > 0}
            disabled={groupBlocked || headingCount === 0}
            onChange={(e) =>
              props.onSetVisitNumbering?.(session, e.target.checked, props.policyId!)
            }
          />
          Confirmo que los encabezados corresponden a visitas del mismo paciente y quiero numerarlas
        </label>
        <p className="mt-1 text-xs text-neutral-700">
          {headingCount > 0
            ? `${headingCount} encabezados explícitos. Numeración según el orden del texto; no se deduce cronología ni se numeran otras fechas.`
            : "La numeración se ha suspendido: los encabezados ya no son compatibles o hay más de una identidad confirmada."}
        </p>
        {headingCount === 0 && session.visitNumbering && (
          <button
            type="button"
            className="mt-1 text-xs underline"
            onClick={() => props.onSetVisitNumbering?.(session, false, props.policyId!)}
          >
            Quitar numeración
          </button>
        )}
      </div>
    );
  const markerControl = props.onSetDeletionMarker && props.policyId && (
    <label className="mb-3 flex items-center gap-2 rounded border border-primary/30 bg-surface-light p-3 text-sm">
      <input
        type="checkbox"
        checked={session.deletionMarker === "XXX"}
        disabled={groupBlocked}
        onChange={(e) => props.onSetDeletionMarker?.(session, e.target.checked, props.policyId!)}
      />
      Mostrar XXX donde se elimina información
    </label>
  );
  return (
    <section
      className="sx-review-workspace"
      ref={workspaceRef}
      onKeyDown={handleShortcut}
      onClickCapture={(event) => {
        const button = event.target instanceof Element ? event.target.closest("button") : null;
        // Chromium touch clicks can have detail=2 even after a different button.
        // Only suppress repeated activation of the same protected decision control.
        const repeated = event.detail >= 2 && button !== null && lastClickButton.current === button;
        lastClickButton.current = button;
        if (repeated && button?.hasAttribute("data-guard-repeated-decision")) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      aria-labelledby="review-step-heading"
    >
      {markerControl}
      {visitControl}
      <h2 id="review-step-heading" className="font-display text-xl font-bold text-primary-dark">
        {clinical ? "Protege la identidad. Conserva el dato clínico." : "Revisión"}
      </h2>
      <p className="mt-1 max-w-3xl text-sm">
        {clinical
          ? "Revisa las categorías detectadas y confirma únicamente los cambios que quieras aplicar."
          : "Revisa cada dato y decide explícitamente qué conservar o sustituir."}
      </p>
      {layout !== "single" && pendingStatus}
      <div
        role="region"
        aria-label="Espacio de revisión"
        className={`sx-review-grid mt-4${layout === "single" ? " sx-v3-review-grid" : ""}`}
      >
        {layout === "single" ? (
          <>
            {clinical ? (
              <div className="sx-d026-text-stats" role="status" aria-label="Resumen de hallazgos">
                <div>
                  <strong>{session.detections.length}</strong>
                  <span>Hallazgos detectados</span>
                </div>
                <div>
                  <strong>{pending.length}</strong>
                  <span>Pendientes de revisión</span>
                </div>
                <div>
                  <strong>{session.detections.length - pending.length}</strong>
                  <span>Decisiones aplicadas</span>
                </div>
              </div>
            ) : (
              pendingStatus
            )}
            <div role="group" aria-label="Vista móvil de revisión" className="sx-v3-review-tabs">
              <button
                type="button"
                aria-pressed={mobileView === "document"}
                onClick={() => setMobileView("document")}
                className={`sx-v3-review-tab ${focusRing}`}
              >
                Documento
              </button>
              <button
                type="button"
                aria-pressed={mobileView === "findings"}
                onClick={() => setMobileView("findings")}
                className={`sx-v3-review-tab ${focusRing}`}
              >
                Hallazgos {pending.length}
              </button>
            </div>
            <div
              className={`sx-v3-review-layout${clinical ? " sx-d026-text-layout" : ""}`}
              data-mobile-view={mobileView}
            >
              <div className="sx-v3-review-aside">
                {clinical ? (
                  <TextExceptionCategories {...categoryProps}>
                    {paneElements.findings}
                  </TextExceptionCategories>
                ) : (
                  paneElements.findings
                )}
              </div>
              <div className="sx-v3-review-main">
                {paneElements.document}
                {clinical &&
                  (category === "direct" || category === "patient" || category === "uncertain") &&
                  props.policyId === "standard" &&
                  props.onConfirmReferencePlan && (
                    <TextReferencePanel
                      key={category}
                      session={session}
                      blocked={groupBlocked}
                      expanded={referenceExpanded}
                      onExpandedChange={(open) =>
                        setReferenceMode(open && category ? { session, category } : null)
                      }
                      onConfirm={(expected, kind, ids, plan) => {
                        if (
                          groupBlocked ||
                          currentContextRef.current.session !== expected ||
                          currentContextRef.current.policyId !== "standard" ||
                          disposedRef.current
                        )
                          return;
                        try {
                          props.onConfirmReferencePlan?.(expected, kind, ids, "standard", plan);
                          setGroupReceipt({ session: expected, ids, referencePlan: plan });
                        } catch {
                          setError(
                            "No se pudo confirmar la seudonimización. Revisa la referencia y los fragmentos."
                          );
                        }
                      }}
                    />
                  )}
                {clinical && props.onConfirmDirectDeletions && !referenceExpanded && (
                  <TextExceptionTreatment
                    {...categoryProps}
                    onSelect={reviewOccurrence}
                    onConfirmProposals={confirmSelectedProposals}
                    blocked={groupBlocked}
                    onConfirm={(expected, ids) => {
                      if (groupBlocked || expected !== session) return;
                      try {
                        props.onConfirmDirectDeletions?.(expected, ids);
                        setGroupReceipt({ session: expected, ids });
                      } catch {
                        setError(
                          "No se pudo confirmar la selección. Revisa los hallazgos actuales."
                        );
                      }
                    }}
                  />
                )}
                {clinical &&
                  !referenceExpanded &&
                  (category === "patient" || getTextIdentityGroups(session).length > 0) &&
                  props.policyId === "standard" &&
                  props.onConfirmIdentity &&
                  props.onUndoIdentity && (
                    <TextIdentityPanel
                      session={session}
                      selectedId={selectedId}
                      blocked={groupBlocked}
                      onConfirm={(expected, input, code) => {
                        if (
                          groupBlocked ||
                          currentContextRef.current.session !== expected ||
                          currentContextRef.current.policyId !== "standard" ||
                          disposedRef.current
                        )
                          return;
                        try {
                          props.onConfirmIdentity?.(expected, input, "standard", code);
                          setGroupReceipt({ session: expected, ids: input.memberIds, code });
                        } catch {
                          setError(
                            "No se pudo confirmar la vinculación. Revisa los fragmentos seleccionados."
                          );
                        }
                      }}
                      onUndo={(expected, code) => {
                        if (
                          groupBlocked ||
                          currentContextRef.current.session !== expected ||
                          currentContextRef.current.policyId !== "standard" ||
                          disposedRef.current
                        )
                          return;
                        try {
                          const g = getTextIdentityGroups(expected).find((x) => x.code === code);
                          if (!g) return;
                          props.onUndoIdentity?.(expected, code, "standard");
                          setGroupReceipt({
                            session: expected,
                            ids: g.memberIds,
                            code,
                            undo: true,
                          });
                        } catch {
                          setError("No se pudo deshacer el grupo.");
                        }
                      }}
                    />
                  )}
                {paneElements.inspector}
                {clinical && <PreviewPane session={session} clinical />}
              </div>
            </div>
          </>
        ) : (
          <>{paneOrder.map((pane) => paneElements[pane])}</>
        )}
      </div>
    </section>
  );
}

/** Placement geometry, read from the live range only to position the popover. */
function rangeRect(): DOMRect | null {
  try {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount !== 1) return null;
    const range = selection.getRangeAt(0);
    if (typeof range.getBoundingClientRect !== "function") return null;
    const rect = range.getBoundingClientRect();
    return rect && (rect.width > 0 || rect.height > 0) ? rect : null;
  } catch {
    return null;
  }
}

/**
 * Keep the transient popover inside the viewport. Without layout geometry
 * (zero-sized rect, e.g. JSDOM) it falls back to a fixed viewport position:
 * placement never decides whether the reviewer may mark a valid selection.
 */
function manualPopoverPosition(rect: DOMRect | null): ManualPopoverAnchor {
  const margin = 12;
  const viewportWidth =
    typeof window === "undefined" || window.innerWidth <= 0 ? 1024 : window.innerWidth;
  const viewportHeight =
    typeof window === "undefined" || window.innerHeight <= 0 ? 768 : window.innerHeight;
  const width = Math.max(200, Math.min(340, viewportWidth - margin * 2));
  const height = 76;
  if (!rect) {
    return { top: margin, left: Math.max(margin, Math.round((viewportWidth - width) / 2)) };
  }
  const left = Math.min(
    Math.max(margin, rect.left + rect.width / 2 - width / 2),
    Math.max(margin, viewportWidth - width - margin)
  );
  const above = rect.top - height - 10;
  const top =
    above >= margin
      ? above
      : Math.min(
          Math.max(margin, rect.bottom + 9),
          Math.max(margin, viewportHeight - height - margin)
        );
  return { top: Math.round(top), left: Math.round(left) };
}

function validCapture(capture: ManualCapture): boolean {
  const { session, start, end, text } = capture;
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end > start &&
    end <= session.originalText.length &&
    session.originalText.slice(start, end) === text
  );
}

/** Prove a single Range against this workspace's complete source rendering. */
function selectionOffsets(
  source: HTMLDivElement | null,
  session: ReviewSession
): ManualCapture | null {
  const selection = window.getSelection();
  if (!source || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  let cursor = 0;
  // No unanchored interstitial text, nested decoration, missing segment or
  // fabricated/stale anchor can authorize even an apparently matching range.
  for (const child of source.childNodes) {
    if (
      !(child instanceof HTMLElement) ||
      child.childNodes.length !== 1 ||
      child.firstChild?.nodeType !== Node.TEXT_NODE
    )
      return null;
    const raw = child.getAttribute("data-source-start");
    if (raw === null || !/^\d+$/.test(raw) || Number(raw) !== cursor) return null;
    const text = child.firstChild.textContent ?? "";
    if (!text || session.originalText.slice(cursor, cursor + text.length) !== text) return null;
    cursor += text.length;
  }
  if (cursor !== session.originalText.length) return null;
  const start = boundaryOffset(range.startContainer, range.startOffset, source);
  const end = boundaryOffset(range.endContainer, range.endOffset, source);
  if (start === null || end === null) return null;
  const capture = { session, start, end, text: range.toString() };
  return validCapture(capture) ? capture : null;
}

function boundaryOffset(node: Node, offset: number, source: HTMLDivElement): number | null {
  if (!Number.isInteger(offset) || offset < 0) return null;
  // Element boundaries are child positions, never text-length guesses. The
  // entire source's direct one-text-node segments were proved above.
  if (node === source) {
    if (offset > source.childNodes.length) return null;
    if (offset === source.childNodes.length) {
      const last = source.lastChild;
      return last instanceof HTMLElement
        ? Number(last.dataset.sourceStart) + (last.textContent?.length ?? 0)
        : null;
    }
    const child = source.childNodes[offset];
    return child instanceof HTMLElement ? Number(child.dataset.sourceStart) : null;
  }
  if (node instanceof HTMLElement && node.parentElement === source) {
    if (offset > 1) return null;
    return Number(node.dataset.sourceStart) + (offset === 1 ? (node.textContent?.length ?? 0) : 0);
  }
  if (
    node.nodeType !== Node.TEXT_NODE ||
    node.parentElement?.parentElement !== source ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > (node.textContent?.length ?? 0)
  )
    return null;
  return Number(node.parentElement.getAttribute("data-source-start")) + offset;
}

function FilterProgressPane(props: {
  secondaryTreatment?: React.ReactNode;
  detectionListRef: Ref<HTMLElement>;
  session: ReviewSession;
  filters: WorkspaceFilters;
  detections: readonly ReviewDetection[];
  selectedId: string | null;
  onFilterStatus: (status: StatusFilter) => void;
  onFilterType: (type: string | null) => void;
  onSelect: (id: string) => void;
  /** Small-viewport wayfinding route to the Entity inspector (outcome D). */
  onJumpToInspector: () => void;
}): ReactElement {
  const {
    session,
    filters,
    detections,
    selectedId,
    onFilterStatus,
    onFilterType,
    onSelect,
    onJumpToInspector,
  } = props;
  // Factual progress is domain-derived (getProgress): counts, never a score.
  const progress = getProgress(session);

  return (
    <div className="sx-review-findings min-w-0 space-y-4">
      {/*
        #92 R3 approved hierarchy: the factual progress and the filters stay
        present and operable, but compact and in a secondary zone, so two long
        cards never push the findings list away from the first viewport.
      */}
      <div className="sx-r3-review-tools">
        <section
          aria-label="Filtros y progreso de la revisión"
          className="rounded border border-primary bg-surface-light p-3"
        >
          <h3 className="font-display text-base font-bold text-primary-dark">Progreso</h3>
          {progress && (
            <dl
              role="status"
              aria-label="Progreso de la revisión"
              className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-neutral-800"
            >
              <div>
                <dt className="font-semibold">Total:</dt>
                <dd> {progress.total}</dd>
              </div>
              <div>
                <dt className="font-semibold">Pendientes:</dt>
                <dd> {progress.pending}</dd>
              </div>
              <div>
                <dt className="font-semibold">Decididos:</dt>
                <dd> {progress.decided}</dd>
              </div>
              <div>
                <dt className="font-semibold">Aceptadas:</dt>
                <dd> {progress.accepted}</dd>
              </div>
              <div>
                <dt className="font-semibold">Modificadas:</dt>
                <dd> {progress.modified}</dd>
              </div>
              <div>
                <dt className="font-semibold">Original conservado:</dt>
                <dd> {progress.restored}</dd>
              </div>
              <div>
                <dt className="font-semibold">Manuales:</dt>
                <dd> {progress.manual}</dd>
              </div>
              <div>
                <dt className="font-semibold">Baja confianza:</dt>
                <dd> {progress.lowConfidence}</dd>
              </div>
              <dt className="col-span-2 mt-1 font-semibold">
                Todas las decisiones obligatorias completadas: {progress.canFinalize ? "sí" : "no"}
              </dt>
            </dl>
          )}
        </section>

        <section
          aria-label="Filtros de hallazgos"
          className="rounded border border-primary bg-surface-light p-3"
        >
          <h3 className="font-display text-base font-bold text-primary-dark">Filtros</h3>
          <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Filtrar por estado">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter.value}
                type="button"
                aria-pressed={filters.status === filter.value}
                onClick={() => onFilterStatus(filter.value)}
                className={`rounded border px-2 py-1 text-xs font-semibold ${
                  filters.status === filter.value
                    ? "border-primary-dark bg-primary-dark text-white"
                    : "border-primary bg-white text-primary-dark hover:bg-surface-light"
                } ${focusRing}`}
              >
                {filter.label}
              </button>
            ))}
          </div>
          <label
            htmlFor="filter-by-type"
            className="mt-3 block text-sm font-semibold text-neutral-800"
          >
            Filtrar por tipo
          </label>
          <select
            id="filter-by-type"
            value={filters.type ?? ""}
            onChange={(event: ChangeEvent<HTMLSelectElement>) =>
              onFilterType(event.target.value === "" ? null : event.target.value)
            }
            className={`mt-1 w-full rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
          >
            <option value="">Todos los tipos</option>
            {detectionTypes(session).map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </section>
      </div>

      <section
        aria-label="Lista de hallazgos"
        ref={props.detectionListRef}
        tabIndex={-1}
        className={`sx-r3-findings-first rounded border border-primary bg-surface-light p-3 ${focusRing}`}
      >
        <h3 className="font-display text-base font-bold text-primary-dark">Hallazgos</h3>
        {detections.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-700">
            Ningún hallazgo coincide con los filtros actuales.
          </p>
        ) : (
          <ul aria-label="Hallazgos" className="mt-2 space-y-1">
            {detections.map((detection) => {
              const status = decisionStatusOf(session, detection.id);
              return (
                <li key={detection.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(detection.id)}
                    aria-current={selectedId === detection.id ? "true" : undefined}
                    className={`sx-v3-finding-status--${status} w-full rounded border px-2 py-1 text-left text-sm ${
                      selectedId === detection.id
                        ? "border-primary-dark bg-surface-dark text-white"
                        : "border-primary bg-white text-neutral-800 hover:bg-surface-light"
                    } ${focusRing}`}
                  >
                    <span className="font-semibold">{detection.type}</span>
                    {" — "}
                    <span className="font-mono">{truncate(detection.original)}</span>
                    <span className="block text-xs">
                      {statusLabel(status)}
                      {detection.source === "manual" ? " · Manual" : ""}
                      {detection.lowConfidence === true ? " · Baja confianza" : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {selectedId !== null && (
          /*
            Outcome D: on small viewports the inspector/decision controls stack
            below the document and preview, so a reviewer would have to traverse
            the whole workspace. This is a deliberate, native-button, keyboard
            route that hands focus to the inspector. It is hidden from `lg` up,
            where the inspector is already adjacent (no desktop focus jump), and
            it never itself records a decision.
          */
          <button
            type="button"
            onClick={onJumpToInspector}
            className={`mt-3 w-full rounded border border-primary-dark bg-primary-dark px-3 py-2 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] lg:hidden ${focusRing}`}
          >
            Ir a los controles de decisión del hallazgo seleccionado
          </button>
        )}
      </section>
      {props.secondaryTreatment}
    </div>
  );
}

function DocumentPane(props: {
  sourceRef: Ref<HTMLDivElement>;
  markRef: Ref<HTMLButtonElement>;
  manualError: string | null;
  session: ReviewSession;
  segments: readonly DocumentSegment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onUseSelection: () => void;
  /** Re-evaluate the live original-text selection after a selection gesture. */
  onSourceSelection: () => void;
  /** Prefill the canonical manual type with the chosen V3 category. */
  typedChoice: (type: string) => void;
  /** Transient placement of the contextual classifier, or null when hidden. */
  contextualPopover: ManualPopoverAnchor | null;
  /** D-025 UX-F01: the V3 status legend is part of the single Review only. */
  showStatusLegend: boolean;
  hidePreview?: boolean;
}): ReactElement {
  const { session, segments, selectedId, onSelect, onUseSelection } = props;
  return (
    <div className="sx-review-document min-w-0 space-y-4">
      <section aria-label="Documento" className="rounded border border-primary bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-base font-bold text-primary-dark">Documento</h3>
          <button
            ref={props.markRef}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onUseSelection}
            className={`rounded border border-primary-dark px-2 py-1 text-xs font-semibold text-primary-dark hover:bg-surface-dark hover:text-white ${focusRing}`}
          >
            Marcar dato no detectado
          </button>
        </div>
        <div
          ref={props.sourceRef}
          role="group"
          aria-label="Texto del documento con hallazgos"
          tabIndex={-1}
          onMouseUp={props.onSourceSelection}
          onKeyUp={(event) => {
            // Only keys that can change a range: typing elsewhere never opens
            // the classifier, and the F shortcut keeps opening the form.
            if (
              event.key === "Shift" ||
              event.key === "ArrowLeft" ||
              event.key === "ArrowRight" ||
              event.key === "ArrowUp" ||
              event.key === "ArrowDown" ||
              event.key === "Home" ||
              event.key === "End"
            )
              props.onSourceSelection();
          }}
          onTouchEnd={props.onSourceSelection}
          className={`mt-2 max-h-[32rem] overflow-y-auto whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-neutral-900 ${focusRing}`}
        >
          {segments.map((segment, index) => {
            if (segment.kind === "text") {
              return (
                <span key={index} data-source-start={segment.start}>
                  {segment.text}
                </span>
              );
            }
            const isCurrent = selectedId !== null && segment.detectionIds.includes(selectedId);
            const detectionId = isCurrent ? selectedId : segment.detectionIds[0];
            const detection = session.detections.find((d) => d.id === detectionId);
            const status = detection ? decisionStatusOf(session, detection.id) : "pending";
            return (
              <button
                key={index}
                type="button"
                data-source-start={segment.start}
                onClick={() => onSelect(detectionId)}
                aria-current={isCurrent ? "true" : undefined}
                aria-label={`${detection?.type ?? "Hallazgo"}: "${segment.text}" — estado de la decisión: ${statusLabel(status)}`}
                className={`sx-v3-source-status--${status} mx-px rounded-sm px-0.5 underline decoration-2 underline-offset-2 ${statusDecor(status)} ${
                  isCurrent ? "ring-2 ring-primary-dark" : ""
                } ${focusRing}`}
              >
                {segment.text}
              </button>
            );
          })}
        </div>
        {props.showStatusLegend && (
          /*
            D-025 UX-F01: legend lives OUTSIDE the source group. selectionOffsets
            requires every source child to be a single text node, so no legend,
            decoration or span may be inserted inside the offset authority.
          */
          <ul className="sx-v3-review-legend" aria-label="Leyenda de estados de decisión">
            {STATUS_LEGEND.map((status) => (
              <li key={status}>
                <span className={`sx-v3-review-legend-label sx-v3-source-status--${status}`}>
                  {statusLabel(status)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {props.contextualPopover && (
          /*
            D-025 C3 contextual classifier. It is a sibling of the source group
            (never a child): selectionOffsets requires exactly one direct text
            node per source span/button. preventDefault on mousedown keeps the
            browser selection alive so the chosen category re-proves the same
            offsets instead of trusting the popup.
          */
          <div
            role="toolbar"
            aria-label="Clasificar selección manual"
            className="sx-v3-manual-popover"
            style={{ top: props.contextualPopover.top, left: props.contextualPopover.left }}
            onMouseDown={(event) => event.preventDefault()}
          >
            <span className="sx-v3-manual-popover-title">Marcar como</span>
            {V3_MANUAL_TYPES.map((option) => (
              <button
                key={option.type}
                type="button"
                onClick={() => props.typedChoice(option.type)}
                className={`sx-v3-manual-popover-option ${focusRing}`}
              >
                {option.label}
              </button>
            ))}
            <span className="sx-v3-manual-popover-hint">Después confirma en el formulario</span>
          </div>
        )}
        <p className="mt-2 text-xs text-neutral-700">
          Selecciona un fragmento del texto original y pulsa «Marcar dato no detectado».
        </p>
        {props.manualError && (
          <p role="alert" className="mt-2 text-sm font-semibold text-primary-dark">
            {props.manualError}
          </p>
        )}
      </section>

      {!props.hidePreview && <PreviewPane session={session} />}
    </div>
  );
}

function PreviewPane({
  session,
  clinical = false,
}: {
  session: ReviewSession;
  clinical?: boolean;
}): ReactElement {
  return (
    <section
      aria-label="Vista previa"
      className="rounded border border-primary bg-surface-light p-3 min-w-0"
    >
      {clinical && <p className="sx-d026-eyebrow">3 · Vista previa</p>}
      <h3 className="font-display text-base font-bold text-primary-dark">
        {clinical ? "Tu texto protegido" : "Vista previa"}
      </h3>
      {clinical && (
        <p className="text-xs">
          Borrador local. Los pendientes conservan su original en esta vista.
        </p>
      )}
      <p
        aria-label="Vista previa derivada de la sesión de revisión"
        className="mt-2 max-h-[32rem] overflow-y-auto whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-neutral-900"
      >
        {previewOf(session)}
      </p>
      {clinical && (
        <p className="mt-2 rounded border border-primary p-2 text-xs">
          Seudonimizar no equivale a anonimizar. La salida sigue sujeta a la comprobación de
          privacidad.
        </p>
      )}
    </section>
  );
}

/** Text-decorated, non-color-only status styles (SPEC §9). */
function statusDecor(status: string): string {
  switch (status) {
    case "accepted":
      return "decoration-solid";
    case "modified":
      return "decoration-double";
    case "restored":
      return "decoration-dotted";
    default:
      return "decoration-dashed";
  }
}

function previewOf(session: ReviewSession): string {
  // Derived purely from source offsets + decisions (D-004); the domain owns it.
  return getPreview(session);
}

function truncate(text: string): string {
  return text.length > 32 ? `${text.slice(0, 29)}…` : text;
}

/** A choice is a draft, not a review decision. Bind it to the exact context. */
type NarrativeTreatmentOption<T extends string | number> = {
  value: T;
  title: string;
  label: string;
};
/** Shared transient selector: options do not become decisions until explicitly confirmed. */
function NarrativeTreatmentControl<T extends string | number>({
  session,
  id,
  policyId,
  blocked,
  options,
  controlId,
  controlLabel,
  placeholder,
  applyLabel,
  onConfirm,
}: {
  session: ReviewSession;
  id: string;
  policyId: PrivacyPolicyId;
  blocked: boolean;
  options: readonly NarrativeTreatmentOption<T>[];
  controlId: string;
  controlLabel: string;
  placeholder: string;
  applyLabel: string;
  onConfirm: (
    expected: ReviewSession,
    id: string,
    value: T,
    policy: PrivacyPolicyId,
    label: string
  ) => void;
}): ReactElement | null {
  const [choice, setChoice] = useState<{
    session: ReviewSession;
    id: string;
    policyId: PrivacyPolicyId;
    value: T;
  } | null>(null);
  const valid =
    choice !== null &&
    choice.session === session &&
    choice.id === id &&
    choice.policyId === policyId &&
    !blocked;
  if (choice && !valid) setChoice(null);
  const selected = valid ? options.find((option) => option.value === choice.value) : undefined;
  const intent = useRef<typeof choice>(null);
  intent.current = selected ? choice : null;
  if (!options.length) return null;
  return (
    <div className="rounded border border-primary bg-white p-3">
      <label htmlFor={controlId} className="block text-sm font-semibold text-neutral-800">
        {controlLabel}
      </label>
      <select
        id={controlId}
        className={`mt-1 w-full rounded border border-primary bg-white px-2 py-2 text-sm ${focusRing}`}
        value={selected?.value ?? ""}
        disabled={blocked}
        onChange={(event) => {
          intent.current = null;
          const next = options.find((option) => String(option.value) === event.target.value);
          setChoice(next ? { session, id, policyId, value: next.value } : null);
        }}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.title}
          </option>
        ))}
      </select>
      {selected && (
        <p className="mt-2 text-xs" role="status">
          Resultado propuesto: {selected.label === "" ? "Eliminar fragmento" : selected.label}
        </p>
      )}
      <button
        type="button"
        className={`mt-2 w-full rounded border border-primary-dark px-3 py-2 text-sm font-semibold ${focusRing}`}
        disabled={!selected || blocked}
        data-guard-repeated-decision
        onClick={() => {
          if (!selected || !choice || intent.current !== choice || blocked) return;
          intent.current = null;
          onConfirm(session, id, selected.value, policyId, selected.label);
          setChoice(null);
        }}
        onKeyDown={(event) => {
          if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
        }}
      >
        {applyLabel}
      </button>
    </div>
  );
}

function InspectorPane(props: {
  error: string | null;
  onViewSource: () => void;
  replacementRef: Ref<HTMLInputElement>;
  shortcutHelpRef: Ref<HTMLButtonElement>;
  shortcutHelpOpen: boolean;
  onToggleShortcutHelp: () => void;
  onCloseShortcutHelp: () => void;
  previousPending: ReviewDetection | null;
  nextPending: ReviewDetection | null;
  onNavigate: (id: string) => void;
  navigationError: string | null;
  onDiscardDraft: () => void;
  hiddenByFilter: boolean;
  onShowAll: () => void;
  onReturnToDetections: () => void;
  /** Focus target handed to the small-viewport wayfinding route (outcome D). */
  inspectorRef: Ref<HTMLElement>;
  session: ReviewSession;
  selected: ReviewDetection | null;
  replacementDraft: string;
  noteDraft: string;
  manualCapture: ManualCapture | null;
  manualPanelRef: Ref<HTMLFormElement>;
  manualTypeRef: Ref<HTMLInputElement>;
  manualNextRef: Ref<HTMLButtonElement>;
  manualError: string | null;
  manualAdded: ManualAdded | null;
  manualType: string;
  onReplacementDraft: (value: string) => void;
  onNoteDraft: (value: string) => void;
  onDecide: (id: string, decision: ExplicitDecisionStatus) => void;
  keepOriginalRef: Ref<HTMLButtonElement>;
  keepOriginalPending: boolean;
  onKeepOriginal: () => void;
  onCancelKeepOriginal: () => void;
  onConfirmKeepOriginal: () => void;
  onCancelManual: () => void;
  onReviewManual: () => void;
  onManualType: (value: string) => void;
  onSubmitManual: (event: { preventDefault(): void }) => void;
  /** D-025 UX-F01: single Review with findings and zero pending decisions. */
  reviewComplete: boolean;
  clinicalExceptions?: boolean;
  policyId?: PrivacyPolicyId;
  ageBandBlocked?: boolean;
  onConfirmAgeBand?: (
    expected: ReviewSession,
    id: string,
    width: AgeBandWidth,
    policy: PrivacyPolicyId,
    label: string
  ) => void;
  onConfirmFalsePositive?: (
    expected: ReviewSession,
    id: string,
    policy: PrivacyPolicyId,
    reason: string
  ) => void;
  onConfirmExactClinical?: (
    expected: ReviewSession,
    id: string,
    treatment: ExactClinicalTreatment,
    policy: PrivacyPolicyId,
    label: string
  ) => void;
  onConfirmLocationTreatment?: (
    expected: ReviewSession,
    id: string,
    action: TextLocationTreatment,
    policy: PrivacyPolicyId,
    label: string
  ) => void;
  onResetDecision?: (id: string) => void;
  onRemove?: (id: string) => void;
}): ReactElement {
  const { session, selected } = props;
  const position = selected ? session.detections.findIndex((d) => d.id === selected.id) + 1 : 0;
  const dotCount = Math.min(session.detections.length, 24);
  const activeDot =
    position > 0 ? Math.floor(((position - 1) * dotCount) / session.detections.length) : -1;
  const linkedGroup =
    props.clinicalExceptions && selected
      ? getTextIdentityGroups(session).find((g) => g.memberIds.includes(selected.id))
      : undefined;
  // Replaces ONLY the Accept control; modification, restore, notes, manual
  // append and navigation keep their behaviour (finished never means locked).
  const finishedNotice = (
    <div role="status" aria-label="Revisión completada" className="sx-v3-review-finished">
      <strong>Todas las propuestas revisadas</strong>
      <p>
        Ya no quedan datos pendientes. Puedes ir a «Ver resultado» o seleccionar un hallazgo para
        corregir una decisión.
      </p>
    </div>
  );
  return (
    <aside
      ref={props.inspectorRef}
      tabIndex={-1}
      aria-label="Inspector del hallazgo"
      className={`sx-review-inspector min-w-0 break-words rounded border border-primary bg-surface-light p-3 self-start ${focusRing}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="sx-inspector-heading">
          <p className="sx-d026-eyebrow">Revisión individual</p>
          {selected && (
            <p className="sx-inspector-position">
              Hallazgo {position} de {session.detections.length}
            </p>
          )}
          <h3>
            {selected
              ? ((
                  {
                    dni: "Documento de identidad",
                    nie: "Documento de identidad",
                    nhc: "Número de historia clínica",
                    telefono: "Teléfono de contacto",
                    email: "Correo electrónico",
                    paciente: "Nombre del paciente",
                    profesional: "Nombre del profesional",
                    iniciales_identificativas: "Iniciales identificativas",
                    hospital: "Centro sanitario",
                    ciudad: "Localidad",
                  } as Record<string, string>
                )[selected.subtype ?? ""] ?? selected.type)
              : "Revisión de hallazgos"}
          </h3>
          <p className="sx-inspector-progress">
            {session.detections.filter((d) => decisionStatusOf(session, d.id) !== "pending").length}{" "}
            de {session.detections.length} revisados
          </p>
        </div>
        <button
          ref={props.shortcutHelpRef}
          type="button"
          aria-expanded={props.shortcutHelpOpen}
          aria-controls={props.shortcutHelpOpen ? "review-shortcut-help" : undefined}
          onClick={props.onToggleShortcutHelp}
          className={`rounded border border-primary-dark px-2 py-1 text-xs font-semibold ${focusRing}`}
        >
          Atajos de revisión
        </button>
      </div>
      {props.shortcutHelpOpen && (
        <section
          id="review-shortcut-help"
          aria-label="Atajos de revisión"
          className="mt-2 rounded border border-primary bg-white p-2 text-sm"
        >
          <ul>
            <li>A: aceptar la propuesta actual.</li>
            <li>M: editar sustitución, sin aplicar.</li>
            <li>K: conservar original, con la confirmación correspondiente.</li>
            <li>F: marcar texto seleccionado en el original.</li>
            <li>Alt + ↓ / ↑: siguiente / anterior pendiente, sin volver al inicio.</li>
          </ul>
          <p className="mt-1">
            No se activan al escribir, durante una confirmación ni fuera de esta revisión.
          </p>
          <button
            type="button"
            onClick={props.onCloseShortcutHelp}
            className={`mt-2 rounded border border-primary-dark px-2 py-1 font-semibold ${focusRing}`}
          >
            Cerrar ayuda de atajos
          </button>
        </section>
      )}
      {props.hiddenByFilter && (
        <div className="mt-2 text-sm">
          <p>El hallazgo actual no aparece en la lista filtrada.</p>
          <button
            type="button"
            onClick={props.onShowAll}
            className={`mt-1 rounded border border-primary-dark px-2 py-2 font-semibold ${focusRing}`}
          >
            Mostrar todos los hallazgos
          </button>
        </div>
      )}
      {props.error && (
        <p
          role="alert"
          className="mt-2 rounded border border-primary-dark bg-white p-2 text-sm font-semibold"
        >
          {props.error}
        </p>
      )}
      {!selected && props.reviewComplete && finishedNotice}
      {!selected ? (
        <p className="mt-2 text-sm text-neutral-700">
          Selecciona un hallazgo en la lista o en el texto original para revisar o corregir su
          decisión.
        </p>
      ) : (
        <>
          <dl className="sx-inspector-facts">
            <div
              className="sx-inspector-status"
              data-status={decisionStatusOf(session, selected.id)}
            >
              <dt className="sr-only">Decisión actual</dt>
              <dd>{CURRENT_DECISION_LABELS[decisionStatusOf(session, selected.id)]}</dd>
            </div>
            <div className="sx-inspector-context">
              <dt>Contexto original</dt>
              <dd className="whitespace-pre-wrap">
                {session.originalText.slice(Math.max(0, selected.start - 48), selected.start)}
                <mark>{selected.original}</mark>
                {session.originalText.slice(selected.end, selected.end + 48)}
              </dd>
            </div>
            <div className="sx-inspector-transformation">
              <div className="sx-inspector-original">
                <dt>Original</dt>
                <dd aria-live="polite" aria-atomic="true">
                  <code>{selected.original}</code>
                </dd>
              </div>
              <span aria-hidden="true" className="sx-inspector-arrow">
                →
              </span>
              <div className="sx-inspector-proposed">
                <dt className="font-semibold">Sustitución propuesta</dt>
                <dd>
                  {selected.proposed === undefined ? (
                    <span>Sin propuesta</span>
                  ) : selected.proposed === "" ? (
                    <span>
                      <code className="font-mono">{session.deletionMarker ?? "(vacío)"}</code> —
                      eliminación
                    </span>
                  ) : (
                    <code className="font-mono">{selected.proposed}</code>
                  )}
                </dd>
              </div>
            </div>
          </dl>
          <details className="mt-2 text-sm">
            <summary className={`cursor-pointer font-semibold ${focusRing}`}>
              Detalles del hallazgo
            </summary>
            <dl className="mt-2 space-y-2 text-sm text-neutral-800">
              <div>
                <dt className="font-semibold">Tipo</dt>
                <dd>
                  {selected.type}
                  {selected.subtype ? ` / ${selected.subtype}` : ""}
                </dd>
              </div>
              <div>
                <dt className="font-semibold">Confianza</dt>
                <dd>
                  {typeof selected.confidence === "number"
                    ? `${Math.round(selected.confidence * 100)}%`
                    : "No disponible"}
                </dd>
              </div>
              {selected.reason !== undefined && (
                <div>
                  <dt className="font-semibold">Motivo del hallazgo</dt>
                  <dd className="font-mono">{selected.reason}</dd>
                </div>
              )}
              {selected.lowConfidence === true && (
                <div>
                  <dt className="font-semibold">Baja confianza</dt>
                  <dd>Sí — candidato por debajo del umbral</dd>
                </div>
              )}
            </dl>
          </details>
        </>
      )}

      <div role="group" aria-label="Navegar por pendientes" className="sx-inspector-navigation">
        <button
          type="button"
          disabled={!props.previousPending}
          onClick={() => props.previousPending && props.onNavigate(props.previousPending.id)}
          aria-describedby="pending-boundaries"
          aria-label="Anterior pendiente"
          className={`sx-inspector-nav-arrow ${focusRing}`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <button
          type="button"
          disabled={!props.nextPending}
          onClick={() => props.nextPending && props.onNavigate(props.nextPending.id)}
          aria-describedby="pending-boundaries"
          aria-label="Siguiente pendiente"
          className={`sx-inspector-nav-arrow ${focusRing}`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
      <p id="pending-boundaries" className="sr-only">
        {!props.previousPending && "No hay pendientes anteriores. "}
        {!props.nextPending && "No hay pendientes siguientes."}
      </p>

      {props.navigationError && (
        <div className="mt-2 text-sm">
          <p role="alert" data-review-navigation-warning>
            {props.navigationError}
          </p>
          <button
            type="button"
            onClick={props.onDiscardDraft}
            className={`mt-2 rounded border border-primary-dark px-3 py-2 font-semibold ${focusRing}`}
          >
            Descartar borrador
          </button>
        </div>
      )}

      {linkedGroup && (
        <div className="mt-3 rounded border border-primary bg-white p-3 text-sm">
          <strong>Vinculado a {linkedGroup.code}</strong>
          <p>
            Para modificar este hallazgo, deshaz primero el grupo completo desde Identidad de
            paciente.
          </p>
          {props.reviewComplete && finishedNotice}
        </div>
      )}
      {selected && !linkedGroup && (
        <div className="mt-3 space-y-3 border-t border-primary pt-3">
          {selected.lowConfidence === true && (
            <p className="text-sm font-semibold">
              Candidato de baja confianza: requiere una decisión explícita.
            </p>
          )}
          <div className="sx-inspector-actions">
            {props.reviewComplete ? (
              finishedNotice
            ) : selected.proposed === undefined ? (
              <>
                {/*
                Corrective C1: 'accepted' completes an EXISTING proposal; a
                detection without one must not offer a working Accept action.
                The factual reason is visible text (never color alone) and
                linked via aria-describedby; modification/restore stay
                available so the review can still be completed legitimately.
              */}
                <button
                  type="button"
                  disabled
                  aria-describedby="accept-no-proposal-note"
                  className={`w-full cursor-not-allowed rounded bg-neutral-200 px-3 py-1.5 text-sm font-semibold text-neutral-600 ${focusRing}`}
                >
                  Aceptar propuesta
                </button>
                <p id="accept-no-proposal-note" className="text-xs text-neutral-700">
                  No hay propuesta que aceptar: aplica una modificación o conserva el original.
                </p>
              </>
            ) : (
              <button
                type="button"
                data-guard-repeated-decision
                onClick={() => props.onDecide(selected.id, "accepted")}
                onKeyDown={(event) => {
                  // Enter autorepeat can synthesize successive clicks on the
                  // newly selected entity without a second deliberate keypress.
                  if (event.repeat && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                  }
                }}
                className={`w-full rounded bg-primary-dark px-3 py-1.5 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] ${focusRing}`}
              >
                Aceptar propuesta
              </button>
            )}
            {props.clinicalExceptions &&
              props.onRemove &&
              selected.proposed !== "" &&
              decisionStatusOf(session, selected.id) === "pending" && (
                <button
                  type="button"
                  className={`w-full rounded border border-primary-dark px-3 py-2 text-sm font-semibold ${focusRing}`}
                  onClick={(e) => {
                    if (e.detail < 2) props.onRemove?.(selected.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
                  }}
                  disabled={Boolean(
                    props.replacementDraft ||
                    props.noteDraft ||
                    props.manualCapture ||
                    props.keepOriginalPending
                  )}
                >
                  Eliminar fragmento
                </button>
              )}
            <button
              ref={props.keepOriginalRef}
              type="button"
              onClick={props.onKeepOriginal}
              aria-expanded={props.keepOriginalPending}
              aria-controls={props.keepOriginalPending ? "keep-original-confirmation" : undefined}
              className={`w-full rounded border border-primary-dark px-3 py-1.5 text-sm font-semibold text-primary-dark hover:bg-surface-dark hover:text-white ${focusRing}`}
            >
              Conservar original
            </button>
          </div>
          {props.clinicalExceptions &&
            props.policyId &&
            props.onConfirmFalsePositive &&
            canAdjudicateTextFalsePositive(session, selected.id, props.policyId) && (
              <div className="rounded border border-primary/40 p-3 text-sm">
                <p>
                  Solo si has comprobado que este hallazgo no corresponde a una persona ni
                  identifica a nadie. Escribe el motivo contextual en la nota del hallazgo.
                </p>
                <button
                  type="button"
                  className="mt-2 w-full rounded border border-primary-dark px-3 py-2 font-semibold disabled:opacity-50"
                  disabled={
                    props.noteDraft.trim().length < 12 ||
                    props.noteDraft.trim().length > 500 ||
                    Boolean(
                      props.replacementDraft || props.manualCapture || props.keepOriginalPending
                    )
                  }
                  onClick={() =>
                    props.onConfirmFalsePositive?.(
                      session,
                      selected.id,
                      props.policyId!,
                      props.noteDraft.trim()
                    )
                  }
                >
                  Confirmar falso positivo contextual
                </button>
              </div>
            )}
          {props.clinicalExceptions && props.policyId && props.onConfirmAgeBand && (
            <NarrativeTreatmentControl
              key="age-band"
              session={session}
              id={selected.id}
              policyId={props.policyId}
              blocked={Boolean(props.ageBandBlocked)}
              options={availableTextAgeBands(session, selected.id, props.policyId).map((x) => ({
                value: x.width,
                title: `${x.width} años`,
                label: x.label,
              }))}
              controlId="d026-text-age-band"
              controlLabel="Intervalo de edad"
              placeholder="Elegir intervalo"
              applyLabel="Aplicar intervalo"
              onConfirm={props.onConfirmAgeBand}
            />
          )}
          {props.clinicalExceptions && props.policyId && props.onConfirmExactClinical && (
            <NarrativeTreatmentControl
              key="exact-clinical"
              session={session}
              id={selected.id}
              policyId={props.policyId}
              blocked={Boolean(props.ageBandBlocked)}
              options={(() => {
                const treatment = availableExactTextTreatment(session, selected.id, props.policyId);
                return treatment
                  ? [
                      {
                        value: treatment,
                        title:
                          treatment === "exact-age" ? "Edad exacta" : "Fecha asistencial exacta",
                        label: selected.original,
                      },
                    ]
                  : [];
              })()}
              controlId="d026-text-exact-clinical"
              controlLabel="Conservación clínica exacta"
              placeholder="Elegir conservación"
              applyLabel="Confirmar conservación clínica"
              onConfirm={props.onConfirmExactClinical}
            />
          )}
          {props.clinicalExceptions && props.policyId && props.onConfirmLocationTreatment && (
            <NarrativeTreatmentControl
              key="location-treatment"
              session={session}
              id={selected.id}
              policyId={props.policyId}
              blocked={Boolean(props.ageBandBlocked)}
              options={availableTextLocationTreatments(session, selected.id, props.policyId).map(
                (x) => ({
                  value: x.action,
                  title:
                    x.action === "pseudonymize"
                      ? "Seudonimizar"
                      : x.action === "generalize"
                        ? "Generalizar"
                        : "Eliminar",
                  label: x.label,
                })
              )}
              controlId="d026-text-location-treatment"
              controlLabel="Tratamiento de ubicación"
              placeholder="Elegir tratamiento"
              applyLabel="Aplicar tratamiento"
              onConfirm={props.onConfirmLocationTreatment}
            />
          )}
          {props.clinicalExceptions &&
            props.onResetDecision &&
            decisionStatusOf(session, selected.id) !== "pending" && (
              <button
                type="button"
                className={`w-full rounded border border-primary-dark px-3 py-2 text-sm font-semibold ${focusRing}`}
                onClick={() => props.onResetDecision?.(selected.id)}
                disabled={Boolean(
                  props.replacementDraft ||
                  props.noteDraft ||
                  props.manualCapture ||
                  props.keepOriginalPending
                )}
              >
                Deshacer decisión
              </button>
            )}
          <div>
            <label
              htmlFor="replacement-input"
              className="block text-sm font-semibold text-neutral-800"
            >
              Sustitución
            </label>
            {selected.subtype === "iniciales_identificativas" && (
              <p className="mt-1 text-xs text-neutral-700">
                Si son iniciales de una persona, elimínalas. Si corresponden a una abreviatura
                clínica, escribe su significado completo (por ejemplo, tensión arterial) y aplica la
                modificación. Conservar las iniciales originales bloquea la salida.
              </p>
            )}
            <div className="sx-inspector-replacement">
              <input
                ref={props.replacementRef}
                id="replacement-input"
                type="text"
                value={props.replacementDraft}
                onChange={(event) => props.onReplacementDraft(event.target.value)}
                className={`mt-1 w-full rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
              />
              <button
                type="button"
                data-guard-repeated-decision={props.clinicalExceptions || undefined}
                onClick={() => props.onDecide(selected.id, "modified")}
                onKeyDown={(event) => {
                  if (
                    props.clinicalExceptions &&
                    event.repeat &&
                    (event.key === "Enter" || event.key === " ")
                  )
                    event.preventDefault();
                }}
                className={`mt-1 w-full rounded border border-primary-dark px-3 py-1.5 text-sm font-semibold text-primary-dark hover:bg-surface-dark hover:text-white ${focusRing}`}
              >
                Aplicar modificación
              </button>
            </div>
          </div>
          {props.keepOriginalPending && (
            <div
              id="keep-original-confirmation"
              role="group"
              aria-labelledby="keep-original-heading"
              aria-describedby="keep-original-consequence"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  props.onCancelKeepOriginal();
                }
              }}
              className="rounded border-2 border-primary-dark bg-white p-3 text-sm text-neutral-800"
            >
              <h4 id="keep-original-heading" className="font-bold">
                Confirmar conservar original
              </h4>
              <p id="keep-original-consequence" className="mt-1 leading-relaxed">
                {props.clinicalExceptions
                  ? "El original permanece en la revisión. Si contiene un identificador directo o un dato incompatible con la finalidad, la comprobación de privacidad bloqueará la salida."
                  : "El texto original, identificable, permanecerá sin cambios en el resultado preparado para compartir."}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  autoFocus
                  onClick={props.onCancelKeepOriginal}
                  className={`rounded border border-primary-dark px-3 py-2 font-semibold ${focusRing}`}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={props.onConfirmKeepOriginal}
                  className={`rounded bg-primary-dark px-3 py-2 font-semibold text-white hover:bg-[var(--sx-rose-deep)] ${focusRing}`}
                >
                  Sí, conservar original
                </button>
              </div>
            </div>
          )}
          <details
            key={selected.id}
            className="sx-inspector-note"
            open={Boolean(
              props.noteDraft ||
              (props.clinicalExceptions &&
                props.policyId &&
                props.onConfirmFalsePositive &&
                canAdjudicateTextFalsePositive(session, selected.id, props.policyId))
            )}
          >
            <summary>+ Añadir nota</summary>
            <label htmlFor="decision-note" className="block text-sm font-semibold text-neutral-800">
              Nota (opcional)
            </label>
            <textarea
              id="decision-note"
              value={props.noteDraft}
              onChange={(event) => props.onNoteDraft(event.target.value)}
              rows={2}
              className={`mt-1 w-full rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
            />
          </details>
        </div>
      )}

      {selected && dotCount > 1 && (
        <div className="sx-inspector-dots" aria-hidden="true">
          {Array.from({ length: dotCount }, (_, i) => (
            <span key={i} data-current={i === activeDot} />
          ))}
        </div>
      )}

      {props.manualCapture && (
        <form
          ref={props.manualPanelRef}
          aria-label="Marcar dato"
          onSubmit={props.onSubmitManual}
          className="mt-3 scroll-mt-2 space-y-2 border-t border-primary pt-3"
        >
          <h4 className="text-sm font-bold text-primary-dark">Marcar dato</h4>
          <p id="manual-text-label" className="text-sm font-semibold">
            Texto seleccionado
          </p>
          <div
            aria-labelledby="manual-text-label"
            role="region"
            tabIndex={0}
            className={`max-h-40 overflow-auto whitespace-pre-wrap break-all rounded border border-primary bg-white p-2 text-sm ${focusRing}`}
          >
            {props.manualCapture.text}
          </div>
          <div>
            <label htmlFor="manual-type" className="block text-sm font-semibold text-neutral-800">
              Tipo de dato
            </label>
            <input
              ref={props.manualTypeRef}
              id="manual-type"
              type="text"
              value={props.manualType}
              onChange={(event) => props.onManualType(event.target.value)}
              className={`mt-1 w-full rounded border border-primary bg-white px-2 py-1 text-sm ${focusRing}`}
            />
          </div>
          <p className="text-xs text-neutral-700">
            Escribe el tipo que describa el dato, por ejemplo «Nombre» o «Contacto».
          </p>
          {props.manualError && (
            <p role="alert" className="text-sm font-semibold text-primary-dark">
              {props.manualError}
            </p>
          )}
          <button
            type="button"
            onClick={props.onCancelManual}
            className={`w-full rounded border border-primary-dark px-3 py-2 text-sm font-semibold ${focusRing}`}
          >
            Cancelar
          </button>
          <button
            type="submit"
            className={`w-full rounded bg-primary-dark px-3 py-1.5 text-sm font-semibold text-white hover:bg-[var(--sx-rose-deep)] ${focusRing}`}
          >
            Añadir dato marcado
          </button>
        </form>
      )}
      {props.manualAdded && (
        <div className="mt-3 space-y-2">
          <p role="status">Dato añadido. Pendiente de revisar</p>
          <button
            ref={props.manualNextRef}
            type="button"
            onClick={props.onReviewManual}
            className={`w-full rounded border border-primary-dark px-3 py-2 text-sm font-semibold ${focusRing}`}
          >
            Revisar dato marcado
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-primary pt-2">
        <button
          type="button"
          onClick={props.onViewSource}
          className={`rounded border border-primary-dark px-2 py-2 text-sm font-semibold ${focusRing}`}
        >
          Ver texto original
        </button>
        <button
          type="button"
          onClick={props.onReturnToDetections}
          className={`rounded border border-primary-dark px-2 py-2 text-sm font-semibold text-primary-dark lg:hidden ${focusRing}`}
        >
          Volver a hallazgos
        </button>
      </div>
    </aside>
  );
}
