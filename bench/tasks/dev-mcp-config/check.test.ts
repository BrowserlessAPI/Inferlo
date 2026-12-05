import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test(".mcp.json starts inferlo dev --mcp", () => {
  const config = JSON.parse(readFileSync(new URL("../.mcp.json", import.meta.url), "utf8"));
  const server = config.mcpServers?.inferlo;
  assert.ok(server, "has an mcpServers.inferlo entry");
  const command = [server.command, ...(server.args ?? [])].join(" ");
  assert.match(command, /^(npx (-y )?inferlo|npx (-y )?@browserlessapi\/inferlo|node_modules\/\.bin\/inferlo|inferlo) dev --mcp$/);
});
