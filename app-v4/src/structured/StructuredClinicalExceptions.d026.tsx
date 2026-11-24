import { useMemo, useState, type ReactElement } from "react";

import {
  deriveExceptionInventory,
  type ExceptionCategory,
  type ExceptionProposal,
} from "./exception-inventory.d026";
import type { StructuredConfiguration } from "./configuration";

const PAGE_SIZE = 50;

const CATEGORY_LABELS: Readonly<Record<ExceptionCategory, string>> = {
  "patient-id": "Identificador de paciente",
  "patient-name": "Nombre de paciente",
  "direct-contact": "Dato de contacto directo",
  professional: "Profesional sanitario",
  center: "Centro sanitario",
  locality: "Localidad",
  age: "Edad · revisar propuesta",
  "birth-date": "Fecha de nacimiento · revisar",
  "care-date": "Fecha asistencial",
  "free-text": "Texto libre · revisar",
  uncertain: "Detección dudosa · revisar",
  "no-signal": "Sin señales detectadas",
};

const PROPOSAL_LABELS: Readonly<Record<ExceptionProposal, string>> = {
  pseudonymize: "Propuesta: seudonimizar",
  remove: "Propuesta: eliminar",
  "preserve-proposed": "Propuesta: conservar, pendiente de comprobación",
  review: "Propuesta: revisar",
};

const REVIEW_REASON_LABELS: Readonly<Record<string, string>> = {
  "header-blank": "La columna no tiene nombre.",
  "header-duplicate": "El nombre de columna está repetido.",
  "header-conflict": "El nombre contiene señales de distintas categorías.",
  "header-date-role-unresolved": "No se ha podido determinar qué representa la fecha.",
  "content-in-unrecognised-column":
    "El contenido tiene señales de identificación no explicadas por el nombre.",
  "content-unlabelled-date": "Hay fechas cuyo significado no está determinado.",
  "mixed-value-types": "La columna mezcla distintos tipos de datos.",
  "no-values-to-support-header": "No hay valores suficientes para confirmar la categoría.",
  "incompatible-value-type": "El tipo de dato no concuerda con la categoría detectada.",
  "content-signal-incompatible-with-header":
    "El contenido y el nombre sugieren categorías distintas.",
  "content-signal-in-clinical-column": "Hay posibles identificadores en una columna clínica.",
  "coverage-incomplete": "La comprobación del contenido no se ha completado.",
  "text-needs-review": "El texto libre requiere revisión de su contenido.",
};

type Props = {
  readonly configuration: StructuredConfiguration;
  readonly identityPanel?: ReactElement;
  readonly configurationSummary?: ReactElement;
};

