// api-report.md: every export of every entry point with its signature, so public API changes are visible in review.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import ts from "typescript";
import { apiReport, entryPoints } from "../scripts/api-report.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(path.join(repo, "package-lock.json"), "utf8"));

describe("api report", () => {
  test("every entry point in package.json exports maps to a source file", () => {
    const entries = entryPoints(pkg);
    assert.equal(entries[0]!.name, "@browserlessapi/inferlo");
    assert.ok(entries.some((e) => e.name === "@browserlessapi/inferlo/hono" && e.source.endsWith(path.join("src", "hono.ts"))));
    for (const e of entries) assert.ok(existsSync(e.source), `${e.name}: ${e.source}`);
    const withTypes = Object.values<string | { types?: string }>(pkg.exports).filter((v) => typeof v !== "string" && v.types).length;
    assert.equal(entries.length, withTypes);
    assert.deepEqual(entryPoints({ name: "x", exports: { ".": { types: "./dist/index.d.ts" }, "./a": { types: "./dist/sub/a.d.ts" }, "./package.json": "./package.json" } }).map((e) => [e.name, path.relative(repo, e.source)]), [
      ["x", path.join("src", "index.ts")],
      ["x/a", path.join("src", "sub", "a.ts")],
    ]);
  });

  // The printed declarations depend on the TypeScript version, so the comparison runs with the locked version.
  const locked = lock.packages["node_modules/typescript"]?.version;
  test("api-report.md is up to date (node scripts/api-report.ts)", { skip: ts.version !== locked ? `TypeScript ${ts.version}, report written with ${locked}` : false, timeout: 120_000 }, () => {
    const report = apiReport();
    assert.match(report, /^## @browserlessapi\/inferlo\n\n\d+ exports\.\n\n```ts\n/m);
    assert.match(report, /^function createApp</m);
    assert.match(report, /^class InferloError extends Error \{/m);
    assert.doesNotMatch(report, /declared outside this package/);
    assert.match(report, /^\/\*\* @deprecated \*\/\nfunction docsUrl\(code: string\): string;$/m);
    assert.doesNotMatch(report, /^\/\*\* @deprecated \*\/\nfunction createApp/m);
    assert.ok(report === readFileSync(path.join(repo, "api-report.md"), "utf8"), "api-report.md is out of date: run node scripts/api-report.ts and commit it");
  });

  test("every deprecated export is listed in docs/support.md with its entry point", () => {
    const report = readFileSync(path.join(repo, "api-report.md"), "utf8");
    const support = readFileSync(path.join(repo, "docs", "support.md"), "utf8");
    let entry = "";
    const deprecated: string[] = [];
    const lines = report.split("\n");
    lines.forEach((line, i) => {
      if (line.startsWith("## ")) entry = line.slice(3);
      if (line === "/** @deprecated */") deprecated.push(`${entry}: ${/^(?:function|const|let|class|interface|type) (\w+)/.exec(lines[i + 1]!)![1]}`);
    });
    assert.ok(deprecated.length > 0);
    const section = support.slice(support.indexOf("### Deprecated exports"));
    for (const item of deprecated) {
      const [from, name] = item.split(": ") as [string, string];
      const row = section.split("\n").find((l) => l.startsWith(`| \`${from}\``));
      assert.ok(row && row.includes(`\`${name}\``), `${name} from ${from} is deprecated but not listed under "Deprecated exports" in docs/support.md`);
    }
  });
});
