import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { app } from "../src/app.ts";

test("the app has a description and a docs:check script for CI", () => {
  assert.equal(app.describe().description, "Notes for small teams, with AI reviews of each note.");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const script: string = pkg.scripts?.["docs:check"] ?? "";
  const commands = script.split("&&").map((part) => part.trim().replace(/\s+/g, " "));
  for (const file of ["llms.txt", "AGENTS.md"]) {
    assert.ok(
      commands.some((c) => /^(npx )?inferlo docs\b/.test(c) && c.includes(`--out ${file}`) && /(^| )--check( |$)/.test(c)),
      `docs:check runs inferlo docs --out ${file} --check, got: ${script}`,
    );
  }
  assert.ok(pkg.scripts?.docs, "keeps the docs script");
});
