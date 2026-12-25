// Node-only PDF read-back. Resolve the same installed version as the parser,
// independent of the test runner's working directory or package hoisting.
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";

export const standardFontDataUrl =
  join(dirname(createRequire(__filename).resolve("pdfjs-dist/package.json")), "standard_fonts") +
  sep;
