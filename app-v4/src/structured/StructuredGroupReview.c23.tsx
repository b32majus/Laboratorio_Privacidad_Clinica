/**
 * D-025 C2.3 grouped pending review (approved design
 * `docs/design/propuestas/estructurados-c23-grupos`).
 *
 * This panel is a CONTROLLED, presentation-only surface placed between the
 * C2.2 table/inspector and the Privacy Gate plan. It never owns configuration:
 * every class change leaves through ONE all-or-nothing callback
 * (`onApplyBulkClasses`) and every reversal through ONE snapshot callback
 * (`onUndoBulkClasses`). Local state is limited to transient view concerns
 * (active family, member selection, chosen class, acknowledgement, masked
 * sample, last snapshot).
 *
 * Hard rules honoured here:
 *  - a family is a header-prefix hint, never a clinical or privacy inference;
 *  - only strict strict candidates (still Unknown, unlocked, numeric/boolean,
 *    without date/identifier/free-text header signals) may join a batch, and
 *    they never include the family's excluded members;
 *  - the reviewer chooses Sensitive / Non-sensitive / Quasi-identifier and
 *    confirms with a separate, never-preloaded checkbox;
 *  - a group decision NEVER claims anonymisation and NEVER unlocks export;
 *  - cell values are only read after an explicit per-column request, at most
 *    20 at a time, always masked, and are never copied to state, attributes,
 *    storage, logs or network.
 */
import { useEffect, useMemo, useState, type ReactElement } from "react";

import {
  type ColumnClass,
  type StructuredBulkClass,
  type StructuredBulkClassUndoEntry,
  type StructuredColumnState,
  type StructuredConfiguration,
} from "./configuration";
import { isBlankCell } from "./grid";
import {
  GROUP_MEMBER_PAGE_SIZE,
  GROUP_SAMPLE_LIMIT,
  deriveStructuredColumnFamilies,
  groupExclusionLabel,
  isOfferedFamily,
  type StructuredColumnFamily,
} from "./group-candidates.c23";

const focusRing =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

const BULK_CLASS_OPTIONS: readonly {
  readonly value: StructuredBulkClass;
  readonly label: string;
}[] = [
  { value: "sensitive", label: "Sensible · dato clínico del estudio" },
  { value: "insensitive", label: "No sensible · dato sin carácter personal" },
  { value: "quasi-identifier", label: "Cuasi-identificador · puede contribuir a identificar" },
];

const BULK_CLASS_LABELS: Readonly<Record<StructuredBulkClass, string>> = Object.freeze({
  sensitive: "Sensible",
  insensitive: "No sensible",
  "quasi-identifier": "Cuasi-identificador",
});

export type StructuredGroupReviewProps = {
  readonly configuration: StructuredConfiguration;
  /**
   * ONE atomic group-class application (all-or-nothing). When absent the panel
   * is not rendered at all (backward-compatible controlled surface).
   */
  readonly onApplyBulkClasses?: (
    columnIndices: readonly number[],
    columnClass: ColumnClass
  ) => void;
  /** ONE atomic undo of the last group snapshot (never another family). */
  readonly onUndoBulkClasses?: (entries: readonly StructuredBulkClassUndoEntry[]) => void;
};

type FamilyView = StructuredColumnFamily | "other";

type Feedback = { readonly tone: "ok" | "info" | "error"; readonly message: string };

