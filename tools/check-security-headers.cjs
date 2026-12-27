const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const render = fs.readFileSync(path.join(root, "render.yaml"), "utf8");
const frontendStart = render.indexOf("    name: betpro-frontend");
const databaseStart = render.indexOf("\\ndatabases:", frontendStart);
assert.notEqual(frontendStart, -1, "Render frontend service must exist");
// BetPro usa PostgreSQL persistente configurado externamente: el blueprint no debe
// aprovisionar una base gratuita/efímera. Si se declara una sección databases, debe
// ser revisada explícitamente; no forma parte del manifiesto de producción actual.
assert.equal(databaseStart, -1, "Render blueprint must not provision an ephemeral database");
const frontendService = render.slice(frontendStart);
const cspMatch = frontendService.match(/name: Content-Security-Policy\s+value: "([^"]+)"/);
assert.ok(cspMatch, "Render frontend must send Content-Security-Policy");
const directives = new Map(
  cspMatch[1].split(";").map((part) => {
    const [name, ...values] = part.trim().split(/\s+/);
    return [name, values];
  }),
);

const expected = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "object-src": ["'none'"],
  "frame-ancestors": ["'none'"],
  "form-action": ["'self'"],
  "script-src": ["'self'"],
  "style-src": ["'self'"],
  "style-src-attr": ["'unsafe-inline'"],
  "img-src": ["'self'", "data:", "blob:", "https:"],
  "font-src": ["'self'", "data:"],
  "connect-src": ["'self'"],
  "worker-src": ["'self'", "blob:"],
  "frame-src": ["'none'"],
  "manifest-src": ["'self'"],
};

for (const [directive, values] of Object.entries(expected)) {
  assert.deepEqual(directives.get(directive), values, `Unexpected CSP directive: ${directive}`);
}
assert.ok(directives.has("upgrade-insecure-requests"));
assert.ok(!cspMatch[1].includes("'unsafe-eval'"), "CSP must not allow unsafe-eval");
assert.ok(!directives.get("script-src").includes("'unsafe-inline'"), "CSP must not allow inline scripts");

const indexHtml = fs.readFileSync(path.join(root, "artifacts/betpro/index.html"), "utf8");
assert.ok(!/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(indexHtml), "Frontend must not depend on third-party Google Fonts");
const viteConfig = fs.readFileSync(path.join(root, "artifacts/betpro/vite.config.ts"), "utf8");
assert.ok(!/allowedHosts\s*:\s*true/.test(viteConfig), "Vite must not disable host validation");
assert.ok(!viteConfig.includes("runtimeErrorOverlay"), "Development error overlay must not be bundled into the frontend config");

const apiSecurity = fs.readFileSync(path.join(root, "artifacts/api-server/src/lib/security.ts"), "utf8");
assert.ok(apiSecurity.includes("default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"));

function scanSource(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) scanSource(filePath);
    else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      const source = fs.readFileSync(filePath, "utf8");
      assert.ok(!/dangerouslySetInnerHTML|\.innerHTML\s*=/.test(source), `Unsafe HTML sink found in ${path.relative(root, filePath)}`);
    }
  }
}
scanSource(path.join(root, "artifacts/betpro/src"));

console.log("CSP, security headers, Vite host checks and frontend HTML sinks: OK");
