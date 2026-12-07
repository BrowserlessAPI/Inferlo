/**
 * Writes api-report.md: every export of every entry point in package.json "exports", with its type signature as
 * the published .d.ts files declare it (comments removed except `@deprecated`, sorted by name). A change to the public API shows up as
 * a change to this file in review, so the API can be frozen for 1.0.
 *
 *   node scripts/api-report.ts           # write api-report.md
 *   node scripts/api-report.ts --check   # fail when api-report.md is out of date (CI)
 *
 * The declarations come from the TypeScript version in package-lock.json; other TypeScript versions can print
 * inferred types differently, so CI runs --check only with that version.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reportFile = path.join(repo, "api-report.md");

/** "./dist/hono.d.ts" for the export "./hono", mapped to its source "src/hono.ts". */
export function entryPoints(pkg: { name: string; exports: Record<string, string | { types?: string }> }): { name: string; source: string; dts: string }[] {
  return Object.entries(pkg.exports)
    .flatMap(([key, value]) => {
      const types = typeof value === "string" ? undefined : value.types;
      if (!types || !types.startsWith("./dist/") || !types.endsWith(".d.ts")) return [];
      const rel = types.slice("./dist/".length, -".d.ts".length);
      return [{ name: key === "." ? pkg.name : `${pkg.name}/${key.slice(2)}`, source: path.join(repo, "src", `${rel}.ts`), dts: path.join(repo, "dist", `${rel}.d.ts`) }];
    })
    .sort((a, b) => (a.name === pkg.name ? -1 : b.name === pkg.name ? 1 : a.name.localeCompare(b.name)));
}

function compilerOptions(): ts.CompilerOptions {
  const configFile = path.join(repo, "tsconfig.build.json");
  const parsed = ts.getParsedCommandLineOfConfigFile(configFile, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n")); } });
  if (!parsed) throw new Error("tsconfig.build.json could not be read");
  return { ...parsed.options, declaration: true, emitDeclarationOnly: true, sourceMap: false, declarationMap: false, noEmit: false };
}

/** Emits the declarations of src/ in memory and returns a checker over them. */
function declarationProgram(roots: string[]): { program: ts.Program; files: Map<string, string> } {
  const options = compilerOptions();
  const files = new Map<string, string>();
  const source = ts.createProgram({ rootNames: roots, options });
  const emitted = source.emit(undefined, (file, text) => files.set(path.resolve(file), text), undefined, true);
  const errors = [...ts.getPreEmitDiagnostics(source), ...emitted.diagnostics].filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (errors.length) throw new Error(ts.formatDiagnostics(errors, { getCanonicalFileName: (f) => f, getCurrentDirectory: () => repo, getNewLine: () => "\n" }));
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (file) => files.get(path.resolve(file)) ?? readFile(file);
  host.fileExists = (file) => files.has(path.resolve(file)) || fileExists(file);
  const dtsRoots = [...files.keys()];
  return { program: ts.createProgram({ rootNames: dtsRoots, options: { ...options, noEmit: true }, host }), files };
}

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

function printDeclaration(node: ts.Declaration, name: string): string | undefined {
  const file = node.getSourceFile();
  if (ts.isVariableDeclaration(node)) {
    const list = node.parent;
    const keyword = list.flags & ts.NodeFlags.Const ? "const" : list.flags & ts.NodeFlags.Let ? "let" : "var";
    return `${keyword} ${name}: ${node.type ? printer.printNode(ts.EmitHint.Unspecified, node.type, file) : "unknown"};`;
  }
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) {
    // Print without export/declare/default modifiers: the report says what is exported, under which name.
    const modifiers = (ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined)?.filter((m) => m.kind !== ts.SyntaxKind.ExportKeyword && m.kind !== ts.SyntaxKind.DeclareKeyword && m.kind !== ts.SyntaxKind.DefaultKeyword);
    let copy: ts.Node = node;
    const f = ts.factory;
    if (ts.isFunctionDeclaration(node)) copy = f.updateFunctionDeclaration(node, modifiers, node.asteriskToken, f.createIdentifier(name), node.typeParameters, node.parameters, node.type, undefined);
    else if (ts.isClassDeclaration(node)) copy = f.updateClassDeclaration(node, modifiers, f.createIdentifier(name), node.typeParameters, node.heritageClauses, node.members.filter((m) => !(ts.getCombinedModifierFlags(m as ts.Declaration) & ts.ModifierFlags.Private) && !(m.name && ts.isPrivateIdentifier(m.name))));
    else if (ts.isInterfaceDeclaration(node)) copy = f.updateInterfaceDeclaration(node, modifiers, f.createIdentifier(name), node.typeParameters, node.heritageClauses, node.members);
    else if (ts.isTypeAliasDeclaration(node)) copy = f.updateTypeAliasDeclaration(node, modifiers, f.createIdentifier(name), node.typeParameters, node.type);
    return printer.printNode(ts.EmitHint.Unspecified, copy, file);
  }
  return undefined;
}

/** The report for the given package.json (defaults to the repository's). */
export function apiReport(pkg = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"))): string {
  const entries = entryPoints(pkg);
  for (const e of entries) if (!existsSync(e.source)) throw new Error(`package.json exports ${e.name} from ${e.source}, which does not exist`);
  const { program } = declarationProgram(entries.map((e) => e.source));
  const checker = program.getTypeChecker();
  const out = [
    "# API report",
    "",
    "Every export of every entry point of `" + pkg.name + "`, with its type signature from the published `.d.ts` files (comments removed, sorted by name; deprecated exports are marked `/** @deprecated */` and listed in docs/support.md). Written by `node scripts/api-report.ts`; CI fails when it is out of date (`--check`). A change here is a change to the public API: before 1.0 it needs a CHANGELOG entry, and after 1.0 a removed or changed signature needs a major version (see docs/support.md).",
    "",
  ];
  for (const entry of entries) {
    const file = program.getSourceFile(entry.dts);
    const moduleSymbol = file && checker.getSymbolAtLocation(file);
    if (!moduleSymbol) throw new Error(`No declarations for ${entry.name} (${path.relative(repo, entry.source)})`);
    const exports = checker.getExportsOfModule(moduleSymbol).sort((a, b) => a.name.localeCompare(b.name));
    out.push(`## ${entry.name}`, "", `${exports.length} exports.`, "", "```ts");
    for (const symbol of exports) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      const printed = (target.declarations ?? []).map((d) => printDeclaration(d, symbol.name)).filter((s): s is string => Boolean(s));
      if ((target.declarations ?? []).some((d) => ts.getJSDocDeprecatedTag(d))) printed.unshift("/** @deprecated */");
      if (!printed.length) printed.push(`/* ${symbol.name}: declared outside this package */`);
      out.push(...printed);
    }
    out.push("```", "");
  }
  return out.join("\n").replace(/\n+$/, "") + "\n";
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = apiReport();
  const current = existsSync(reportFile) ? readFileSync(reportFile, "utf8") : undefined;
  if (process.argv.includes("--check")) {
    if (current !== report) {
      console.error(`api-report.md is out of date with the public API (TypeScript ${ts.version}). Run node scripts/api-report.ts and commit api-report.md.`);
      process.exit(1);
    }
    console.log("api-report.md is up to date.");
  } else {
    if (current !== report) writeFileSync(reportFile, report);
    console.log(`Wrote api-report.md (${report.split("\n").length} lines).`);
  }
}
