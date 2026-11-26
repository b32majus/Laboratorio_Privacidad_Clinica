import crypto from "crypto";
import fs from "fs";
import path from "path";

const repoRoot = process.cwd();

function parseArgs(argv) {
  let manifestPath = path.join("scripts", "ci", "vendor-manifest.json");
  for (const arg of argv) {
    if (arg.startsWith("--manifest=")) {
      manifestPath = arg.slice("--manifest=".length);
    }
  }
  return manifestPath;
}

function sha256File(absolutePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(absolutePath)).digest("hex");
}

function getAllFiles(dir) {
  const output = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      output.push(...getAllFiles(absolute));
    } else {
      output.push(absolute);
    }
  }
  return output;
}

function fail(violations) {
  console.error("Violaciones de integridad del vendor manifest:");
  for (const violation of violations) {
    console.error("- " + violation);
  }
  process.exit(1);
}

const manifestRelPath = parseArgs(process.argv.slice(2));
const manifestAbsPath = path.resolve(repoRoot, manifestRelPath);

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestAbsPath, "utf8"));
} catch (error) {
  fail(["manifest JSON malformado o ilegible en " + manifestRelPath + " (" + error.message + ")"]);
}

if (!Array.isArray(manifest)) {
  fail(["manifest debe ser un array JSON en " + manifestRelPath]);
}

const violations = [];
const manifestPaths = new Set();
const checkDist = process.argv.includes("--dist");
const requiredRuntime = ["pdf.min.js", "pdf.worker.min.js", "xlsx.full.min.js"];


for (const [index, entry] of manifest.entries()) {
  if (typeof entry !== "object" || entry === null) {
    violations.push("entrada #" + index + ": no es un objeto");
    continue;
  }

  if (typeof entry.path !== "string" || entry.path.length === 0) {
    violations.push("entrada #" + index + ": falta 'path'");
    continue;
  }

  const normalizedPath = path.normalize(entry.path);
  if (path.isAbsolute(entry.path) || normalizedPath.startsWith(".." + path.sep) || normalizedPath !== entry.path || manifestPaths.has(normalizedPath)) {
    violations.push("ruta de manifest duplicada o no válida: " + entry.path);
    continue;
  }
  manifestPaths.add(normalizedPath);

  const fileAbsPath = path.resolve(repoRoot, entry.path);
  if (!fs.existsSync(fileAbsPath) || !fs.statSync(fileAbsPath).isFile()) {
    violations.push(entry.path + ": el fichero no existe en el repositorio");
    continue;
  }

  if (typeof entry.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
    violations.push(entry.path + ": 'sha256' no es un hash SHA-256 hexadecimal valido");
    continue;
  }

  const actualHash = sha256File(fileAbsPath);
  if (actualHash !== entry.sha256) {
    violations.push(
      entry.path +
        ": sha256 no coincide (manifest " +
        entry.sha256 +
        ", actual " +
        actualHash +
        ")"
    );
  }

  if (typeof entry.version !== "string" || entry.version.length === 0) {
    violations.push(entry.path + ": falta 'version'");
  }
  if (typeof entry.upstream !== "string" || entry.upstream.length === 0) {
    violations.push(entry.path + ": falta 'upstream'");
  }

  // Byte-identical copy entries (T06 #10): the asset must be a verbatim copy
  // of another governed file, proven by hash equality at scan time.
  if (entry.copyOf !== undefined) {
    if (typeof entry.copyOf !== "string" || entry.copyOf.length === 0) {
      violations.push(entry.path + ": 'copyOf' debe ser la ruta del fichero gobernado del que es copia");
    } else {
      const sourceAbsPath = path.resolve(repoRoot, entry.copyOf);
      if (!fs.existsSync(sourceAbsPath) || !fs.statSync(sourceAbsPath).isFile()) {
        violations.push(
          entry.path + ": 'copyOf' apunta a un fichero inexistente (" + entry.copyOf + ")"
        );
      } else {
        const sourceHash = sha256File(sourceAbsPath);
        if (sourceHash !== actualHash) {
          violations.push(
            entry.path +
              ": no es byte-idéntico a su 'copyOf' " +
              entry.copyOf +
              " (copia " +
              actualHash +
              ", origen " +
              sourceHash +
              ")"
          );
        }
      }
    }
  }
}

for (const vendoredDir of ["lib", "fonts", "app-v4/public/vendor"]) {
  const dirAbsPath = path.join(repoRoot, vendoredDir);
  if (!fs.existsSync(dirAbsPath)) continue;
  const files = getAllFiles(dirAbsPath).map((f) => path.normalize(path.relative(repoRoot, f)));
  for (const filePath of files) {
    if (!manifestPaths.has(filePath)) {
      violations.push(filePath + ": fichero vendido sin entrada en el manifest");
    }
  }
}

for (const name of requiredRuntime) {
  const source = "app-v4/public/vendor/" + name;
  const entry = manifest.find(item => item?.path === source);
  if (!entry) {
    violations.push(source + ": componente obligatorio ausente del manifest");
    continue;
  }
  if (checkDist) {
    const target = path.join(repoRoot, "dist", "vendor", name);
    if (!fs.existsSync(target) || !fs.lstatSync(target).isFile() || sha256File(target) !== entry.sha256) {
      violations.push("dist/vendor/" + name + ": componente obligatorio ausente, no regular o hash incorrecto");
    }
  }
}
if (checkDist) {
  const index = path.join(repoRoot, "dist", "index.html");
  if (!fs.existsSync(index) || !fs.readFileSync(index,"utf8").includes('<div id="root">')) {
    violations.push("dist/index.html: falta la entrada V4 canónica");
  }
  const vendor = path.join(repoRoot,"dist","vendor");
  if (fs.existsSync(vendor)) for (const name of fs.readdirSync(vendor)) {
    if (!manifestPaths.has("app-v4/public/vendor/" + name)) violations.push("dist/vendor/" + name + ": recurso no gobernado");
  }
}
if (violations.length > 0) {
  fail(violations);
}

console.log(
  "OK: vendor manifest verificado (" +
    manifest.length +
    " entradas, hashes y cobertura de lib/, fonts/ y app-v4/public/vendor/ correctos)."
);
