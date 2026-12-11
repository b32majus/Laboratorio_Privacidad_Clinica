import type { ClinicalReconfirmationChoice } from "./clinical-recommendations.d026";
import type { ExactStructuredDecision } from "./exact-clinical.d026";
import type { ExactClinicalTreatment } from "../review/text-exact-clinical.d026";
import { useMemo, useState, type ReactElement } from "react";
import { deriveClinicalPreservationCandidates } from "./clinical-preservation.d026";
import type {
  ClinicalPreservationConfirm,
  ClinicalPreservationDecision,
  ClinicalPreservationInvalidate,
  ClinicalPreservationScope,
} from "./clinical-preservation-decision.d026";

export type ClinicalPreservationControls = {
  readonly scope: ClinicalPreservationScope;
  readonly decision: ClinicalPreservationDecision | null;
  readonly onConfirm: ClinicalPreservationConfirm;
  readonly onApplyRecommendations?: (
    scope: ClinicalPreservationScope,
    excluded: readonly number[],
    acknowledgedExactIndices: readonly number[],
    mode?: "recommended" | "reconfirm"
  ) => boolean;
  readonly reconfirmationChoices?: readonly ClinicalReconfirmationChoice[];
  readonly onInvalidate: ClinicalPreservationInvalidate;
  readonly onUndoClinical?: ClinicalPreservationInvalidate;
  readonly exactDecisions?: readonly ExactStructuredDecision[];
  readonly onConfirmExact?: (
    scope: ClinicalPreservationScope,
    index: number,
    treatment: ExactClinicalTreatment
  ) => boolean;
  readonly onUndoExact?: (scope: ClinicalPreservationScope, index: number) => boolean;
};
export function ClinicalPreservationPanel({
  controls,
  excluded,
}: {
  readonly controls: ClinicalPreservationControls;
  readonly excluded: ReadonlySet<number>;
}): ReactElement {
  const { scope, decision, onConfirm, onInvalidate } = controls;
  const evidence = useMemo(
    () => deriveClinicalPreservationCandidates(scope.configuration),
    [scope.configuration]
  );
  const eligible = evidence.columns.filter((c) => c.eligible && !excluded.has(c.columnIndex));
  const [previousScope, setPreviousScope] = useState(scope);
  const [previousExcluded, setPreviousExcluded] = useState(excluded);
  const [selection, setSelection] = useState<ReadonlySet<number>>(
    () => new Set(eligible.map((c) => c.columnIndex))
  );
  const [query, setQuery] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState(false);
  if (previousScope !== scope || previousExcluded !== excluded) {
    setPreviousScope(scope);
    setPreviousExcluded(excluded);
    setSelection(new Set(eligible.map((c) => c.columnIndex)));
    setAck(false);
    setError(false);
    setQuery("");
  }
  const matches = eligible.filter((c) =>
    (scope.configuration.grid.headers[c.columnIndex] + " " + c.schemaLabel)
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase())
  );
  const change = (index: number, checked: boolean) => {
    setSelection((current) => {
      const next = new Set(current);
      if (checked) next.add(index);
      else next.delete(index);
      return next;
    });
    setAck(false);
    setError(false);
  };
  const selectAll = () => {
    setSelection(new Set(eligible.map((c) => c.columnIndex)));
    setAck(false);
    setError(false);
  };
  const reset = () => {
    setSelection(new Set());
    setAck(false);
    setError(false);
  };
  const submit = () => {
    if (!ack || selection.size === 0 || decision !== null) return;
    if (!onConfirm(scope, [...selection], [...excluded])) {
      setError(true);
      setAck(false);
      return;
    }
    reset();
  };
  return (
    <section className="sx-d026-card" aria-label="Conservación clínica">
      <p className="sx-d026-eyebrow">4 · Conservación clínica</p>
      <h2>Conservar variables clínicas compatibles</h2>
      <p className="sx-d026-hint">
        Se propone conservar solo variables con significado clínico reconocido y valores
        compatibles. Una columna sin señales no es necesariamente segura. Las categorías literales
        se conservan sin reinterpretarlas; una unidad ausente no se deduce. Las variables
        compatibles están preseleccionadas. Los campos clínicos textuales se comprueban localmente y
        se revisan sus hallazgos. Para conservar un número de visita ya existente, desmarca la
        generación de Visita_Num antes de confirmar la conservación.
      </p>
      <p>
        {evidence.coverage.scannedCells.toLocaleString("es-ES")} de{" "}
        {evidence.coverage.totalCells.toLocaleString("es-ES")} celdas inspeccionadas ·{" "}
        {eligible.length} variables compatibles
      </p>
      {!evidence.coverage.complete && (
        <p role="status">Cobertura incompleta. No se puede confirmar la conservación.</p>
      )}
      {decision !== null ? (
        <div>
          <p role="status">
            {decision.columns.length} variables con conservación confirmada
            {scope.preparation.status === "ready"
              ? ", comprobación de privacidad superada."
              : ", pendiente de comprobación de privacidad."}
          </p>
          <ul className="sx-d026-proposal-list">
            {decision.columns.map((c) => (
              <li key={c.columnIndex}>
                <span>{scope.configuration.grid.headers[c.columnIndex]}</span>
                <span>
                  {scope.preparation.status === "ready"
                    ? "Comprobación superada"
                    : "Pendiente de comprobación"}
                </span>
              </li>
            ))}
          </ul>
          <button
            className="sx-d026-button"
            type="button"
            onClick={() => {
              (controls.onUndoClinical ?? onInvalidate)(scope);
              reset();
            }}
          >
            Deshacer conservación clínica
          </button>
        </div>
      ) : (
        eligible.length > 0 && (
          <>
            <div className="sx-d026-button-row flex-wrap">
              <button type="button" onClick={selectAll}>
                Seleccionar todas las compatibles
              </button>
              <button type="button" onClick={reset} disabled={selection.size === 0}>
                Quitar selección
              </button>
            </div>
            <input
              className="sx-d026-search mt-2"
              type="search"
              aria-label="Buscar variables clínicas"
              placeholder="Buscar variable clínica…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div
              className="max-h-72 overflow-y-auto"
              role="group"
              aria-label="Variables clínicas compatibles"
            >
              {matches.map((c) => (
                <label key={c.columnIndex} className="sx-d026-confirm">
                  <input
                    type="checkbox"
                    checked={selection.has(c.columnIndex)}
                    onChange={(e) => change(c.columnIndex, e.target.checked)}
                  />
                  <span>
                    <strong>{scope.configuration.grid.headers[c.columnIndex]}</strong>
                    <br />
                    <span className="sx-d026-hint">
                      {c.schemaLabel} · {c.nonEmptyCount} valores compatibles
                    </span>
                  </span>
                </label>
              ))}
              {matches.length === 0 && (
                <p className="sx-d026-hint">No hay variables coincidentes.</p>
              )}
            </div>
            <p aria-live="polite">
              {selection.size} seleccionadas de {eligible.length} compatibles.
            </p>
            <label className="sx-d026-confirm">
              <input
                type="checkbox"
                checked={ack}
                disabled={selection.size === 0}
                onChange={(e) => setAck(e.target.checked)}
              />
              <span>
                Confirmo que las variables seleccionadas tienen el significado clínico indicado y no
                se utilizan como identificadores.
              </span>
            </label>
            <button
              className="sx-d026-button mt-2"
              type="button"
              disabled={!ack || selection.size === 0}
              onClick={submit}
            >
              Confirmar conservación clínica
            </button>
            {error && (
              <p role="alert">
                La configuración cambió o alguna variable no es compatible. Revisa la selección.
              </p>
            )}
          </>
        )
      )}
      {eligible.length === 0 && decision === null && (
        <p>No hay variables compatibles para confirmar en conjunto.</p>
      )}
      <p className="sx-d026-hint">
        Esta decisión no modifica la clasificación original. La salida requiere la comprobación de
        privacidad; las variables no confirmadas siguen sujetas a revisión.
      </p>
    </section>
  );
}
