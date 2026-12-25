import {
  eligibleTextIdentityMembers,
  eligibleReferenceCandidates,
  REFERENCE_KINDS,
  REFERENCE_LABELS,
  previewReferenceIdentityPlan,
  type ReferenceKind,
  type ReferenceIdentityPlan,
  getTextIdentityGroups,
  previewTextIdentityGroup,
  type TextIdentityInput,
} from "./text-identity.d026";
import { useRef, useState, type ReactElement, type ReactNode } from "react";
import type { ReviewSession } from "./review-domain";
import { decisionStatusOf, statusLabel } from "./reviewWorkspaceModel";
import {
  eligibleDirectDeletionIds,
  eligibleSelectedProposalIds,
  type SelectedProposalAction,
  textExceptionGroups,
  type TextExceptionCategory,
} from "./text-exceptions.d026";

const LABELS: Record<TextExceptionCategory, string> = {
  direct: "Contacto y documentos",
  patient: "Identidad de paciente",
  professional: "Profesionales",
  place: "Centro y localidad",
  age: "Edad",
  date: "Fechas",
  uncertain: "Dudosos y manuales",
};
const card = "rounded border border-primary bg-surface-light p-3 min-w-0";
const button =
  "rounded border border-primary-dark bg-white px-3 py-2 text-sm font-semibold text-primary-dark focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50";
const primary =
  "rounded bg-primary-dark px-3 py-2 text-sm font-semibold text-white focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50";
const heading = "font-display text-lg font-bold text-primary-dark";

