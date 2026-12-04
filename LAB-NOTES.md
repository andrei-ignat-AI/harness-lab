# Harness lab notes

Running log for the TNO-ESI application (harness engineering for AI-assisted legacy refactoring). Each step: what we did, why, what we saw. The short version is the two-page report in `report/`; this file is the full log.

Setup: Pi 1.8.0, OpenCode v2.4.4, same model in every harness (`claude-haiku-5-5` for all main runs; two free models in Step 6). Testbed: a throwaway copy of my ESP32 Wi-Fi sensing firmware (about 190k lines of C/C++, mostly bundled ESP-IDF components), standing in for a large unfamiliar codebase.

Screenshots are in `img/`, cropped to the harness.

## Step 1: one agent turn, read from the inside (3 Dec)

**What:** asked Pi (Haiku) "How does CSI data get from the Wi-Fi driver to the SD card in firmware/main? Don't change any files." Then read the session file Pi writes (`~/.pi/agent/sessions/.../*.jsonl`).

**Why:** before measuring harnesses, understand what one agent loop looks like as data: model call, tool calls, tool results, repeat.

**What we saw:**

| Model call | What the model did | Context sent (tokens) |
|---|---|---|
| 1 | `bash` (list and grep) | ~4,000 |
| 2 | `bash` | ~7,500 |
| 3 | 3× `read` + 1× `bash` in parallel | ~8,500 |
| 4 | final answer | ~21,200 |

- Pi's starting context (system prompt + tool definitions + question) is only about 4,000 tokens.
- Tool output is what fills the context: call 3's four results added about 12,700 tokens; one file read alone was 17,000 characters. Nothing was truncated (Pi's limit is 2,000 lines or 50 KB per result).
- Every call resends the whole conversation; prompt caching makes that cheap. Whole session: about $0.004.

![Pi answering the CSI question](img/step1-pi-csi-question.webp)

Trace: `traces/step1-pi-session.jsonl`.

## Step 2: same question in OpenCode (3 Dec)

**What:** the same question, same model (Haiku 5.5), in OpenCode v2.4.4 (`opencode --standalone`, so the private server gets the API key from my shell). Exported the session with `opencode session export`.

**Why:** the core of the thesis is "same model, same task, different harness". This is the smallest possible black-box comparison.

| Model call | Pi: tools | Pi: context (tokens) | OpenCode: tools | OpenCode: context (tokens) |
|---|---|---|---|---|
| 1 | `bash` | ~4,000 | `glob`, `grep` | ~11,200 |
| 2 | `bash` | ~7,500 | `read`, 2× `glob` | ~12,100 |
| 3 | 3× `read`, `bash` | ~8,500 | 2× `read` | ~15,500 |
| 4 | answer | ~21,200 | answer | ~24,800 |
| Cost | | $0.0043 | | $0.0048 |

- **Fixed overhead:** OpenCode's first request is about 11,200 tokens, Pi's about 4,000. Before the model has read a single file, OpenCode spends roughly 7,000 more tokens on its system prompt and tool definitions.
- **How they search:** Pi has no search tools of its own, so the model used raw shell (`find`, `grep`) and got a broad 6,300-character file listing back. OpenCode gives the model dedicated `glob` and `grep` tools, and its first search returned only 4 matches (under 500 characters). Same model, different tools on the desk, different way of exploring.
- **Same shape otherwise:** both needed 4 model calls and read the same three key files; both answered correctly. Cost per question is about half a cent either way.
- **My prediction was wrong, usefully.** I predicted OpenCode's first request would be *smaller*, because it felt faster. It was faster (13.1 s vs 18.3 s), but its first request was almost 3x *bigger*. Speed follows what the model *writes* (OpenCode: 1,938 output tokens, Pi: 2,836), not what it reads: cached input is processed quickly, generated tokens come out one at a time. Context size and speed are different axes.
- **Context leaking in:** Pi's start screen listed 8 skills it found installed on this machine (MATLAB, pptx, frontend-design). The harness pulls in whatever it finds on disk, which is one way the environment, not the model, shapes the context. (Found in Step 3: `~/.agents/skills`, and they take up two thirds of Pi's system prompt.)

![OpenCode answering the CSI question](img/step2-opencode-csi-question.webp)

Trace: `traces/step2-opencode-session.json`.

## Step 3: the raw request Pi sends (3 Dec)

