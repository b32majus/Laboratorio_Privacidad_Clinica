/** Conservative initial file envelope from the ratified P1 test contract.
 * Independent from UTF-16 and cell counts. This is an input admission guard,
 * NOT a guarantee of bounded memory inside third-party parsers.
 */
export const MAX_PARSER_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
export type ParserBudgetFailure = {
  readonly code: "input-too-large";
  readonly message: string;
};
export function fileBudgetFailure(size: number | undefined): ParserBudgetFailure | null {
  if (size === undefined) return null; // file-like test doubles; verify actual bytes after read
  if (Number.isSafeInteger(size) && size >= 0 && size <= MAX_PARSER_FILE_BYTES) return null;
  return {
    code: "input-too-large",
    message:
      "El archivo supera el límite de lectura segura de 10 MiB o su tamaño no es válido. Divide o vuelve a guardar el archivo en tu equipo.",
  };
}
export function pdfPageBudgetFailure(pages: number): ParserBudgetFailure | null {
  if (Number.isSafeInteger(pages) && pages > 0 && pages <= MAX_PDF_PAGES) return null;
  return {
    code: "input-too-large",
    message:
      "El PDF supera el límite inicial de 100 páginas o declara un número de páginas no válido. Divide o vuelve a guardar el documento en tu equipo.",
  };
}
