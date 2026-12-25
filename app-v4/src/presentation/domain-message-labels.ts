/**
 * Presentation-only Spanish wording for user-facing domain failure/diagnostic
 * messages (Issue #90, REC-10).
 *
 * The domain modules (`input/extract`, `engine/input-limits`, `structured/*`)
 * stay the single authority for WHICH failure applies and for every fact it
 * carries; this helper only maps their exact end-user sentences to professional
 * Spanish at the rendering boundary (handoff: "prefer string replacement at
 * rendering boundary when downstream domain reason/code messages are English;
 * do not alter domain-derived branching"). No failure semantics are re-derived
 * here and no domain module is touched.
 *
 * Structural facts such as sheet names, row numbers and character counts are
 * preserved. File names and raw parser causes are omitted from diagnostics.
 * An unrecognized sentence is
 * returned unchanged, so a future or technical domain message can never be
 * silently swallowed by this mapping.
 */
/**
 * RC-B 01 (F-002): the one Spanish remedy for an unauthorized text encoding.
 * Shared by the TXT start surface (`App.tsx`) and the CSV/structured surface.
 */
export const ENCODING_REFUSAL_ES =
  "Para poder leerlo, guarda el archivo como «UTF-8» en tu equipo (o como «UTF-16» con marca de orden de bytes) y vuelve a cargarlo. No se ha convertido ni sustituido ningún carácter.";

/**
 * Exact English sentences of the shared decoder (`input/text-decoder.ts`). They
 * are matched verbatim: the decoder owns the facts (which encoding failed and
 * why), this module owns only the Spanish wording.
 */
const UTF32_REFUSAL_EN =
  "The text file is encoded as UTF-32, which this build does not support. Save it as UTF-8 (or as UTF-16 with a byte-order mark) and try again.";
const INVALID_ENCODING_REFUSAL_EN =
  "The text file is not valid UTF-8 or valid UTF-16 with a byte-order mark; it may have been saved in a legacy encoding such as CP1252. Save it as UTF-8 and try again.";
const NUL_REFUSAL_EN =
  "The text file contains NUL bytes without a byte-order mark, so its encoding is ambiguous (probably UTF-16). Save it as UTF-8 or as UTF-16 with a byte-order mark and try again.";
const REPLACEMENT_CHAR_REFUSAL_EN =
  "The text file contains the Unicode replacement character (U+FFFD), so its decoding is uncertain and characters may have been lost. Save it as UTF-8 and try again.";

/**
 * Exact English sentence of an invalid worksheet range
 * (`structured/excel.ts`, RC-B 01 F-003). Matched verbatim; the adapter owns
 * the facts.
 */
const INVALID_WORKSHEET_RANGE_EN =
  "The selected Excel sheet declares an invalid used range: its coordinates must be whole, non-negative and ordered inside the Excel limits of 1048576 rows × 16384 columns. The sheet is refused instead of being read partially. Re-export the sheet or correct its used range.";

