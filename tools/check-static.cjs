/**
 * Verificación estática rápida (sin node_modules): detecta nombres sin declarar/importar, importaciones
 * relativas o del workspace que apuntan a algo que no existe, y rutas de la API que desaparecieron.
 * No sustituye a `pnpm typecheck`, pero atrapa los errores más comunes al editar a mano.
 * Uso: node tools/check-static.cjs            (requiere `typescript`, ya presente en el repo)
 *      node tools/check-static.cjs --update-routes   (regenera la línea base de rutas tras quitar una a propósito)
 */
const ts = require("typescript");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "generated", "mockup-sandbox", ".agents"]);
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) files.push(full);
  }
})(root);

const ALIASES = {
  "@workspace/db": "lib/db/src/index.ts",
  "@workspace/api-client-react": "lib/api-client-react/src/index.ts",
  "@workspace/api-zod": "lib/api-zod/src/index.ts",
};
const betproSrc = path.join(root, "artifacts/betpro/src");

function resolveFile(base) {
  for (const candidate of [base, base + ".ts", base + ".tsx", path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const exportCache = new Map();
function exportsOf(file, seen = new Set()) {
  if (exportCache.has(file)) return exportCache.get(file);
  if (seen.has(file)) return new Set();
  seen.add(file);
  const names = new Set();
  const src = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  for (const node of src.statements) {
    const mods = node.modifiers ? node.modifiers.map(m => m.kind) : [];
    const exported = mods.includes(ts.SyntaxKind.ExportKeyword);
    if (ts.isExportDeclaration(node)) {
      if (node.exportClause && ts.isNamedExports(node.exportClause)) node.exportClause.elements.forEach(e => names.add(e.name.text));
      else if (node.moduleSpecifier) {
        const target = resolveSpecifier(file, node.moduleSpecifier.text);
        if (target) exportsOf(target, seen).forEach(n => names.add(n));
        else names.add("*unresolved*");
      }
    } else if (ts.isExportAssignment(node)) names.add("default");
    else if (exported) {
      if (mods.includes(ts.SyntaxKind.DefaultKeyword)) names.add("default");
      if (ts.isVariableStatement(node)) node.declarationList.declarations.forEach(d => ts.isIdentifier(d.name) && names.add(d.name.text));
      else if (node.name && ts.isIdentifier(node.name)) names.add(node.name.text);
    }
  }
  exportCache.set(file, names);
  return names;
}

function resolveSpecifier(fromFile, spec) {
  if (spec.startsWith(".")) return resolveFile(path.resolve(path.dirname(fromFile), spec));
  if (spec.startsWith("@/")) return resolveFile(path.join(betproSrc, spec.slice(2)));
  if (ALIASES[spec]) return resolveFile(path.join(root, ALIASES[spec]));
  return null;
}

const GLOBAL_OK = new Set(["process", "Buffer", "__dirname", "__filename", "require", "module", "exports", "NodeJS", "Express", "global", "setImmediate", "BigInt"]);
let problems = 0;
const report = (file, line, message) => { problems++; console.log(`${path.relative(root, file)}:${line}  ${message}`); };

// 1) importaciones: archivo existente y nombres exportados
for (const file of files) {
  const src = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  for (const node of src.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const spec = node.moduleSpecifier.text;
    const isLocal = spec.startsWith(".") || spec.startsWith("@/") || ALIASES[spec];
    if (!isLocal) continue;
    const target = resolveSpecifier(file, spec);
    const line = src.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    if (!target) { if (/\.(css|svg|png|json)$/.test(spec)) continue; report(file, line, `no se encuentra el módulo '${spec}'`); continue; }
    const available = exportsOf(target);
    if (available.has("*unresolved*")) continue;
    const clause = node.importClause;
    if (!clause) continue;
    if (clause.name && !available.has("default")) report(file, line, `'${spec}' no tiene export por defecto`);
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        const imported = (el.propertyName || el.name).text;
        if (!available.has(imported)) report(file, line, `'${imported}' no se exporta desde '${spec}'`);
      }
    }
  }
}

// 2) nombres sin declarar (sin resolver módulos: los símbolos importados cuentan como declarados)
const program = ts.createProgram(files, {
  noResolve: true, noEmit: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  skipLibCheck: true, allowJs: false, strict: false, types: [],
});
for (const sf of program.getSourceFiles()) {
  if (!files.includes(path.resolve(sf.fileName))) continue;
  for (const d of program.getSemanticDiagnostics(sf)) {
    if (![2304, 2552, 2551].includes(d.code)) continue;
    const msg = ts.flattenDiagnosticMessageText(d.messageText, " ");
    const name = (msg.match(/'([^']+)'/) || [])[1];
    if (name && GLOBAL_OK.has(name)) continue;
    const { line } = sf.getLineAndCharacterOfPosition(d.start);
    report(sf.fileName, line + 1, msg);
  }
}

// 3) rutas de la API: ninguna ruta de la línea base puede desaparecer sin que lo avises.
//    (Un reemplazo mal hecho puede borrar handlers y el código seguiría compilando.)
const routesDir = path.join(root, "artifacts/api-server/src/routes");
const baselineFile = path.join(__dirname, "routes.baseline.txt");
function currentRoutes() {
  const found = [];
  for (const name of fs.readdirSync(routesDir).filter(n => n.endsWith(".ts") && n !== "index.ts").sort()) {
    const text = fs.readFileSync(path.join(routesDir, name), "utf8");
    for (const m of text.matchAll(/router\.(get|post|patch|put|delete)\(\s*"([^"]*)"/g)) found.push(`${name} ${m[1].toUpperCase()} ${m[2]}`);
  }
  return found;
}
if (process.argv.includes("--update-routes")) {
  fs.writeFileSync(baselineFile, currentRoutes().join("\n") + "\n");
  console.log(`Línea base de rutas actualizada (${currentRoutes().length} rutas).`);
} else if (fs.existsSync(baselineFile)) {
  const now = new Set(currentRoutes());
  for (const line of fs.readFileSync(baselineFile, "utf8").split("\n").filter(Boolean)) {
    if (!now.has(line)) report(path.join(routesDir, line.split(" ")[0]), 1, `falta la ruta ${line.split(" ").slice(1).join(" ")} (¿se borró por error?)`);
  }
}


// 4) imports duplicados: el mismo nombre importado dos veces en un archivo (TypeScript lo rechaza).
for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const seen = new Set();
  for (const m of text.matchAll(/^import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"[^"]+"/gm)) {
    for (const raw of m[1].split(",")) {
      const name = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/).pop().trim();
      if (!name) continue;
      if (seen.has(name)) report(file, 1, `'${name}' está importado dos veces`);
      seen.add(name);
    }
  }
}

console.log(problems === 0 ? `OK: ${files.length} archivos revisados, sin problemas` : `\n${problems} problema(s) en ${files.length} archivos`);
process.exit(problems === 0 ? 0 : 1);