export function StructuredGroupReview(props: StructuredGroupReviewProps): ReactElement | null {
  const { configuration, onApplyBulkClasses, onUndoBulkClasses } = props;
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set<number>());
  const [bulkClass, setBulkClass] = useState<StructuredBulkClass | "">("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [sampleColumnIndex, setSampleColumnIndex] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  // D-025 C2.3: one reversible decision PER family. Applying NAT after NAD must
  // not erase NAD's undo; each family only ever undoes its own last group.
  // Only the snapshot of indices/classes is stored (never cell values).
  const [appliedByFamily, setAppliedByFamily] = useState<
    Readonly<
      Record<
        string,
        { readonly entries: readonly StructuredBulkClassUndoEntry[]; readonly count: number }
      >
    >
  >({});

  // A new grid (including another sheet in the same job) never inherits
  // pending decisions, confirmations, samples or undo snapshots.
  useEffect(() => {
    setAppliedByFamily({});
    setActiveKey(null);
    setPage(0);
    setSelected(new Set<number>());
    setBulkClass("");
    setAcknowledged(false);
    setSampleColumnIndex(null);
    setFeedback(null);
  }, [configuration.grid]);

  const groupedIndices = configuration.groupClassifiedIndices;
  const families = useMemo(() => deriveStructuredColumnFamilies(configuration), [configuration]);
  const offeredFamilies = useMemo(
    () => families.filter((family) => isOfferedFamily(family, groupedIndices)),
    [families, groupedIndices]
  );
  const offeredMemberIndices = useMemo(() => {
    const indices = new Set<number>();
    for (const family of offeredFamilies) {
      for (const member of family.members) indices.add(member.columnIndex);
    }
    return indices;
  }, [offeredFamilies]);
  const otherColumns = useMemo(
    () => configuration.columns.filter((column) => !offeredMemberIndices.has(column.columnIndex)),
    [configuration.columns, offeredMemberIndices]
  );
  const selectedIndices = useMemo(
    () => Array.from(selected).sort((left, right) => left - right),
    [selected]
  );

  if (onApplyBulkClasses === undefined) return null;

  const activeFamily =
    activeKey === "other"
      ? null
      : activeKey === null
        ? (offeredFamilies[0] ?? null)
        : (offeredFamilies.find((family) => family.key === activeKey) ?? null);
  const view: FamilyView = activeFamily ?? "other";

  // Only offered families count: a non-offered family's candidates never
  // appear on screen, so the metric must not include them.
  const groupableCandidateCount = offeredFamilies.reduce(
    (total, family) => total + family.candidates.length,
    0
  );

  const changeFamily = (key: string): void => {
    setActiveKey(key);
    setPage(0);
    setSelected(new Set<number>());
    setBulkClass("");
    setAcknowledged(false);
    setSampleColumnIndex(null);
    setFeedback(null);
  };

  const pageCount = Math.max(
    1,
    Math.ceil((activeFamily?.candidates.length ?? 0) / GROUP_MEMBER_PAGE_SIZE)
  );
  const safePage = Math.min(page, pageCount - 1);
  const pageStart = safePage * GROUP_MEMBER_PAGE_SIZE;
  const pageCandidates =
    activeFamily === null
      ? []
      : activeFamily.candidates.slice(pageStart, pageStart + GROUP_MEMBER_PAGE_SIZE);
  const rangeFrom =
    activeFamily === null || activeFamily.candidates.length === 0 ? 0 : pageStart + 1;
  const rangeTo =
    activeFamily === null
      ? 0
      : Math.min(pageStart + GROUP_MEMBER_PAGE_SIZE, activeFamily.candidates.length);

  const selectedCount = selected.size;
  const confirmDisabled =
    activeFamily === null || selectedCount === 0 || bulkClass === "" || !acknowledged;
  const activeDecision = activeFamily === null ? undefined : appliedByFamily[activeFamily.key];
  const undoAvailable =
    onUndoBulkClasses !== undefined && activeFamily !== null && activeDecision !== undefined;

  const toggleMember = (columnIndex: number, checked: boolean): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(columnIndex);
      else next.delete(columnIndex);
      return next;
    });
    setAcknowledged(false);
    setFeedback(null);
  };

  const selectCandidates = (): void => {
    if (activeFamily === null) return;
    setSelected(new Set(activeFamily.candidates.map((column) => column.columnIndex)));
    setAcknowledged(false);
    setFeedback(null);
  };

  const clearSelection = (): void => {
    setSelected(new Set<number>());
    setAcknowledged(false);
    setFeedback(null);
  };

  const changeClass = (value: StructuredBulkClass | ""): void => {
    setBulkClass(value);
    setAcknowledged(false);
    setFeedback(null);
  };

  const applyGroup = (): void => {
    if (activeFamily === null || bulkClass === "" || selectedCount === 0 || !acknowledged) return;
    const candidateIndices = new Set(activeFamily.candidates.map((column) => column.columnIndex));
    // Only real candidates of THIS family can leave: no exception, no foreign
    // column and no hidden page can be included.
    const indices = selectedIndices.filter((index) => candidateIndices.has(index));
    if (indices.length === 0 || indices.length !== selectedIndices.length) {
      setFeedback({
        tone: "error",
        message:
          "No se aplicó nada: la selección contiene columnas que ya no son candidatas de esta familia. Revisa la selección.",
      });
      return;
    }
    const entries: readonly StructuredBulkClassUndoEntry[] = indices.map((columnIndex) => ({
      columnIndex,
      previousOverride: configuration.overrides[columnIndex] ?? null,
      previouslyGrouped: configuration.groupClassifiedIndices.includes(columnIndex),
      appliedClass: bulkClass as ColumnClass,
    }));
    try {
      onApplyBulkClasses?.(indices, bulkClass as ColumnClass);
    } catch {
      setFeedback({
        tone: "error",
        message:
          "No se aplicó nada: el motor rechazó el conjunto seleccionado. La selección se mantiene para que la revises.",
      });
      return;
    }
    setAppliedByFamily((current) => ({
      ...current,
      [activeFamily.key]: { entries, count: indices.length },
    }));
    setFeedback({
      tone: "ok",
      message:
        `${indices.length} ${indices.length === 1 ? "columna clasificada" : "columnas clasificadas"}` +
        ` como «${BULK_CLASS_LABELS[bulkClass]}». La exportación sigue pendiente de la ` +
        "evaluación del conjunto; no se ha modificado ninguna otra familia.",
    });
    setSelected(new Set<number>());
    setBulkClass("");
    setAcknowledged(false);
    setSampleColumnIndex(null);
  };

  const undoGroup = (): void => {
    if (!undoAvailable || activeFamily === null || activeDecision === undefined) return;
    const familyKey = activeFamily.key;
    try {
      onUndoBulkClasses?.(activeDecision.entries);
    } catch {
      setFeedback({
        tone: "error",
        message:
          "No se deshizo nada: la configuración cambió desde esta decisión. Revisa las columnas y vuelve a decidir.",
      });
      return;
    }
    setFeedback({
      tone: "info",
      message:
        `Decisión del grupo deshecha (${activeDecision.count} ` +
        `${activeDecision.count === 1 ? "columna" : "columnas"}). Vuelven a estar pendientes y no se ha tocado ninguna otra familia.`,
    });
    setAppliedByFamily((current) => {
      const next = { ...current };
      delete next[familyKey];
      return next;
    });
    setSelected(new Set<number>());
    setBulkClass("");
    setAcknowledged(false);
    setSampleColumnIndex(null);
  };

  const activeGroupedCount =
    activeFamily === null
      ? 0
      : activeFamily.members.filter((member) => groupedIndices.includes(member.columnIndex)).length;

  const effectText = ((): string => {
    if (activeFamily === null) return "";
    if (selectedCount === 0) {
      return "Selecciona expresamente las columnas que quieres clasificar. Las demás seguirán pendientes.";
    }
    if (bulkClass === "") {
      return `${selectedCount} ${selectedCount === 1 ? "columna entrará" : "columnas entrarán"} en esta decisión. Elige la clasificación; todavía no se ha asignado ninguna.`;
    }
    if (bulkClass === "sensitive") {
      return "V4 propondrá CONSERVAR el valor original de estas columnas como datos clínicos sensibles. CONSERVAR no demuestra anonimización ni resuelve el riesgo del conjunto.";
    }
    if (bulkClass === "insensitive") {
      return "V4 propondrá CONSERVAR. Solo es válido si has comprobado que estas columnas no contienen datos personales; el conjunto completo sigue sujeto a evaluación.";
    }
    return "V4 puede mantener estas columnas en «requiere revisión» o proponer un tratamiento específico permitido. Clasificarlas no desbloquea la exportación por sí solo.";
  })();

  const sampleColumn: StructuredColumnState | null =
    sampleColumnIndex === null
      ? null
      : (activeFamily?.candidates.find((column) => column.columnIndex === sampleColumnIndex) ??
        null);
  // Metadata only: presence/absence per cell, never the cell content itself.
  const maskedSampleTokens =
    sampleColumn === null
      ? []
      : configuration.grid.rows
          .slice(0, GROUP_SAMPLE_LIMIT)
          .map((row) => (isBlankCell(row[sampleColumn.columnIndex]) ? "—" : "•••"));

  return (
    <section className="sx-c23-panel mt-3" aria-labelledby="sx-c23-heading">
      <div className="sx-c23-head">
        <div className="min-w-0">
          <p className="sx-c23-eyebrow">Paso complementario</p>
          <h3
            id="sx-c23-heading"
            className="sx-c23-title font-display text-base font-bold text-primary-dark"
          >
            Resolver pendientes por grupos de columnas
          </h3>
          <p className="sx-c23-intro">
            Después de tratar los identificadores, reúne variables que parecen pertenecer a una
            misma familia. Solo se clasifican las que tú confirmes.
          </p>
        </div>
      </div>

      <p className="sx-c23-callout">
        <strong>Agrupar no equivale a clasificar.</strong> Las cabeceras parecidas se muestran
        juntas para facilitar tu revisión, pero la aplicación no presupone qué contiene cada columna
        ni que sea seguro mantenerla. La coincidencia es de nombre, no de contenido.
      </p>

      <div className="sx-c23-metrics" aria-label="Resumen de la clasificación por grupos">
        <div className="sx-c23-metric">
          <strong>{configuration.columnsRequiringReview.length}</strong>
          <span>Pendientes de clasificación</span>
        </div>
        <div className="sx-c23-metric">
          <strong>{groupableCandidateCount}</strong>
          <span>Candidatas agrupables, sin decisión</span>
        </div>
        <div className="sx-c23-metric">
          <strong>{groupedIndices.length}</strong>
          <span>Clasificadas expresamente por grupos</span>
        </div>
      </div>

      <div className="sx-c23-grid">
        <nav className="sx-c23-families" aria-label="Familias candidatas de columnas">
          {offeredFamilies.map((family) => {
            const classified = family.members.filter((member) =>
              groupedIndices.includes(member.columnIndex)
            ).length;
            const isActive = activeFamily === family;
            return (
              <button
                key={family.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => changeFamily(family.key)}
                className={`sx-c23-family ${focusRing}`}
              >
                <span className="min-w-0">
                  <strong>Familia {family.label}_*</strong>
                  <small>Coincidencia por cabecera, no por contenido</small>
                </span>
                <span className="sx-c23-count">
                  {classified}/{family.members.length} clasificadas
                </span>
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={view === "other"}
            onClick={() => changeFamily("other")}
            className={`sx-c23-family ${focusRing}`}
          >
            <span className="min-w-0">
              <strong>Otras columnas</strong>
              <small>Cabeceras heterogéneas que no se clasifican juntas</small>
            </span>
            <span className="sx-c23-count">{otherColumns.length} columnas</span>
          </button>
          <p className="sx-c23-nav-note">
            La detección de familias es una ayuda visual.{" "}
            <strong>No selecciona automáticamente una categoría de privacidad.</strong> Las
            excepciones aparecen apartadas con su motivo.
          </p>
        </nav>

        <article className="sx-c23-detail" aria-label="Detalle de la familia seleccionada">
          {activeFamily === null ? (
            <div className="sx-c23-other">
              <h4 className="sx-c23-detail-title">Otras columnas</h4>
              <p>
                Estas cabeceras no pertenecen a una familia homogénea. Deben revisarse por su
                significado con las herramientas de selección y clasificación de la tabla.
              </p>
              <p className="sx-c23-quiet">
                No existe aquí un botón para considerar seguras las demás columnas.
              </p>
            </div>
          ) : (
            <>
              <div className="sx-c23-detail-head">
                <h4 className="sx-c23-detail-title">
                  Familia {activeFamily.label}_* · revisión conjunta
                </h4>
                <p className="sx-c23-quiet">
                  Estas columnas comparten prefijo. Comprueba su significado antes de clasificarlas.
                </p>
              </div>
              <div className="sx-c23-body">
                <div className="sx-c23-chips">
                  <span className="sx-c23-chip">
                    {activeFamily.members.length} columnas en este grupo
                  </span>
                  <span className="sx-c23-chip">{activeFamily.candidates.length} candidatas</span>
                  <span className="sx-c23-chip sx-c23-chip--warn">
                    {activeFamily.excluded.length} excepciones apartadas
                  </span>
                  <span className="sx-c23-chip">
                    {activeGroupedCount} clasificadas por el grupo
                  </span>
                </div>

                <div className="sx-c23-group-work">
                  <div className="sx-c23-toolbar">
                    <strong>Columnas que incluirás en esta decisión</strong>
                    <div className="sx-c23-page-actions">
                      <button
                        type="button"
                        disabled={activeFamily.candidates.length === 0}
                        onClick={selectCandidates}
                        className={`sx-c23-btn ${focusRing}`}
                      >
                        Seleccionar candidatas
                      </button>
                      <button
                        type="button"
                        disabled={selectedCount === 0}
                        onClick={clearSelection}
                        className={`sx-c23-btn ${focusRing}`}
                      >
                        Quitar selección
                      </button>
                    </div>
                  </div>

                  <p className="sx-c23-selection" aria-live="polite">
                    {selectedCount === 0
                      ? "Ninguna columna seleccionada."
                      : `${selectedCount} ${selectedCount === 1 ? "columna seleccionada" : "columnas seleccionadas"}. La selección se mantiene al cambiar de página.`}
                  </p>

                  <div
                    role="region"
                    aria-label="Miembros de la familia, desplazable"
                    tabIndex={0}
                    className={`sx-c23-tablebox ${focusRing}`}
                  >
                    <table className="sx-c23-table" aria-label="Miembros agrupables de la familia">
                      <thead>
                        <tr>
                          <th scope="col">Incluir</th>
                          <th scope="col">Columna original</th>
                          <th scope="col">Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageCandidates.length === 0 ? (
                          <tr>
                            <td colSpan={3} className="sx-c23-empty">
                              No quedan candidatas sin decisión en esta familia.
                            </td>
                          </tr>
                        ) : (
                          pageCandidates.map((column) => {
                            const grouped = groupedIndices.includes(column.columnIndex);
                            return (
                              <tr key={column.columnIndex}>
                                <td>
                                  <input
                                    type="checkbox"
                                    checked={selected.has(column.columnIndex)}
                                    onChange={(event) =>
                                      toggleMember(column.columnIndex, event.target.checked)
                                    }
                                    aria-label={`Incluir ${column.header} en la clasificación conjunta`}
                                    className={focusRing}
                                  />
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    onClick={() => setSampleColumnIndex(column.columnIndex)}
                                    aria-label={`Ver muestra enmascarada de ${column.header}`}
                                    className={`sx-c23-name ${focusRing}`}
                                  >
                                    {column.header}
                                  </button>
                                </td>
                                <td className="sx-c23-quiet">
                                  {grouped ? "Clasificada por el grupo" : "Pendiente"}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="sx-c23-pager">
                    <span>
                      {activeFamily.candidates.length === 0
                        ? "Sin candidatas"
                        : `Columnas ${rangeFrom}–${rangeTo} de ${activeFamily.candidates.length} candidatas`}
                    </span>
                    <div className="sx-c23-page-actions">
                      <button
                        type="button"
                        disabled={safePage === 0}
                        onClick={() => {
                          setPage(Math.max(0, safePage - 1));
                          setSampleColumnIndex(null);
                        }}
                        className={`sx-c23-btn ${focusRing}`}
                      >
                        Anterior
                      </button>
                      <span className="sx-c23-page-label">
                        {safePage + 1} / {pageCount}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= pageCount - 1}
                        onClick={() => {
                          setPage(Math.min(pageCount - 1, safePage + 1));
                          setSampleColumnIndex(null);
                        }}
                        className={`sx-c23-btn ${focusRing}`}
                      >
                        Siguiente
                      </button>
                    </div>
                  </div>

                  {sampleColumn !== null && (
                    <div className="sx-c23-sample" aria-live="polite">
                      <strong>Muestra enmascarada · {sampleColumn.header}</strong>
                      <p className="sx-c23-quiet">
                        {maskedSampleTokens.length} celdas como máximo, siempre enmascaradas. El
                        contenido no se muestra, no se guarda y no sale de esta pantalla.
                      </p>
                      <ul className="sx-c23-sample-list" aria-label="Celdas enmascaradas">
                        {maskedSampleTokens.map((token, index) => (
                          <li key={index}>{token}</li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        onClick={() => setSampleColumnIndex(null)}
                        className={`sx-c23-btn ${focusRing}`}
                      >
                        Ocultar muestra
                      </button>
                    </div>
                  )}

                  <details className="sx-c23-exceptions">
                    <summary>
                      Columnas apartadas de la decisión conjunta ({activeFamily.excluded.length})
                    </summary>
                    <p>
                      No entran en «Seleccionar candidatas», aunque compartan prefijo. Primero
                      habría que resolver su riesgo o corregir el grupo.
                    </p>
                    {activeFamily.excluded.length > 0 && (
                      <ul>
                        {activeFamily.excluded.map((entry) => (
                          <li key={entry.column.columnIndex}>
                            <strong>{entry.column.header}</strong> ·{" "}
                            {groupExclusionLabel(entry.reason)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </details>

                  <div className="sx-c23-classify">
                    <h5>Una única clasificación para las columnas que hayas seleccionado</h5>
                    <p className="sx-c23-quiet">
                      Solo afecta a los miembros incluidos. Las excluidas y las restantes permanecen
                      pendientes.
                    </p>
                    <div className="sx-c23-fieldrow">
                      <div className="sx-c23-field">
                        <label htmlFor="sx-c23-class">
                          Clasificación que autorizas para este conjunto
                        </label>
                        <select
                          id="sx-c23-class"
                          value={bulkClass}
                          onChange={(event) =>
                            changeClass(event.target.value as StructuredBulkClass | "")
                          }
                          className={`sx-c23-select ${focusRing}`}
                        >
                          <option value="">Elegir clasificación…</option>
                          {BULK_CLASS_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <p className="sx-c23-effect" role="status">
                      {effectText}
                    </p>
                    <label className="sx-c23-ack">
                      <input
                        type="checkbox"
                        checked={acknowledged}
                        onChange={(event) => setAcknowledged(event.target.checked)}
                        className={focusRing}
                      />
                      <span>
                        He revisado la familia y sus excepciones. Confirmo que las columnas
                        seleccionadas comparten esta clasificación. Entiendo que esta clasificación
                        no demuestra anonimización.
                      </span>
                    </label>
                    <div className="sx-c23-actions">
                      <button
                        type="button"
                        disabled={confirmDisabled}
                        onClick={applyGroup}
                        className={`sx-c23-btn sx-c23-btn--primary ${focusRing}`}
                      >
                        Confirmar clasificación
                      </button>
                      <button
                        type="button"
                        disabled={!undoAvailable}
                        onClick={undoGroup}
                        className={`sx-c23-btn ${focusRing}`}
                      >
                        Deshacer última decisión del grupo
                      </button>
                    </div>
                    {feedback !== null && (
                      <p
                        role={feedback.tone === "error" ? "alert" : "status"}
                        className={`sx-c23-feedback sx-c23-feedback--${feedback.tone}`}
                      >
                        {feedback.message}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </article>
      </div>

      <div className="sx-c23-risk" role="status">
        <h4>Antes del resultado: dos comprobaciones diferentes</h4>
        <p>
          <strong>1. Decisiones y transformaciones:</strong> resolver la clase de cada columna y su
          tratamiento compatible con V4.
        </p>
        <p>
          <strong>2. Riesgo del conjunto:</strong> valorar fechas, combinaciones de
          cuasi-identificadores, valores poco frecuentes y contenido textual. Esa evaluación todavía
          no está implementada ni certificada.
        </p>
        <p>
          <strong>Resultado bloqueado.</strong> Una familia clasificada como sensible puede
          mantenerse para el estudio, pero eso no demuestra que el archivo resultante sea anónimo.
        </p>
      </div>
    </section>
  );
}