export function StructuredClinicalExceptions({
  configuration,
  identityPanel,
  configurationSummary,
}: Props): ReactElement {
  const inventory = useMemo(() => deriveExceptionInventory(configuration), [configuration]);
  const [manual, setManual] = useState<ReadonlySet<number>>(() => new Set());
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [acknowledged, setAcknowledged] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const [previousConfiguration, setPreviousConfiguration] = useState(configuration);
  // Reset before the next committed render: never carry a confirmation or a
  // selection from a different configuration into the new one.
  if (previousConfiguration !== configuration) {
    setPreviousConfiguration(configuration);
    setManual(new Set());
    setAcknowledged(false);
    setQuery("");
    setShowAll(false);
    setPage(0);
  }

  const manualColumns = inventory.columns.filter((column) => manual.has(column.columnIndex));
  const detections = inventory.columns.filter(
    (column) => column.requiresAttention && !manual.has(column.columnIndex)
  );
  const remaining = inventory.columns.filter(
    (column) => !column.requiresAttention && !manual.has(column.columnIndex)
  );
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matches = remaining.filter((column) =>
    (configuration.grid.headers[column.columnIndex] ?? "(columna sin nombre)")
      .toLocaleLowerCase()
      .includes(normalizedQuery)
  );
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleMatches = matches.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  const add = (index: number): void => {
    setManual((current) => new Set(current).add(index));
    setAcknowledged(false);
  };
  const undo = (index: number): void => {
    setManual((current) => {
      const next = new Set(current);
      next.delete(index);
      return next;
    });
    setAcknowledged(false);
  };
  const header = (index: number): string =>
    configuration.grid.headers[index] || "(columna sin nombre)";

  return (
    <div className="sx-c22-workspace mt-3">
      <section
        className="sx-c22-stats mt-3 grid gap-2 sm:grid-cols-3"
        aria-label="Resumen del análisis"
      >
        <div className="sx-c22-stat">
          <p className="sx-c22-stat-number">{inventory.columns.length}</p>
          <p className="sx-c22-stat-desc">Columnas analizadas</p>
        </div>
        <div className="sx-c22-stat">
          <p className="sx-c22-stat-number">{detections.length + manualColumns.length}</p>
          <p className="sx-c22-stat-desc">Campos con tratamiento o revisión</p>
        </div>
        <div className="sx-c22-stat">
          <p className="sx-c22-stat-number">{remaining.length}</p>
          <p className="sx-c22-stat-desc">Sin señales detectadas</p>
        </div>
      </section>

      {configurationSummary}
      {identityPanel}

      <section
        className="sx-c22-table-panel min-w-0 rounded border border-primary bg-surface-light px-3 py-2"
        aria-label="Campos detectados"
      >
        <h2 className="sx-c22-section-title font-display text-base font-bold text-primary-dark">
          Revisa solo lo que necesita atención
        </h2>
        {!inventory.coverage.complete && (
          <p role="status">
            Cobertura incompleta: no se han podido revisar todas las celdas; las columnas no
            verificadas requieren revisión.
          </p>
        )}
        {detections.map((column) => (
          <div key={column.columnIndex} className="border-t border-primary py-2">
            <strong>{header(column.columnIndex)}</strong>
            <p>{CATEGORY_LABELS[column.category]}</p>
            <p>{PROPOSAL_LABELS[column.proposal]}</p>
            {(column.category === "uncertain" || column.category === "free-text") && (
              <p className="text-xs text-neutral-800">
                {column.reasons
                  .map((reason) => REVIEW_REASON_LABELS[reason])
                  .filter(Boolean)
                  .join(" ") || "La detección requiere una comprobación adicional."}
              </p>
            )}
          </div>
        ))}
        {manualColumns.map((column) => (
          <div key={`manual-${column.columnIndex}`} className="border-t border-primary py-2">
            <strong>{header(column.columnIndex)}</strong>
            <p>Excepción añadida manualmente · requiere revisión</p>
            <p>Propuesta: revisar</p>
            <button
              type="button"
              aria-label={`Deshacer ${header(column.columnIndex)}`}
              onClick={() => undo(column.columnIndex)}
            >
              Deshacer
            </button>
          </div>
        ))}
      </section>

      <section
        className="sx-c22-table-panel mt-3 min-w-0 rounded border border-primary bg-surface-light px-3 py-2"
        aria-label="Completar la detección"
      >
        <h2 className="sx-c22-section-title font-display text-base font-bold text-primary-dark">
          ¿Falta algún campo que pueda identificar al paciente?
        </h2>
        <p>
          Puedes buscar entre las columnas sin señales detectadas y añadir las que necesiten
          protección.
        </p>
        <label className="sr-only" htmlFor="d026-exception-search">
          Buscar otras columnas
        </label>
        <input
          id="d026-exception-search"
          className="sx-c22-search min-w-0 rounded border border-primary bg-white px-2 py-1 text-sm"
          type="search"
          aria-label="Buscar otras columnas"
          placeholder="Buscar columna…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(0);
            if (event.target.value.trim() !== "") setShowAll(true);
          }}
        />
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((visible) => !visible)}
          className="mt-2"
        >
          {showAll ? "Cerrar listado" : "Consultar todas"}
        </button>
        {showAll && (
          <div>
            {visibleMatches.map((column) => (
              <div
                key={column.columnIndex}
                className="flex items-center justify-between gap-2 border-t border-primary py-2"
              >
                <span>{header(column.columnIndex)}</span>
                <button
                  type="button"
                  aria-label={`Añadir ${header(column.columnIndex)}`}
                  onClick={() => add(column.columnIndex)}
                >
                  Añadir {header(column.columnIndex)}
                </button>
              </div>
            ))}
          </div>
        )}
        {showAll && (
          <div className="mt-2 flex items-center justify-between gap-2">
            <span aria-live="polite">
              {matches.length === 0
                ? "Sin columnas coincidentes"
                : `Página ${currentPage + 1} de ${pageCount}`}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                aria-label="Página anterior"
                disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
              >
                Anterior
              </button>
              <button
                type="button"
                aria-label="Página siguiente"
                disabled={currentPage + 1 >= pageCount}
                onClick={() => setPage(currentPage + 1)}
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
        <label className="mt-3 flex items-start gap-2">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          <span>He revisado las detecciones y he señalado los campos adicionales que conozco.</span>
        </label>
        <p>
          Confirmar no demuestra que el archivo sea anónimo ni permite saltar la comprobación de
          privacidad.
        </p>
        <p>La revisión es orientativa y no equivale a una garantía de seguridad.</p>
      </section>
    </div>
  );
}