export function localizeDomainErrorMessage(message: string): string {
  if (
    message ===
    "Processing did not complete and its outcome could not be established. Retry, or split the input into smaller parts and try again."
  ) {
    return "No se pudo completar el procesamiento local. Comprueba que los recursos de la aplicación estén disponibles y vuelve a intentarlo; si el problema persiste, divide el documento en partes más pequeñas.";
  }
  // ── Pasted text (input/extract) ────────────────────────────────────────
  if (message === "Pasted text is empty; provide text before creating a job.") {
    return "El texto pegado está vacío; escribe o pega texto antes de crear el trabajo.";
  }

  // ── TXT (input/extract) ────────────────────────────────────────────────
  let match = /^The TXT file(?: "[\s\S]*")? could not be read\.$/.exec(message);
  if (match) return `No se pudo leer el archivo TXT.`;
  match = /^The TXT file(?: "[\s\S]*")? is empty; provide a file with content\.$/.exec(message);
  if (match) return `El archivo TXT está vacío; usa un archivo con contenido.`;

  // ── DOCX (input/extract) ───────────────────────────────────────────────
  match = /^The DOCX file(?: "[\s\S]*")? could not be read\.$/.exec(message);
  if (match) return `No se pudo leer el archivo DOCX.`;
  match = /^The DOCX file(?: "[\s\S]*")? contains no extractable text\.$/.exec(message);
  if (match) return `El archivo DOCX no contiene texto extraíble.`;
  match =
    /^The DOCX file(?: "[\s\S]*")? could not be parsed; it may be corrupt or not a valid DOCX document\.$/.exec(
      message
    );
  if (match) {
    return `No se pudo interpretar el archivo DOCX; puede estar dañado o no ser un documento DOCX válido.`;
  }

  // ── PDF (input/extract) ────────────────────────────────────────────────
  match = /^The PDF file(?: "[\s\S]*")? could not be read\.$/.exec(message);
  if (match) return `No se pudo leer el archivo PDF.`;
  if (
    message === "The PDF contains no extractable text; it is likely a scan or has no text layer."
  ) {
    return "El PDF no contiene texto extraíble: probablemente sea un escaneo o no tenga capa de texto.";
  }
  match =
    /^The PDF file(?: "[\s\S]*")? could not be parsed; it may be corrupt or not a valid PDF document\.$/.exec(
      message
    );
  if (match) {
    return `No se pudo interpretar el archivo PDF; puede estar dañado o no ser un documento PDF válido.`;
  }
  // RC-B 01 (F-001): a partially covered PDF is refused, never a partial
  // success. The page numbers are structural facts and are preserved.
  match =
    /^The PDF has extractable text, but (page(?:s)? [\d, ]+) (contains|contain) visual content that cannot be verified \((?:an image or image mask|images, drawings(?:, ambiguous symbols)? or annotations)\)\. Part of the document may hold clinical content outside the text layer\. Use the original document with a complete text layer, or convert it to text locally before creating a job\.$/.exec(
      message
    );
  if (match) {
    return `El PDF combina texto extraíble con contenido visual que no se puede verificar en ${match[1].replace(/^pages/, "las páginas").replace(/^page/, "la página")}: puede haber información clínica fuera de la capa de texto${message.includes("ambiguous symbols") ? " o símbolos que se lean como números" : ""}. Usa el original con una capa de texto completa o conviértelo a texto en tu equipo antes de crear el trabajo.`;
  }

  // ── Shared text-decoding authority (input/text-decoder, RC-B 01 F-002) ──
  // The remedy is always local and states the exact supported encodings; the
  // decoder never guessed an encoding, so the copy never claims one was found.
  if (message === UTF32_REFUSAL_EN) {
    return (
      "El archivo está codificado en UTF-32, que esta versión no admite. " + ENCODING_REFUSAL_ES
    );
  }
  if (message === INVALID_ENCODING_REFUSAL_EN) {
    return `El archivo no usa una codificación de texto admitida. ${ENCODING_REFUSAL_ES}`;
  }
  if (message === NUL_REFUSAL_EN) {
    return `El archivo parece estar en UTF-16 sin marca de orden de bytes, así que su codificación es ambigua. ${ENCODING_REFUSAL_ES}`;
  }
  if (message === REPLACEMENT_CHAR_REFUSAL_EN) {
    return `El archivo contiene caracteres de sustitución (U+FFFD), así que la lectura es dudosa y puede haber caracteres perdidos. ${ENCODING_REFUSAL_ES}`;
  }

  if (message === "The file has no extension; supported types: TXT, PDF, DOCX.") {
    return "El archivo no tiene extensión; formatos admitidos: TXT, PDF, DOCX.";
  }
  if (message === "The file has an unsupported type; supported types: TXT, PDF, DOCX.") {
    return "El archivo tiene un tipo no admitido; formatos admitidos: TXT, PDF, DOCX.";
  }
  if (message === "The file is not a supported structured type (CSV, XLS, XLSX).") {
    return "El archivo no es un tipo estructurado admitido (CSV, XLS, XLSX).";
  }

  // ── Unsupported formats (input/extract) ────────────────────────────────
  if (
    message ===
    'Legacy Word ".doc" files are not supported; convert the document to DOCX or TXT and try again. Supported types: TXT, PDF, DOCX.'
  ) {
    return 'Los archivos heredados de Word ".doc" no son compatibles; convierte el documento a DOCX o TXT e inténtalo de nuevo. Formatos admitidos: TXT, PDF, DOCX.';
  }
  match =
    /^The file "(.*)" has an unsupported type "(.*)"; supported types: TXT, PDF, DOCX\.$/.exec(
      message
    );
  if (match) {
    return "El archivo tiene un tipo no admitido; formatos admitidos: TXT, PDF, DOCX.";
  }

  // ── Supported-size authority (engine/input-limits) ─────────────────────
  match =
    /^Input text is (\d+) characters; this build supports up to (\d+) characters per document\. Split the text into parts of at most (\d+) characters and process each part as its own job\.$/.exec(
      message
    );
  if (match) {
    return `El texto de entrada tiene ${match[1]} caracteres; esta versión admite hasta ${match[2]} caracteres por documento. Divide el texto en partes de como máximo ${match[3]} caracteres y procesa cada parte como su propio trabajo.`;
  }

  // ── Structured intake (structured/intake) ──────────────────────────────
  match = /^The structured file(?: "[\s\S]*")? could not be read\.$/.exec(message);
  if (match) return `No se pudo leer el archivo estructurado.`;
  match = /^The Excel reader could not be loaded: (.*)$/.exec(message);
  if (match)
    return "No se pudo cargar el lector de Excel. Comprueba que los recursos de la aplicación estén disponibles y vuelve a intentarlo.";
  if (message === "The Excel reader could not be loaded.") {
    return "No se pudo cargar el lector de Excel.";
  }
  match = /^The file "(.*)" is not a supported structured type \(CSV, XLS, XLSX\)\.$/.exec(message);
  if (match) return "El archivo no es un tipo estructurado admitido (CSV, XLS, XLSX).";

  // ── CSV parsing (structured/csv) ───────────────────────────────────────
  if (message === "The CSV input is empty.") return "La entrada CSV está vacía.";
  if (message === "The CSV input contains no data records.") {
    return "La entrada CSV no contiene registros de datos.";
  }
  if (message === "The CSV input ends inside an unterminated quoted field.") {
    return "La entrada CSV termina dentro de un campo entrecomillado sin cerrar.";
  }
  if (
    message === "The CSV separator is ambiguous; check the header and choose an unambiguous file."
  ) {
    return "No se puede identificar con seguridad el separador del CSV. Revisa la fila de encabezados y utiliza un archivo sin ambigüedad.";
  }
  if (message === "The CSV contains malformed quoted fields.") {
    return "El CSV contiene campos entrecomillados incorrectos. Corrige el archivo antes de continuar.";
  }
  if (message === "A CSV row has more columns than the header.") {
    return "Una fila del CSV contiene más columnas que la cabecera. Corrige el archivo antes de continuar.";
  }

  // ── Workbook parsing (structured/excel, structured/header-row) ─────────
  if (message === "The Excel file contains no sheets.") {
    return "El archivo de Excel no contiene hojas.";
  }
  if (message === "No Excel sheet was selected: an explicit sheet is required.") {
    return "No se seleccionó ninguna hoja de Excel: se requiere una hoja explícita.";
  }
  match = /^Sheet "(.*)" does not exist in this Excel file\. Available sheets: (.*)\.$/.exec(
    message
  );
  if (match) {
    return `La hoja "${match[1]}" no existe en este archivo de Excel. Hojas disponibles: ${match[2]}.`;
  }
  match =
    /^The worksheet "(.*)" has no clear header row in the first (\d+) rows\. Choose the header row explicitly\.$/.exec(
      message
    );
  if (match) {
    return `La hoja "${match[1]}" no tiene una fila de encabezado clara en las primeras ${match[2]} filas. Elige la fila de encabezado explícitamente.`;
  }
  match =
    /^The worksheet "(.*)" has several rows that look like headers \((.*)\)\. Choose the header row explicitly; the first row is never assumed\.$/.exec(
      message
    );
  if (match) {
    const rows = match[2].replace(/row (\d+)/g, "fila $1");
    return `La hoja "${match[1]}" tiene varias filas que parecen encabezados (${rows}). Elige la fila de encabezado explícitamente; nunca se presupone la primera fila.`;
  }
  if (message === "No header rows are available for explicit selection in this worksheet.") {
    return "No hay filas de encabezado disponibles para selección explícita en esta hoja.";
  }
  match =
    /^The selected header row is invalid: choose one of the inspected rows 1 to (\d+)\.$/.exec(
      message
    );
  if (match) {
    return `La fila de encabezado seleccionada no es válida: elige una de las filas inspeccionadas de la 1 a la ${match[1]}.`;
  }

  // Formula provenance and workbook epoch errors contain no clinical values.
  match =
    /^Cell ([A-Z]+[0-9]+) contains a formula with an unverified result\. Verify the calculation locally and import a values-only copy of the sheet\.$/.exec(
      message
    );
  if (match) {
    return `La celda ${match[1]} contiene una fórmula cuyo resultado no se ha verificado. Comprueba el cálculo en tu equipo y carga una copia de la hoja con valores, sin fórmulas.`;
  }
  if (message === "The Excel workbook declares an unrecognized date system.") {
    return "El archivo de Excel declara un sistema de fechas no reconocido. Comprueba su configuración y vuelve a guardar una copia.";
  }

  // ── Worksheet range budget (engine/input-limits, structured/excel) ────
  // RC-B 01 (F-003): the refusal states the measured and supported amounts in
  // plain digits and never claims a partial table was produced.
  match =
    /^The selected worksheet declares (\d+) cells \((\d+) rows × (\d+) columns\); this build supports at most (\d+) cells per sheet\. Select a smaller range or split the table into parts\.$/.exec(
      message
    );
  if (match) {
    return `La hoja seleccionada declara ${match[1]} celdas (${match[2]} filas × ${match[3]} columnas); esta versión admite como máximo ${match[4]} celdas por hoja. Selecciona un rango más pequeño o divide la tabla en partes.`;
  }
  if (message === INVALID_WORKSHEET_RANGE_EN) {
    return "La hoja de Excel declara un rango usado no válido: las coordenadas deben ser números enteros, no negativos y estar ordenadas dentro de los límites de Excel. Se rechaza la hoja en lugar de leerla parcialmente. Vuelve a exportar la hoja o corrige su rango usado.";
  }

  // ── Governed SheetJS loader (structured/xlsx-loader) ───────────────────
  if (message === "SheetJS was loaded but window.XLSX is unavailable.") {
    return "Se cargó SheetJS, pero window.XLSX no está disponible.";
  }
  match = /^SheetJS could not be loaded from (.*)\.$/.exec(message);
  if (match) return `No se pudo cargar SheetJS desde ${match[1]}.`;

  return message;
}