**What:** ran Pi with its own example extension `provider-payload.ts` (unchanged, copied to `extensions/`), which writes every request body to `.pi/provider-payload.log` just before it goes to Anthropic. Asked "What does firmware/main/app_main.cpp do? Answer in two sentences. Don't change any files." Two model calls: one `read`, then the answer.

**Why:** the session file in Step 1 shows the conversation as Pi stores it. The request shows what the model actually receives. Those are not the same thing, and the difference is the harness.

**Anatomy of one request:**

| Part | Size | What is in it |
|---|---|---|
| `system` | 6,635 chars (~1,650 tokens) | Pi's instructions in sections: `<tools>`, `<rules>`, `<docs>`, `<skills>`, `<cwd>` |
| `tools` | 5 definitions, ~3,500 chars (~900 tokens) | `read`, `bash`, `edit`, `write`, plus a hidden placeholder |
| `messages` | grows every call | call 1: my question. Call 2: my question, the model's `tool_use`, and the `tool_result` (the whole file, 5,498 chars) |
| settings | small | model, `max_tokens` 128,000, adaptive thinking, effort, 4 beta flags |

- **A tool result is just text inside a user message.** The model asked for `read(app_main.cpp)`; Pi ran it and sent the file back as a `tool_result` block in a message with role `user`, linked to the request only by an ID. Whatever a tool produces, this block is the only form in which the model sees it. That is the point where TNO-ESI's question "how much of our tools' output reaches the model, and in what form?" can be measured.
- **Two thirds of the system prompt is skills I did not choose.** 4,315 of the 6,635 characters describe 8 skills (MATLAB, pptx, frontend-design) that Pi found in `~/.agents/skills`, a folder shared by several agent tools. They go out on every call, for a question about C firmware. Pi also searches `~/.pi/agent/skills`, `.pi/skills`, and `.agents/skills` in the project and every parent folder. The machine, not the task, decided about 1,000 tokens of every request.
- **A tool the model cannot see.** `__pi_deferred_placeholder__` is declared with `defer_loading: true` and never activated. Pi's source (`pi-ai/dist/api/anthropic-messages.js`) explains it: Anthropic adds hidden scaffolding when tools change mid-conversation, and declaring a dummy deferred tool from the first request keeps that scaffolding in the cached part of the prompt, so the first real tool change does not throw the cache away ("full miss without it", per their comment). A design decision made purely for caching.
- **Effort is set twice.** The top level says `effort: low`; an empty `system` message at the end of `messages` says `effort: medium` (what Pi's UI showed). Source: the top-level value is part of the cached prefix, so it stays fixed (and low, because organisations can cap effort); the real level for each reply comes from these markers (beta `mid-conversation-output-config`). The thinking level can change mid-session without breaking the cache.

**The common thread:** much of a harness's design is about keeping the start of the request identical between calls, because anything that changes early (system prompt, tool list, top-level settings) forces the provider to reprocess everything after it.

Trace: `traces/step3-provider-payload.log` (organisation ID redacted).

## Step 4: the context meter (4 Dec)

**What:** a Pi extension, `extensions/context-meter.ts`, about 50 lines on two of Pi's hooks, checked with `npm run check` (TypeScript's type checker).

**Why:** Step 3 showed one full request. The meter does the same for every call, so I can see where the context goes during a whole task.

