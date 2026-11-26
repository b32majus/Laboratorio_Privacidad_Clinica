import {readFileSync} from "node:fs";
const expected=readFileSync(new URL("../../.nvmrc",import.meta.url),"utf8").trim();
if(process.versions.node!==expected) {
  console.error("Node version mismatch: expected "+expected+", got "+process.versions.node);
  process.exit(1);
}
console.log("Node version verified: "+expected);
