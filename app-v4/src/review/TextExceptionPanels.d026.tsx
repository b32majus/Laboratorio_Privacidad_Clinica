import {
  eligibleTextIdentityMembers,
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
                      ? "Propuesta: eliminar"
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
                      ? "eliminado"
                      : session.detections.find((d) => d.id === id)?.proposed || "eliminado"}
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
          {blocked && (
            <p className="mt-2 text-xs">
              Termina o descarta la decisión individual antes de confirmar un grupo.
            </p>
          )}
        </div>
      )}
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
}): ReactElement {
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
  return (
    <section aria-label="Vinculación de identidad" className={card}>
      <h3 className={heading}>Vincular hallazgos de un paciente</h3>
      <p className="mt-1 text-xs">
        Opcional. Confirma solo fragmentos que sabes que pertenecen a la misma persona. No se
        deducen vínculos por nombres ni cercanía.
      </p>
      {groups.map((g) => (
        <div key={g.code} className="mt-3 rounded border border-primary bg-white p-3 min-w-0">
          <strong>{g.code} · Vinculación confirmada</strong>
          <ul className="mt-1 text-sm break-words">
            {g.memberIds.map((id) => {
              const d = session.detections.find((x) => x.id === id);
              return (
                <li key={id}>
                  {d?.original} → {d?.type === "IDENTIFICADOR" ? "eliminado" : g.code}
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
        <button
          type="button"
          className={`${button} mt-3`}
          disabled={blocked || !refs.length || !names.length}
          onClick={() => update({ open: true })}
        >
          Vincular hallazgos
        </button>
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