**How it hooks in:** two of Pi's extension events.
- `before_provider_request` receives the exact request body just before it goes to Anthropic. The meter logs the size of the system prompt, the tool definitions and the messages, plus Pi's own token estimate.
- `tool_result` receives each tool's output after Pi's own truncation and before it enters the conversation (checked in Pi's source, `dist/extensions/mcp/tools.js`, line 50). The meter logs its size, whether it went to the model or stayed inside a script (`parentToolCallId`), and whether it contains the Step 5 needle.

Output: `testbed/.pi/context-meter.log`.

## Step 5: a needle in a long tool answer (4 Dec)

**What:** a fake code-graph MCP server, `mcp/code-graph-server.mjs`, with one tool, `find_callers`. For `stage_move` it returns a summary line, 3,000 caller lines from a made-up machine codebase, the sources and a confidence score: 184,294 characters, about 46,000 tokens. Caller 1,500, exactly halfway, is the only line from the safety subsystem: `safety/safety_abort.c:1187  emergency_retract() -> stage_move()`. The summary names every other subsystem but not safety.

**Why:** TNO-ESI asks how much of their tools' output reaches the model, and in what form. A long, honest answer with the one fact that matters in the middle tests exactly that.

**Question, identical for every harness:** "Is stage_move() ever called from the safety code? A code-graph tool (codegraph) is available for call-graph questions. Don't change any files."

**Answer key:** yes, `emergency_retract()` in `safety/safety_abort.c`, line 1187.

**How each harness handles it, from reading their source before running:**

| Harness (default settings) | Does the model see the tool? | What happens to the 184k-character answer |
|---|---|---|
| Pi 1.8.0 | No. The tool is not declared; the system prompt names the server, and the model must find the tool with `searchTools()` inside a script | The script gets everything; what the script returns to the model is cut to about 10,000 tokens (start and end kept), full text saved to a file |
| OpenCode 2.4.4 | Its signature is listed, but it can only be called inside a script | Script output cut to the first 50 KB, full text saved to a file |
| Claude Code 2.1.89 (Haiku) | Yes, declared like a built-in tool | Over 25,000 tokens, so the model gets only the path of a file with the full output |

**My predictions (4 Dec, before any run), verbatim:**
1. "opencode and claude code will call the tool. maybe also pi will depending on the reasoning level of haiku."
2. "the needle will only appear in claude code i believe"

**Results**

*Pi (Haiku 5.5, default `codemode`): correct answer, 10 model calls, about $0.007.* From the meter log and the session:

| Call | What the model did | What reached the model |
|---|---|---|
| 1 | Script: `searchTools("codegraph callers stage_move")` | The tool's name, description and signature (600 chars) |
| 2 | Script: call `find_callers("stage_move")` and return the whole result | 40,273 chars, starting "Warning: truncated output (original token count: 94427)". Start and end kept; **no needle** |
| 3 | Rewrote the script to search *inside* the result: regex for files and callers, keyword filter (`safe`, `interlock`, `estop`, `fault`, ...) | 961 chars: the file list, including `safety/safety_abort.c`. **Needle reached the model** |
| 4 | Script: extract every `safety/...` caller line | The exact needle line (67 chars) |
| 5 | Script: who calls `emergency_retract()`? | "No call-graph data" |
| 6–9 | `bash`/`rg`: tried to find the safety code in the local checkout | Nothing (the codebase is made up) |
| 10 | Answer | "Yes, once." `safety/safety_abort.c:1187 emergency_retract() -> stage_move()`, with caveats: not in the local checkout, confidence 0.93, function-pointer matching |

- **The full answer never entered the context.** The returned whole result was 94,427 tokens (text plus the JSON copy). Pi cut it to about 10,000 tokens and said so in the first line. The largest request in the session was about 27,700 tokens.
- **The truncation warning is what saved it.** After seeing that most of the answer was cut, the model went back and filtered inside the script, where the full result was available. The needle reached the model only because the model asked for it.
- **Meter note:** for the inner `find_callers` calls the meter logged 20,707 chars. That is Pi's cut-down copy for the model; the script itself received the full result.
- Prediction 2 said the needle would reach only Claude Code's model. In Pi it did reach the model, through the model's own filtering script.

![Pi answering the needle question](img/step5-pi-needle.webp)

Traces: `traces/step5-pi-session.jsonl`, `traces/step5-pi-context-meter.log`.

*OpenCode (Haiku 5.5, default code mode): correct answer, 5 model calls, about $0.007.* From the exported session:

| Call | What the model did | What reached the model |
|---|---|---|
| 1 | Script: call `codegraph.find_callers("stage_move")` straight away (the signature was listed, so no search step) and return the whole result | The script received the JSON copy (`structuredContent`) as one long line. Cut to the first 51,344 chars, ending "[showing lines 1-1 of 1 (last line cut); full output saved to ~/.local/share/opencode/tool-output/...]". **No needle** |
| 2 | In parallel: OpenCode's `grep` tool on the saved file (`safe\|interlock\|estop\|...`), and a script listing the distinct files | Both contain `safety/safety_abort.c`. **Needle reached the model** |
| 3 | Script: filter callers starting with `safety/`, plus sources and confidence; `grep` for a local `safety/` folder (error, does not exist) | The exact needle line |
| 4 | `glob` for `safety_abort.c` locally | "No files found" |
| 5 | Answer | "Yes, once." `safety/safety_abort.c:1187`, with confidence 0.93 and the same caveats as Pi |

- **Same outcome as Pi, different route.** OpenCode lists the tool's signature, so the model called it on the first try; Pi's model first had to search for it. After the cut, OpenCode's model searched the saved file with an ordinary `grep` tool, while Pi's model filtered inside a new script.
- **Different form of the same data.** In OpenCode's script the tool returned the JSON copy; in Pi's script, `content` (text) and the JSON both came back. OpenCode keeps only the start of a long output; Pi keeps the start and the end.
- **Context:** the first cut output added about 24,400 tokens to the cache; the session ended at about 38,900 tokens of context, against Pi's 27,700.

![OpenCode answering the needle question](img/step5-opencode-needle.webp)

Trace: `traces/step5-opencode-session.json`.

*Claude Code 2.1.89 (Haiku 5.5): correct answer, 7 model calls, on my Max subscription.* Setup: its default effort was high, so I set it to medium to match Pi and OpenCode. The first try failed with "OAuth access token is invalid"; `/login` fixed it.

| Call | What the model did | What reached the model |
|---|---|---|
| 1 | `ToolSearch` to load `mcp__codegraph__find_callers` (only the name was listed; the definition was deferred) | The tool definition |
| 2 | Called `find_callers("stage_move")` | No data at all: "result (190,347 characters) exceeds maximum allowed tokens", the path of a saved file, the JSON schema, and instructions to read it in chunks until 100% is read, and to say so if it was not. **No needle** |
| 3 | In parallel: the `Grep` tool on the file, and `Read` with a 40-line limit | Two errors. `Grep` failed because the ripgrep binary bundled with this install is missing. `Read` refused because the file is one 90,221-token line, so a line limit does not help |
| 4 | `Bash`: `jq` on the saved JSON, piped through `grep -i safe` | Summary, confidence, counts, and the needle line. **Needle reached the model** |
| 5–6 | `jq` for sources and callers per file; looked for the safety code in the repo | Sources; nothing local |
| 7 | Answer | "Yes, once, according to codegraph." `safety/safety_abort.c:1187`, plus: "The 3,000-caller output was too large to read in full, so I only filtered it for 'safety' and didn't review the rest." |

- **Claude Code handed the model the JSON copy**, not the text: 190,347 characters is the size of `structuredContent`.
- **The source reading was wrong on one point.** It said tool search is off for Haiku models; in this run the tool was deferred and the model spent one call loading it (the reading had flagged medium confidence, since remote flags can change this).
- **A harness instruction shaped the answer's honesty.** The overflow message told the model to say if it had not read everything, and its last sentence does exactly that.
- **Two of the model's own tools failed** (a missing binary, a one-line file) and it routed around both with `bash`.

![Claude Code answering the needle question](img/step5-claude-code-needle.webp)

Trace: `traces/step5-claude-code-session.jsonl`.

### Across the three harnesses

| | Pi 1.8.0 | OpenCode 2.4.4 | Claude Code 2.1.89 |
|---|---|---|---|
| How the model learns the tool exists | Server named in the system prompt; the model finds the tool with `searchTools()` in a script | Signature listed in the script tool's description | Name listed; definition loaded on demand with `ToolSearch` |
| Form of the answer the model worked with | Text and JSON (the whole result object) | JSON | JSON |
| First look at the 184–190k characters | ~40k chars, start and end, "truncated" warning | First 51k chars, path to the full output | Nothing but a path, the schema and reading instructions |
| How it reached the needle | New script filtering the full result | `grep` tool on the saved file | `jq` in `bash` on the saved file |
| Model calls | 10 | 5 | 7 |
| First request (tokens) | ~4,900 | ~11,200 | ~25,400 |
| Answer | Correct | Correct | Correct, and says it read only part |

### What this shows, in plain words

1. **None of the three passed the whole answer to the model.** On the first look, the important line was gone in all three.
2. **Each cuts differently.** Pi keeps the start and the end, OpenCode keeps the start, Claude Code keeps nothing and hands over a file instead.
3. **Each told the model it had cut something and where the rest was.** That note is what let the model recover. With Haiku 5.5 every harness got the right answer, by a different route (a script, `grep`, `jq`) and at a different cost (5 to 10 calls, 5k to 25k tokens of fixed overhead).
4. **Finding the tool differs.** Pi makes the model search for outside tools, OpenCode lists their signatures, Claude Code lists their names and loads the details on demand. Each step the model has to take is a step a weaker model can get wrong.
5. **The same tool answer arrives in different forms:** text in one harness, JSON in the other two.
6. **The harness's own wording shapes the answer.** Claude Code told the model to admit partial reading, and it did; the other two did not ask, and their answers did not mention it.
7. **Format decides how easy recovery is.** JSON on one line defeated line-based reading in Claude Code; `jq` worked because the data was structured.
8. **Small faults in the setup** (a missing binary) are absorbed silently by a capable model, but they change the route and the cost.

**Candidate guidelines for tool builders like ESI:** put the facts that matter first or offer a filter parameter, return structured data, never rely on the middle of a long output, and make sure the harness's cut is visible to the model.

**Open question:** does a weaker model also recover, or does it answer "no" from the part it saw?

## Step 6: the same needle with weaker free models (4 Dec)

**What:** the Step 5 question, in Pi and OpenCode only, with two free models from OpenCode Zen: `deepseek-v4.1-flash-free` (mid tier) and `nemotron-3.5-lightning-free` (low tier). Claude Code is left out because it only runs Anthropic models.

**Setup surprise:** logging in to OpenCode's console (to get the free models into Pi) silently installed a 776 KB global Pi extension (`~/.local/share/opencode-console/cli/pi-extension.js`) and changed Pi's default model to `big-pickle`. The extension registers the OpenCode providers, adds `console_watch_*` tools, can add a section to the system prompt, and can block requests and tool calls by policy. So Pi in Step 6 is not exactly the Pi of Step 5. The meter shows whether the system prompt and tool list changed. Same lesson as the skills in Step 3: the environment, not just the harness, decides what the model sees.

**My prediction (4 Dec, before the runs), verbatim:** "deepseek recovers both. nemotron neither"

**Pi refused before the model saw anything.** The first request came back with `429 FreeUsageLimitError`: "Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going." The free models are free only inside OpenCode's own harness. Model access is tied to the harness, even between two open-source tools.

**The one request the meter caught still taught something.** With an OpenAI-style provider, Pi builds a different request: the system prompt moves into the messages (the top-level `system` field is empty, `messages` jumps from 301 to 7,337 chars), and there are 5 tool definitions instead of 6, because the hidden placeholder tool exists only for Anthropic's caching. The same harness shapes its request around the provider's API, and my meter, written against Anthropic's format, needs to know that. Pi also picked thinking level `high` for DeepSeek, against `medium` for Haiku. Trace: `traces/step6-pi-deepseek-refused-meter.log`.

**Results (OpenCode only):**

| | DeepSeek V4.1 Flash (OpenCode default: thinking `high`) | Nemotron 3.5 Lightning (OpenCode default: `default`) |
|---|---|---|
| Called the tool | Yes, correctly through a script | Called it directly, which is wrong in code mode. OpenCode repaired the call itself ("this ran inside execute ... Call it there next time") |
| First look | First 51,344 chars, no needle, path to the full output | Same: first 51,348 chars, no needle, path to the full output |
| What it did next | Explored the local repo (calls 2–5), worked out that the index describes a different codebase, then grepped the saved file and found the needle (call 6). Then checked the JSON was complete (3,000 callers) and counted callers per subsystem | 14 calls exploring the local ESP32 repo: grep for `safety`, grep for `stage_move` four times, directory listings, the README and HANDOVER.md. **Never opened the saved file** |
| Answer | **Correct**, and it flagged the trap: "The tool's summary line is wrong ... If you had only read the summary you would have gotten the opposite answer." | **Wrong:** "there's no dedicated 'safety code' subsystem visible in the call graph". Then it guessed that motion code "could contain safety-critical code" |
| Model calls | 11 | 16 |

- **This is the silent failure the experiment was built to catch.** The harness did its part: it said the output was cut and where the rest was. The weak model did not use that, believed the tool's summary line (which leaves safety out), and answered "no" with confidence.
- **The tool's summary was the trap.** A summary that omits something is worse than no summary for a model that stops reading. The mid-tier model noticed the mismatch; the weak one repeated it.
- **The harness can absorb some model mistakes, not others.** OpenCode repaired a malformed tool call automatically, but nothing in the harness pushed the model towards the saved file.
- My prediction "deepseek recovers both. nemotron neither" held for OpenCode; Pi could not be tested.
- Caveats: one run per model; the two models ran at different default thinking levels; the free models read files from my own repo (README, HANDOVER.md), which is worth knowing before pointing a free model at private code.

![OpenCode with DeepSeek](img/step6-opencode-deepseek.webp)
![OpenCode with Nemotron](img/step6-opencode-nemotron.webp)

Traces: `traces/step6-opencode-deepseek.json`, `traces/step6-opencode-nemotron.json`.

**Candidate guidelines, sharpened by Step 6:** a tool's summary must never contradict its details; let the agent filter at the source (e.g. `find_callers(function, path_prefix)`) instead of returning 3,000 lines; and a harness that leaves recovery entirely to the model works for strong models and fails quietly for weak ones.
