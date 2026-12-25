// F-026 / F-012: read-only release verification against frozen local dist.
// Unlike a status-only probe this rejects an SPA HTML fallback for any real
// asset, mismatched bytes, redirects and unexpected MIME. No clinical input.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../../", import.meta.url));
const mime = {
  ".js": /^(?:text|application)\/javascript(?:;|$)/i,
  ".mjs": /^(?:text|application)\/javascript(?:;|$)/i,
  ".css": /^text\/css(?:;|$)/i,
  ".html": /^text\/html(?:;|$)/i,
  ".woff2": /^(?:font\/woff2|application\/font-woff2)(?:;|$)/i,
  ".woff": /^(?:font\/woff|application\/font-woff)(?:;|$)/i,
  ".svg": /^image\/svg\+xml(?:;|$)/i,
  ".png": /^image\/png(?:;|$)/i,
  ".ico": /^image\/(?:x-icon|vnd.microsoft.icon)(?:;|$)/i,
  ".json": /^application\/json(?:;|$)/i,
  ".txt": /^text\/plain(?:;|$)/i,
  ".md": /^(?:text\/(?:plain|markdown)|application\/octet-stream)(?:;|$)/i,
};
function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
function inventory(dir, relative = "") {
  return fs.readdirSync(path.join(dir, relative), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((item) => {
      const name = path.posix.join(relative, item.name);
      if (item.isDirectory()) return inventory(dir, name);
      if (!item.isFile()) throw Error("Nonregular release artifact: " + name);
      const bytes = fs.readFileSync(path.join(dir, name));
      return [{ name, size: bytes.length, sha256: hash(bytes) }];
    });
}
async function verify(origin, items) {
  const base = new URL(origin);
  if (!["https:", "http:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw Error("Provide an explicit origin, not a path");
  const checks = [];
  for (const item of items) {
    const url = new URL("/" + item.name.split("/").map(encodeURIComponent).join("/"), base);
    const result = { ...item, ok: false };
    try {
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000) });
      result.status = response.status;
      result.mime = response.headers.get("content-type") ?? "";
      const expected = mime[path.extname(item.name)];
      if (!expected) throw Error("MIME policy missing");
      if (response.status !== 200 || !expected.test(result.mime)) {
        await response.body?.cancel();
        throw Error("Unexpected HTTP status or MIME; possible missing asset / SPA fallback");
      }
      const reader = response.body.getReader();
      const digest = createHash("sha256");
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > item.size) throw Error("Response exceeds expected artifact size");
          digest.update(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (size !== item.size || digest.digest("hex") !== item.sha256) throw Error("Artifact bytes differ from local candidate");
      result.ok = true;
    } catch (error) {
      result.error = error.message;
    }
    checks.push(result);
  }
  return { origin: base.origin, files: checks.length, passed: checks.filter(x => x.ok).length, failed: checks.filter(x => !x.ok).length, checks };
}
async function selfTest() {
  const good = Buffer.from("export const ok=1;");
  const items = ["good.js", "missing.js", "wrong.js", "redirect.js"].map(name => ({name,size:good.length,sha256:hash(good)}));
  const server = http.createServer((req,res) => {
    if (req.url === "/good.js") res.writeHead(200,{"content-type":"text/javascript"}).end(good);
    else if (req.url === "/missing.js") res.writeHead(200,{"content-type":"text/html"}).end("<div id=\"root\">");
    else if (req.url === "/redirect.js") res.writeHead(302,{location:"/good.js"}).end();
    else res.writeHead(200,{"content-type":"text/javascript"}).end("export const ok=0;");
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  try {
    const r=await verify("http://127.0.0.1:"+server.address().port,items);
    assert.deepEqual(r.checks.map(x=>x.ok),[true,false,false,false]);
    console.log("F-026 selftest 4/4: valid asset, HTML fallback, wrong bytes, redirect");
  } finally { server.close(); }
}
if (process.argv.includes("--self-test")) await selfTest();
else {
  const base=process.argv.find(x=>x.startsWith("--base-url="))?.slice(11);
  if (!base) throw Error("--base-url=<explicit origin> required");
  const items=inventory(path.join(root,"dist"));
  if (!items.some(x=>x.name==="index.html") || !items.some(x=>x.name.startsWith("assets/"))) throw Error("Build missing");
  const r=await verify(base,items);
  console.log(JSON.stringify(r,null,2));
  process.exitCode=r.failed ? 1 : 0;
}
