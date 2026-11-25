import { useRef, useState, type ReactElement, type ReactNode } from "react";
import type { ReviewSession } from "./review-domain";
import { decisionStatusOf, statusLabel } from "./reviewWorkspaceModel";
import {
  eligibleDirectDeletionIds,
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
        Identidad: no se han verificado vínculos entre pacientes o identificadores. Los nombres y
        las fechas necesitan contexto.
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
};
export function TextExceptionTreatment({
  session,
  category,
  selectedId,
  onSelect,
  onConfirm,
  blocked,
}: Shared & {
  onConfirm: (expected: ReviewSession, ids: readonly string[]) => void;
  blocked: boolean;
}): ReactElement {
  const empty = (): Selection => ({ session, category, selectedId, ids: [], confirming: false });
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
  const eligible = new Set(eligibleDirectDeletionIds(session));
  if (!group)
    return (
      <section aria-label="Tratamientos por categoría" className={card}>
        <h3 className={heading}>Tratamientos</h3>
        <p className="text-sm">Selecciona un hallazgo o marca un dato no detectado.</p>
      </section>
    );
  const update = (ids: readonly string[], confirming = false) => {
    intentRef.current = null;
    setSelection({ session, category, selectedId, ids, confirming });
  };
  return (
    <section aria-label="Tratamientos por categoría" className={card}>
      <p className="sx-d026-eyebrow">2 · Tratamientos</p>
      <h3 className={heading}>{LABELS[group.category]}</h3>
      <p className="mt-1 text-xs text-neutral-700">
        {group.category === "direct"
          ? "Selecciona expresamente los fragmentos que quieras eliminar. Ninguno está preseleccionado."
          : "Revisa cada detección según su contexto y la propuesta de la política vigente."}
      </p>
      {group.category === "direct" && (
        <p className="mt-2 text-sm font-semibold">
          Tratamiento permitido: eliminar identificadores directos confirmados.
        </p>
      )}
      <ul aria-label="Hallazgos de la categoría" className="mt-2">
        {group.detections.map((d) => {
          const status = decisionStatusOf(session, d.id);
          return (
            <li key={d.id} className="sx-d026-text-occurrence" data-selected={d.id === selectedId}>
              {group.category === "direct" && (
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
                  {group.category === "direct" && status === "pending" && !eligible.has(d.id)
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
      {group.category === "direct" && group.pendingCount > 0 && (
        <div className="mt-3 rounded border border-primary bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">{current.ids.length} hallazgos seleccionados</span>
            <button
              type="button"
              className={primary}
              disabled={blocked || current.ids.length === 0}
              onClick={() => update(current.ids, true)}
            >
              Revisar selección
            </button>
          </div>
          {current.confirming && (
            <div
              role="group"
              aria-label="Confirmar eliminaciones"
              className="mt-2 border-t border-primary pt-2"
            >
              <p className="text-sm font-semibold">
                Confirma la eliminación de estos {current.ids.length} fragmentos.
              </p>
              <ul className="mt-2 text-sm break-words">
                {current.ids.map((id) => (
                  <li key={id}>
                    {session.detections.find((d) => d.id === id)?.original} → eliminado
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
                    onConfirm(session, current.ids);
                    setSelection(empty());
                  }}
                >
                  Confirmar {current.ids.length} eliminaciones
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
