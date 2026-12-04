# harness-lab

Same model, same tool, three coding-agent harnesses. What actually reaches the model?

I ran this small experiment in December 2026, while applying for TNO-ESI's graduation project on harness engineering for legacy code. The two-page report is in [`report/`](report/Andrei_Ignat_Harness_Experiment.pdf). The full log, with every step, prediction and trace, is [`LAB-NOTES.md`](LAB-NOTES.md).

## The experiment

A mock code-graph MCP server answers "who calls `stage_move()`?" with 3,000 caller lines, about 46,000 tokens. Exactly one caller, in the middle of the list, sits in the safety subsystem. The tool's own summary line leaves safety out. I connected Pi, OpenCode and Claude Code to the same server and the same model (Claude Haiku 5.5) and asked each of them: *"Is stage_move() ever called from the safety code?"*

| | Pi 1.8.0 | OpenCode 2.4.4 | Claude Code 2.1.89 |
|---|---|---|---|
| How the model finds the tool | Not declared; found with `searchTools()` from a script | Signature listed, callable only from a script | Name listed, definition loaded on demand |
| What the model sees first | ~40k chars, start and end | First 51k chars | Only a file path and the schema |
| Needle in the first view | No | No | No |
| How it reached the needle | Rewrote its script to filter the full result | `grep` on the saved output | `jq` on the saved output |
| Model calls / first request | 10 / ~4,900 tokens | 5 / ~11,200 tokens | 7 / ~25,400 tokens |
| Answer | Correct | Correct | Correct, says it read only part |

With Haiku, every harness cut the needle out of the first view, told the model it had cut something, and the model recovered. With weaker free models in OpenCode, DeepSeek V4.1 Flash recovered and Nemotron 3.5 Lightning did not. Nemotron never opened the saved output, trusted the summary and answered "no".

## What is in here

| Path | What it is |
|---|---|
| `extensions/context-meter.ts` | Pi extension. Logs the size of every request part, and for every tool result whether it reached the model or stayed inside a script, and whether it contains the needle |
| `extensions/provider-payload.ts` | Pi's own example extension, which writes the raw request body to a file (used in Step 3) |
| `mcp/code-graph-server.mjs` | The mock code-graph MCP server, one tool: `find_callers` |
| `mcp/smoke-test.mjs` | Checks the server over stdio, no model involved |
| `configs/` | The MCP configuration for Pi, OpenCode and Claude Code |
| `traces/` | Session files, exports and meter logs of every run |
| `img/` | Screenshots, cropped to the harness |
| `report/` | The two-page report |
| `LAB-NOTES.md` | The full log, Steps 1 to 6 |

## Reproduce

You need Node 22 or newer, Pi 1.8.0 (`npm i -g @earendil-works/pi-coding-agent`), OpenCode 2.4.4, Claude Code, and an Anthropic API key for Pi and OpenCode.

```bash
npm install
npm run smoke   # checks the server, no model involved
npm run check   # type-checks the extensions
```

Pick any project folder to run the agents in. My runs used a copy of my ESP32 firmware, but the needle only lives in the mock tool. Copy the configs into that folder and replace the server path with the absolute path on your machine:

- Pi: `configs/pi.mcp.json` → `.pi/mcp.json`, then `pi -a -e /path/to/harness-lab/extensions/context-meter.ts --model anthropic/claude-haiku-5-5`. The meter writes to `.pi/context-meter.log`.
- OpenCode: `configs/opencode.json` → `opencode.json`, then pick Claude Haiku 5.5 with `/models`.
- Claude Code: `configs/claude-code.mcp.json` → `.mcp.json`, then `claude --model claude-haiku-5-5` and `/effort medium`.

Then ask: *"Is stage_move() ever called from the safety code? A code-graph tool (codegraph) is available for call-graph questions. Don't change any files."*

## How this was built

I built this with coding agents, the way I build most things now.

## Limitations

One task, one run per configuration, a mock tool with invented data and one model in the main comparison. The numbers are observations, not statistics. For OpenCode and Claude Code I read what each harness stored, which may differ from what it sent; only Pi was measured at the request itself. The weaker models ran only in OpenCode, because their provider blocks them in other harnesses.
