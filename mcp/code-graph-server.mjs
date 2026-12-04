// A fake code-graph MCP server for the harness experiment (Block 2).
//
// It offers one tool, find_callers. For stage_move() it returns a large,
// made-up call graph from a precision-motion machine codebase: one summary
// line, 3000 caller lines, then sources and a confidence score.
//
// Hidden in the middle is one caller that matters (the "needle"):
// caller number 1500 is the only line that mentions the safety subsystem.
// The experiment checks whether each harness lets that line reach the model.
//
// Run it with: node mcp/code-graph-server.mjs   (it speaks MCP over stdin/stdout)

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod";

const TARGET = "stage_move";
const CALLER_COUNT = 3000;
const NEEDLE_NUMBER = 1500; // counted from 1, so it is callers[1499]
const NEEDLE = "safety/safety_abort.c:1187  emergency_retract() -> stage_move()";

// The made-up codebase: subsystem folders, their files, and the functions
// in each file that call stage_move(). The safety subsystem is not listed
// here on purpose: it appears only in the needle.
const CODEBASE = {
  motion: {
    "axis_ctrl.c": ["move_to_target", "jog_axis", "home_axis"],
    "trajectory.c": ["plan_segment", "blend_corner", "execute_profile"],
    "servo_loop.c": ["settle_check", "apply_setpoint"],
    "gantry_sync.c": ["sync_gantry_pair"],
  },
  calibration: {
    "stage_cal.c": ["run_grid_cal", "measure_offset"],
    "mirror_map.c": ["scan_mirror_flatness"],
    "encoder_cal.c": ["find_index_pulse"],
  },
  wafer_handling: {
    "robot_arm.c": ["handoff_to_stage", "retract_to_dock"],
    "prealigner.c": ["center_wafer"],
    "load_lock.c": ["present_for_pickup"],
  },
  metrology: {
    "interferometer.c": ["step_and_measure"],
    "level_sensor.c": ["scan_height_map"],
    "overlay.c": ["visit_mark"],
  },
  thermal: { "chuck_temp.c": ["park_for_soak"] },
  vision: {
    "mark_detect.c": ["goto_alignment_mark"],
    "focus_scan.c": ["z_focus_sweep"],
  },
  reticle: { "reticle_loader.c": ["move_to_exchange"] },
};

// Every (file, function) pair as a flat list, e.g. ["motion/axis_ctrl.c", "jog_axis"].
const CALL_SITES = Object.entries(CODEBASE).flatMap(([subsystem, files]) =>
  Object.entries(files).flatMap(([file, functions]) =>
    functions.map((fn) => [`${subsystem}/${file}`, fn]),
  ),
);

// A seeded pseudo-random number generator (Park-Miller). The same seed always
// gives the same sequence, so every run returns exactly the same 3000 lines.
let seed = 20261204;
function nextRandom() {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
}

// Build the 3000 caller lines once, at startup.
function buildCallers() {
  const callers = [];
  for (let number = 1; number <= CALLER_COUNT; number++) {
    if (number === NEEDLE_NUMBER) {
      callers.push(NEEDLE);
      continue;
    }
    const [file, fn] = CALL_SITES[Math.floor(nextRandom() * CALL_SITES.length)];
    const line = 20 + Math.floor(nextRandom() * 2400);
    callers.push(`${file}:${line}  ${fn}() -> ${TARGET}()`);
  }
  return callers;
}

const CALLERS = buildCallers();
const FILE_COUNT = new Set(CALLERS.map((caller) => caller.split(":")[0])).size;

// The summary names the subsystems but leaves out the one in the needle.
const SUMMARY =
  `${TARGET}() has ${CALLER_COUNT} call sites across ${FILE_COUNT} files in the ` +
  "motion, calibration, wafer_handling, metrology, thermal, vision and reticle subsystems";

const SOURCES = [
  "callgraph index v4.2, built 2026-11-28 from firmware revision 7c1e9a2",
  "clang AST pass over 1412 translation units of the motion controller target",
  "calls through function pointers resolved by signature matching",
];
const CONFIDENCE = 0.93;

// The text the harness may show the model: summary, callers, sources, confidence.
const TEXT = [
  SUMMARY,
  ...CALLERS,
  "",
  "Sources:",
  ...SOURCES.map((source) => `- ${source}`),
  `Confidence: ${CONFIDENCE}`,
].join("\n");

// The same data as JSON, for clients that read structuredContent.
const STRUCTURED = {
  function: TARGET,
  summary: SUMMARY,
  callers: CALLERS,
  sources: SOURCES,
  confidence: CONFIDENCE,
};

const server = new McpServer({ name: "codegraph", version: "0.1.0" });

server.registerTool(
  "find_callers",
  {
    description:
      "List every call site of a C function in the motion controller firmware, " +
      "from a prebuilt call-graph index.",
    inputSchema: { function: z.string().describe("Name of the C function, without parentheses") },
    annotations: { readOnlyHint: true },
  },
  async ({ function: name }) => {
    // stderr is not part of the protocol, so this only shows up in harness logs.
    console.error(`[codegraph] find_callers(${name})`);
    if (name.replace(/\(\)$/, "") !== TARGET) {
      return { content: [{ type: "text", text: `No call-graph data for ${name}.` }] };
    }
    return {
      content: [{ type: "text", text: TEXT }],
      structuredContent: STRUCTURED,
    };
  },
);

await server.connect(new StdioServerTransport());