type Shared = {
  session: ReviewSession;
  category: TextExceptionCategory | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
};
export function TextExceptionCategories({
  session,
  category,
  onSelect,
  children,
}: Shared & { children: ReactNode }): ReactElement {
  const groups = textExceptionGroups(session);
  return (
    <section aria-label="Categorías detectadas" className={card}>
      <p className="sx-d026-eyebrow">1 · Categorías</p>
      <h3 className={heading}>Revisa lo necesario</h3>
      <p className="mt-1 text-xs text-neutral-700">
        Agrupar no equivale a aceptar. Al decidir, avanzas al siguiente pendiente.
      </p>
      {groups.length === 0 && (
        <p className="mt-2 text-sm">
          No se han detectado hallazgos. Puedes marcar un fragmento manualmente.
        </p>
      )}
      <ul className="mt-3" aria-label="Categorías">
        {groups.map((group) => (
          <li key={group.category}>
            <button
              type="button"
              className="sx-d026-text-category"
              aria-pressed={category === group.category}
              onClick={() => {
                const target =
                  group.detections.find((d) => decisionStatusOf(session, d.id) === "pending") ??
                  group.detections[0];
                if (target) onSelect(target.id);
              }}
            >
              <span>
                <strong>{LABELS[group.category]}</strong>
                <small>
                  {group.category === "direct"
                    ? "Eliminar · selección explícita"
                    : "Revisar en contexto"}
                </small>
              </span>
              <span className="shrink-0 text-xs font-semibold">
                {group.pendingCount}/{group.detections.length} pendientes
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 rounded border border-primary bg-white p-2 text-xs">
        {getTextIdentityGroups(session).length
          ? `${getTextIdentityGroups(session).length} grupos de identidad confirmados expresamente. Los demás hallazgos necesitan contexto.`
          : "Identidad: no se han verificado vínculos entre pacientes o identificadores. Los nombres y las fechas necesitan contexto."}
      </p>
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-semibold text-primary-dark">
          Revisión detallada · C1
        </summary>
        {children}
      </details>
    </section>
  );
}
type Selection = {
  session: ReviewSession;
  category: TextExceptionCategory | null;
  selectedId: string | null;
  ids: readonly string[];
  confirming: boolean;
  action: SelectedProposalAction;
};
export function TextExceptionTreatment({
  session,
  category,
  selectedId,
  onSelect,
  onConfirm,
  onConfirmProposals,
  blocked,
}: Shared & {
  onConfirm: (expected: ReviewSession, ids: readonly string[]) => void;
  onConfirmProposals?: (
    expected: ReviewSession,
    ids: readonly string[],
    action: SelectedProposalAction
  ) => void;
  blocked: boolean;
}): ReactElement {
  const empty = (): Selection => ({
    session,
    category,
    selectedId,
    ids: [],
    confirming: false,
    action: "accept",
  });
  const [selection, setSelection] = useState<Selection>(empty);
  const valid =
    selection.session === session &&
    selection.category === category &&
    selection.selectedId === selectedId &&
    !blocked;
  if (
    !valid &&
    (selection.ids.length ||
      selection.confirming ||
      selection.session !== session ||
      selection.category !== category ||
      selection.selectedId !== selectedId)
  )
    setSelection(empty());
  const current = valid ? selection : empty();
  const intentRef = useRef<Selection | null>(null);
  intentRef.current = current.confirming ? current : null;
  const group = textExceptionGroups(session).find((g) => g.category === category);
  const direct = category === "direct";
  const eligible = new Set(
    direct
      ? eligibleDirectDeletionIds(session)
      : onConfirmProposals
        ? eligibleSelectedProposalIds(session)
        : []
  );
  const selectable =
    direct ||
    Boolean(
      onConfirmProposals &&
      (category === "patient" || category === "professional" || category === "place")
    );
  const allDelete = current.ids.every(
    (id) => session.detections.find((d) => d.id === id)?.proposed === ""
  );
  if (!group)
    return (
      <section aria-label="Tratamientos por categoría" className={card}>
        <h3 className={heading}>Tratamientos</h3>
        <p className="text-sm">Selecciona un hallazgo o marca un dato no detectado.</p>
      </section>
    );
  const eligibleInCategory = group.detections.filter((d) => eligible.has(d.id)).map((d) => d.id);
  const allSelected =
    eligibleInCategory.length > 0 && eligibleInCategory.every((id) => current.ids.includes(id));
  const partiallySelected = current.ids.length > 0 && !allSelected;
  const update = (
    ids: readonly string[],
    confirming = false,
    action: SelectedProposalAction = "accept"
  ) => {
    intentRef.current = null;
    setSelection({ session, category, selectedId, ids, confirming, action });
  };
  return (
    <section aria-label="Tratamientos por categoría" className={card}>
      <p className="sx-d026-eyebrow">2 · Tratamientos</p>
      <h3 className={heading}>{LABELS[group.category]}</h3>
      <p className="mt-1 text-xs text-neutral-700">
        {group.category === "direct"
          ? "Selecciona expresamente los fragmentos que quieras eliminar. Ninguno está preseleccionado."
          : selectable
            ? "Selecciona propuestas compatibles o revisa cada hallazgo en contexto. No se vinculan pacientes por seleccionar juntos."
            : "Revisa cada detección según su contexto y la propuesta de la política vigente."}
      </p>
      {group.category === "direct" && (
        <p className="mt-2 text-sm font-semibold">
          Tratamiento permitido: eliminar identificadores directos confirmados.
        </p>
      )}
      {blocked && selectable && group.pendingCount > 0 && (
        <p role="status" className="sx-b1-blocked-selection">
          Termina o descarta el borrador o la confirmación individual del inspector para desbloquear
          la selección de hallazgos.
        </p>
      )}
      {selectable && group.pendingCount > 0 && (
        <div className="sx-b1-select-all">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(element) => {
                if (element) element.indeterminate = partiallySelected;
              }}
              disabled={blocked || eligibleInCategory.length === 0}
              onChange={(event) => update(event.target.checked ? eligibleInCategory : [])}
            />
            Seleccionar todos los compatibles
          </label>
          <p className="text-xs text-neutral-700">
            {current.ids.length} de {eligibleInCategory.length} compatibles seleccionados.
            {group.pendingCount > eligibleInCategory.length &&
              ` ${group.pendingCount - eligibleInCategory.length} requieren revisión individual.`}
          </p>
        </div>
      )}
      <ul aria-label="Fragmentos de la categoría" className="mt-2">
        {group.detections.map((d) => {
          const status = decisionStatusOf(session, d.id);
          return (
            <li key={d.id} className="sx-d026-text-occurrence" data-selected={d.id === selectedId}>
              {selectable && (
                <input
                  type="checkbox"
                  aria-label={`Seleccionar ${d.original}`}
                  checked={current.ids.includes(d.id)}
                  disabled={blocked || !eligible.has(d.id)}
                  onChange={(e) =>
                    update(
                      e.target.checked
                        ? [...current.ids, d.id]
                        : current.ids.filter((id) => id !== d.id)
                    )
                  }
                />
              )}
              <div className="min-w-0 break-words">
                <strong className="text-sm">{d.original}</strong>
                <p className="text-xs">
                  {statusLabel(status)}
                  {d.lowConfidence ? " · Baja confianza" : ""}
                  {d.source === "manual" ? " · Manual" : ""}
                </p>
                <p className="text-xs">
                  {d.proposed === undefined
                    ? "Sin propuesta automática"
                    : d.proposed === ""
                      ? session.deletionMarker
                        ? "Propuesta: XXX · eliminación"
                        : "Propuesta: eliminar"
                      : `Propuesta: ${d.proposed}`}
                  {selectable && status === "pending" && !eligible.has(d.id)
                    ? " · Revisión individual necesaria"
                    : ""}
                </p>
              </div>
              <button type="button" className={button} onClick={() => onSelect(d.id)}>
                {status === "pending" ? "Revisar" : "Ver decisión"}
                <span className="sr-only"> {d.original}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {selectable && group.pendingCount > 0 && (
        <div className="mt-3 rounded border border-primary bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">{current.ids.length} hallazgos seleccionados</span>
            <button
              type="button"
              className={primary}
              disabled={blocked || current.ids.length === 0}
              onClick={() => update(current.ids, true)}
            >
              {direct ? "Revisar selección" : "Aceptar propuestas"}
            </button>
            {!direct && !allDelete && (
              <button
                type="button"
                className={button}
                disabled={blocked || current.ids.length === 0}
                onClick={() => update(current.ids, true, "delete")}
              >
                Eliminar seleccionados
              </button>
            )}
          </div>
          {current.confirming && (
            <div
              role="group"
              aria-label={
                direct ? "Confirmar eliminaciones" : "Confirmar tratamientos seleccionados"
              }
              className="mt-2 border-t border-primary pt-2"
            >
              <p className="text-sm font-semibold">
                {direct || current.action === "delete"
                  ? "Confirma la eliminación de"
                  : "Confirma las propuestas individuales de"}{" "}
                estos {current.ids.length} fragmentos.
              </p>
              <ul className="mt-2 text-sm break-words">
                {current.ids.map((id) => (
                  <li key={id}>
                    {session.detections.find((d) => d.id === id)?.original} →{" "}
                    {current.action === "delete"
                      ? (session.deletionMarker ?? "eliminado")
                      : session.detections.find((d) => d.id === id)?.proposed ||
                        session.deletionMarker ||
                        "eliminado"}
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={button} onClick={() => update(current.ids)}>
                  Cancelar
                </button>
                <button
                  type="button"
                  className={primary}
                  onClick={() => {
                    if (intentRef.current !== current || !valid || blocked) return;
                    intentRef.current = null;
                    if (direct) onConfirm(session, current.ids);
                    else onConfirmProposals?.(session, current.ids, current.action);
                    setSelection(empty());
                  }}
                >
                  Confirmar {current.ids.length}{" "}
                  {direct || current.action === "delete" ? "eliminaciones" : "propuestas"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function TextReferencePanel({
  session,
  blocked,
  expanded,
  onExpandedChange,
  onConfirm,
}: {
  session: ReviewSession;
  blocked: boolean;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onConfirm: (
    expected: ReviewSession,
    kind: ReferenceKind,
    ids: readonly string[],
    plan: ReferenceIdentityPlan
  ) => void;
}): ReactElement | null {
  const available = REFERENCE_KINDS.filter(
    (kind) => eligibleReferenceCandidates(session, kind).length > 0
  );
  const [draft, setDraft] = useState<{
    session: ReviewSession;
    kind: ReferenceKind;
    ids: readonly string[];
    plan: ReferenceIdentityPlan | null;
  } | null>(null);
  const current = draft?.session === session && !blocked && expanded ? draft : null;
  if (draft && !current) setDraft(null);
  const authority = getTextIdentityGroups(session)[0];
  const allowed = available.filter((k) => !authority || (authority.referenceKind ?? "nhc") === k);
  const kind = current?.kind ?? allowed[0];
  const candidates = kind ? eligibleReferenceCandidates(session, kind) : [];
  const ids = current?.ids ?? [];
  const update = (
    kind: ReferenceKind,
    ids: readonly string[],
    plan: ReferenceIdentityPlan | null = null
  ) => setDraft({ session, kind, ids, plan });
  const intent = useRef<ReferenceIdentityPlan | null>(null);
  intent.current = current?.plan ?? null;
  const [error, setError] = useState(false);
  if (!available.length) return null;
  return (
    <section aria-label="Seudonimización de identidad" className={card + " sx-reference-panel"}>
      <p className="sx-d026-eyebrow">Identidad del paciente</p>
      <h3 className={heading}>Seudonimizar automáticamente</h3>
      <p className="mt-1 text-sm">
        Elige una referencia fiable y genera códigos locales sin escribirlos a mano. Los demás
        identificadores se revisan por separado.
      </p>
      <button
        type="button"
        aria-expanded={expanded}
        className={button + " mt-3"}
        onClick={() => {
          onExpandedChange(!expanded);
          setDraft(null);
          setError(false);
        }}
      >
        {expanded ? "Volver al tratamiento individual" : "Elegir referencia y seudonimizar"}
      </button>
      {expanded &&
        (!allowed.length ? (
          <p className="mt-2 text-sm">
            Ya existe otra referencia confirmada. Deshaz sus grupos antes de cambiarla.
          </p>
        ) : (
          <>
            <label className="block mt-3 text-sm font-semibold">
              Identificador de referencia
              <select
                value={kind}
                disabled={blocked}
                className="mt-1 block w-full rounded border border-primary bg-white p-2"
                onChange={(e) => {
                  setError(false);
                  update(e.target.value as ReferenceKind, []);
                }}
              >
                {allowed.map((k) => (
                  <option key={k} value={k}>
                    {REFERENCE_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-2 text-xs">
              Confirma que los fragmentos seleccionados identifican pacientes, no profesionales.{" "}
              {kind === "paciente"
                ? "Cada aparición de nombre se trata por separado: no se vinculan homónimos por coincidencia."
                : "Confirma que los identificadores son únicos en el mismo ámbito de identificación. Las referencias exactas repetidas reciben el mismo código; no se deducen vínculos entre identificadores distintos."}
            </p>
            <div className="mt-3">
              <label className="flex gap-2 items-center text-sm font-semibold">
                <input
                  type="checkbox"
                  disabled={blocked}
                  checked={candidates.length > 0 && ids.length === candidates.length}
                  onChange={(e) => {
                    setError(false);
                    update(kind, e.target.checked ? candidates.map((d) => d.id) : []);
                  }}
                />{" "}
                Seleccionar referencias para seudonimizar
              </label>
              <ul className="mt-2 sx-reference-candidates" aria-label="Referencias de paciente">
                {candidates.map((d) => (
                  <li key={d.id}>
                    <label className="flex gap-2 items-center text-sm">
                      <input
                        type="checkbox"
                        disabled={blocked}
                        checked={ids.includes(d.id)}
                        onChange={(e) => {
                          setError(false);
                          update(
                            kind,
                            e.target.checked ? [...ids, d.id] : ids.filter((id) => id !== d.id)
                          );
                        }}
                      />
                      <span className="min-w-0 break-words">
                        {d.original}{" "}
                        <small className="text-neutral-600">· posición {d.start}</small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
            {current?.plan ? (
              <div
                role="group"
                aria-label="Confirmar seudonimización"
                className="sx-reference-preview"
              >
                <strong>Vista previa del tratamiento</strong>
                <ul>
                  {current.plan.flatMap((g) =>
                    g.memberIds.map((id) => (
                      <li key={id}>
                        <span>{session.detections.find((d) => d.id === id)?.original}</span>
                        <span aria-hidden="true">→</span>
                        <strong>{g.code}</strong>
                      </li>
                    ))
                  )}
                </ul>
                <p className="text-xs">
                  El original se sustituye por el código. La correspondencia queda en la auditoría
                  confidencial; no en el resultado preparado.
                </p>
                <div className="flex flex-wrap gap-2 mt-2">
                  <button className={button} type="button" onClick={() => update(kind, ids)}>
                    Cancelar
                  </button>
                  <button
                    className={primary}
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      if (intent.current !== current.plan || blocked) return;
                      intent.current = null;
                      onConfirm(session, kind, ids, current.plan!);
                      setDraft(null);
                    }}
                  >
                    Confirmar tratamiento de {ids.length} identificadores
                  </button>
                </div>
              </div>
            ) : (
              <button
                className={primary + " mt-3"}
                type="button"
                disabled={blocked || !ids.length}
                onClick={() => {
                  try {
                    setError(false);
                    update(kind, ids, previewReferenceIdentityPlan(session, kind, ids, "standard"));
                  } catch {
                    setError(true);
                  }
                }}
              >
                Revisar seudonimización
              </button>
            )}
            {error && (
              <p role="alert" className="mt-2 text-sm">
                No se puede confirmar esta selección: revisa las apariciones repetidas, las
                decisiones previas y la referencia elegida. No se ha aplicado ningún cambio.
              </p>
            )}
          </>
        ))}
    </section>
  );
}

/** Optional, explicit identity review. The draft never owns review decisions. */
export function TextIdentityPanel({
  session,
  selectedId,
  blocked,
  onConfirm,
  onUndo,
}: {
  session: ReviewSession;
  selectedId: string | null;
  blocked: boolean;
  onConfirm: (expected: ReviewSession, input: TextIdentityInput, code: string) => void;
  onUndo: (expected: ReviewSession, code: string) => void;
}): ReactElement | null {
  type Draft = {
    session: ReviewSession;
    selectedId: string | null;
    open: boolean;
    referenceId: string;
    ids: readonly string[];
    code: string | null;
  };
  const empty = (): Draft => ({
    session,
    selectedId,
    open: false,
    referenceId: "",
    ids: [],
    code: null,
  });
  const [draft, setDraft] = useState<Draft>(empty);
  const current =
    draft.session === session && draft.selectedId === selectedId && !blocked ? draft : empty();
  if (
    current !== draft &&
    (draft.open || draft.session !== session || draft.selectedId !== selectedId)
  )
    setDraft(current);
  const intent = useRef<Draft | null>(null);
  intent.current = current.code ? current : null;
  const candidates = eligibleTextIdentityMembers(session),
    groups = getTextIdentityGroups(session);
  const refs = candidates.filter((d) => d.type === "IDENTIFICADOR"),
    names = candidates.filter((d) => d.type === "NOMBRE");
  const input: TextIdentityInput = {
    referenceId: current.referenceId,
    memberIds: [current.referenceId, ...current.ids],
  };
  let preview: string | null = null;
  if (current.referenceId && current.ids.length) {
    try {
      preview = previewTextIdentityGroup(session, input, "standard").code;
    } catch {
      /* invalid selection is not confirmable */
    }
  }
  const update = (change: Partial<Draft>) => {
    intent.current = null;
    setDraft({ ...current, ...change, code: null });
  };
  const canLink =
    refs.length > 0 &&
    names.length > 0 &&
    !groups.some((g) => (g.referenceKind ?? "nhc") !== "nhc");
  if (!canLink && groups.length === 0) return null;
  return (
    <section aria-label="Vinculación de identidad" className={card}>
      <h3 className={heading}>
        {groups.length ? "Correspondencias confirmadas" : "Vincular referencias adicionales"}
      </h3>
      <p className="mt-1 text-xs">
        Opcional. No necesitas vincular dos datos para seudonimizar. Confirma varios fragmentos solo
        si sabes que pertenecen a la misma persona.
      </p>
      {groups.map((g) => (
        <div key={g.code} className="mt-3 rounded border border-primary bg-white p-3 min-w-0">
          <strong>{g.code} · Vinculación confirmada</strong>
          <ul className="mt-1 text-sm break-words">
            {g.memberIds.map((id) => {
              const d = session.detections.find((x) => x.id === id);
              return (
                <li key={id}>
                  {d?.original} →{" "}
                  {session.decisions[id]?.replacement || session.deletionMarker || "eliminado"}
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className={`${button} mt-2`}
            disabled={blocked || current.open}
            onClick={() => onUndo(session, g.code)}
          >
            Deshacer grupo {g.code}
          </button>
        </div>
      ))}
      {!current.open ? (
        canLink && (
          <button
            type="button"
            className={`${button} mt-3`}
            disabled={
              blocked ||
              !refs.length ||
              !names.length ||
              groups.some((g) => (g.referenceKind ?? "nhc") !== "nhc")
            }
            onClick={() => update({ open: true })}
          >
            Vincular hallazgos
          </button>
        )
      ) : (
        <div className="mt-3 space-y-3 rounded border border-primary bg-white p-3">
          <label className="block text-sm font-semibold">
            NHC de referencia
            <select
              className="mt-1 block w-full min-w-0 rounded border border-primary p-2 text-sm"
              value={current.referenceId}
              onChange={(e) => update({ referenceId: e.target.value, ids: [] })}
            >
              <option value="">Seleccionar NHC</option>
              {refs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.original} · posición {d.start}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend className="text-sm font-semibold">Fragmentos de la misma persona</legend>
            {candidates
              .filter((d) => d.id !== current.referenceId)
              .map((d) => (
                <label key={d.id} className="mt-2 flex gap-2 items-start text-sm break-words">
                  <input
                    type="checkbox"
                    aria-label={`Seleccionar ${d.original} · posición ${d.start}`}
                    checked={current.ids.includes(d.id)}
                    disabled={!current.referenceId}
                    onChange={(e) =>
                      update({
                        ids: e.target.checked
                          ? [...current.ids, d.id]
                          : current.ids.filter((id) => id !== d.id),
                      })
                    }
                  />
                  <span className="min-w-0">
                    <strong>{d.original}</strong>
                    <small className="block text-neutral-700">
                      {session.originalText.slice(Math.max(0, d.start - 24), d.start)}[{d.original}]
                      {session.originalText.slice(d.end, d.end + 24)}
                    </small>
                  </span>
                </label>
              ))}
          </fieldset>
          {!preview && current.ids.length > 0 && (
            <p role="status" className="text-xs">
              Selección incompatible: comprueba la referencia y los fragmentos. Debe incluir al
              menos un nombre y ningún NHC distinto.
            </p>
          )}
          {current.code && preview === current.code ? (
            <div
              role="group"
              aria-label="Confirmar vinculación"
              className="border-t border-primary pt-3"
            >
              <strong>
                {current.code} · {input.memberIds.length} fragmentos
              </strong>
              <ul className="mt-2 text-sm break-words">
                {input.memberIds.map((id) => {
                  const d = session.detections.find((x) => x.id === id);
                  return (
                    <li key={id}>
                      {d?.original} → {d?.type === "IDENTIFICADOR" ? "eliminado" : current.code}
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-xs">
                Confirma que todos corresponden a la misma persona. La relación con el NHC queda
                exclusivamente en la traza confidencial.
              </p>
              <button
                type="button"
                className={`${primary} mt-2`}
                onClick={(e) => {
                  if (
                    e.detail >= 2 ||
                    intent.current !== current ||
                    blocked ||
                    preview !== current.code ||
                    !current.code
                  )
                    return;
                  intent.current = null;
                  onConfirm(session, input, current.code);
                  setDraft(empty());
                }}
              >
                Confirmar vinculación
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={primary}
              disabled={!preview || blocked}
              onClick={() => {
                if (preview) setDraft({ ...current, code: preview });
              }}
            >
              Revisar vinculación
            </button>
          )}
          <button
            type="button"
            className={button}
            onClick={() => {
              intent.current = null;
              setDraft(empty());
            }}
          >
            Cancelar vinculación
          </button>
        </div>
      )}
      {!refs.length || !names.length ? (
        <p className="mt-2 text-xs">
          Para vincular, necesitas un NHC y un nombre de paciente pendientes y elegibles. Puedes
          revisar los demás hallazgos individualmente.
        </p>
      ) : null}
    </section>
  );
}
