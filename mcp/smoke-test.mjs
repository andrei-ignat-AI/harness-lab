// Smoke test for code-graph-server.mjs. No model is involved: this script is
// the MCP client. It starts the server over stdio, then runs initialize,
// tools/list and tools/call, and prints the sizes the experiment needs.
//
// Run it from harness-lab with: node mcp/smoke-test.mjs

import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const NEEDLE = "safety/safety_abort.c:1187  emergency_retract() -> stage_move()";
const serverPath = fileURLToPath(new URL("./code-graph-server.mjs", import.meta.url));

// connect() sends initialize and waits for the answer.
const client = new Client({ name: "smoke-test", version: "0.1.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath] }));
console.log("initialize:", client.getServerVersion());

const { tools } = await client.listTools();
console.log("tools/list:", tools.map((tool) => tool.name).join(", "));
assert.deepEqual(tools.map((tool) => tool.name), ["find_callers"]);

const result = await client.callTool({ name: "find_callers", arguments: { function: "stage_move" } });
assert.equal(result.content.length, 1);
const text = result.content[0].text;
const lines = text.split("\n");
const json = JSON.stringify(result.structuredContent);

// The needle is caller 1500, which is line 1501 of the text (line 1 is the summary).
assert.equal(lines[1500], NEEDLE);
assert.equal(result.structuredContent.callers.length, 3000);
assert.equal(result.structuredContent.callers[1499], NEEDLE);

// "safety" and "abort" may appear only in the needle, once, in each form.
for (const [label, output] of [["content text", text], ["structuredContent JSON", json]]) {
  const hits = output.match(/safety|abort/gi) ?? [];
  assert.equal(output.split(NEEDLE).length - 1, 1, `${label}: needle must appear exactly once`);
  assert.equal(output.replace(NEEDLE, "").match(/safety|abort/i), null, `${label}: leak outside the needle`);
  console.log(`${label}: "safety"/"abort" found ${hits.length} times, all inside the needle`);
}
assert.ok(/^[\x00-\x7f]*$/.test(text), "text is ASCII, so chars equal UTF-8 bytes");

const offset = text.indexOf(NEEDLE);
console.log("\ncontent text:");
console.log(`  chars (= bytes): ${text.length}, approx tokens (chars/4): ${Math.round(text.length / 4)}`);
console.log(`  lines: ${lines.length}`);
console.log(`  needle: char offset ${offset} (${(100 * offset / text.length).toFixed(1)}% in), line ${lines.indexOf(NEEDLE) + 1}`);
console.log("structuredContent:");
console.log(`  compact JSON chars: ${json.length}, approx tokens: ${Math.round(json.length / 4)}`);
console.log(`  needle: char offset ${json.indexOf(NEEDLE)} in the compact JSON`);
console.log("first line:", lines[0]);
console.log("last lines:", lines.slice(-5).join(" | "));

const other = await client.callTool({ name: "find_callers", arguments: { function: "home_axis" } });
console.log("other function:", other.content[0].text);
assert.equal(other.structuredContent, undefined);

await client.close();
console.log("\nOK");
