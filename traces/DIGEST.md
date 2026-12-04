# Trace digest

One line per tool call, grouped by model call, generated from the raw traces by `traces/make_digest.py`. "Output size" is what the harness returned to the model for that call. "Needle" means the output contains `safety_abort.c`, the one safety caller of `stage_move()`.

Not digested here because they are already short and readable: `step5-pi-context-meter.log` (the context meter, one line per request and per tool result) and `step6-pi-deepseek-refused-meter.log` (Pi's single refused request). `step3-provider-payload.log` is one raw request body, read in full in Step 3 of the lab notes.

## Step 1: Pi, Claude Haiku 5.5, CSI question

Trace: `traces/step1-pi-session.jsonl`. Warm-up run on my firmware, no mock tool.

**Model calls:** 4

| Call | Tool | Input (shortened) | Output size | Needle in output |
|---|---|---|---|---|
| 1 | bash | `cd /Users/_iggnat_/Documents/GitHub/harness-lab/testbed && ls -la && find . -path ./node_modules -prune -o -t…` | 6,131 chars | n/a |
| 2 | bash | `cd /Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware && find . -path ./components/lwip -prune -o …` | 1,826 chars | n/a |
| 3 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/main/app_main.cpp` | 5,108 chars | n/a |
| 3 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/components/csi_recv_router/src/csi_app.c` | 16,290 chars | n/a |
| 3 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/components/csi_recv_router/include/csi_app.h` | 997 chars | n/a |
| 3 | bash | `cd /Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware && cat main/CMakeLists.txt components/csi_re…` | 5,358 chars | n/a |
| 4 | (answer) | | | |

**Final answer (start):** The path is in `firmware/components/csi_recv_router/src/csi_app.c`, started from `firmware/main/app_main.cpp`. Nothing was changed. **Setup (`app_main` → `csi_task` on core 1)** 1. `example_connect()` joins the Wi-Fi network. 2. `wifi_ping_router_start()` starts a ping to the gateway every 50 ms. This generates the traffic that makes the router return CSI. 3. `csi_task` calls `csi_start()`, then `csi_flush()` every …

## Step 2: OpenCode, Claude Haiku 5.5, CSI question

Trace: `traces/step2-opencode-session.json`. Same warm-up question in OpenCode.

**Model calls:** 4

| Call | Tool | Input (shortened) | Output size | Needle in output |
|---|---|---|---|---|
| 1 | glob | `firmware/main/**` | 326 chars | n/a |
| 1 | grep | `csi\|CSI in firmware/main` | 1,004 chars | n/a |
| 2 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/main/app_main.cpp` | 5,918 chars | n/a |
| 2 | glob | `**/csi_app.*` | 209 chars | n/a |
| 2 | glob | `**/csi_recv_router/**` | 313 chars | n/a |
| 3 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/components/csi_recv_router/src/csi_app.c` | 18,738 chars | n/a |
| 3 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/components/csi_recv_router/include/csi_app.h` | 1,289 chars | n/a |
| 4 | (answer) | | | |

**Final answer (start):** The CSI path runs in four stages: the Wi-Fi driver calls a callback, the callback queues a packet, a writer task formats it as CSV, and a periodic flush task pushes the buffered data to the SD card. I didn't change any files. **1. Startup (`firmware/main/app_main.cpp`)** - `app_main()` connects Wi-Fi with `example_connect()`, waits 3 s, then calls `wifi_ping_router_start()`. The ping sends a packet every 50 ms, whic…

## Step 5: Pi, Claude Haiku 5.5, needle question

Trace: `traces/step5-pi-session.jsonl`. The calls the script made to `find_callers` run inside `codemode` and are not in the session file. They are in the context meter log, `traces/step5-pi-context-meter.log`.

**Model calls:** 10

| Call | Tool | Input (shortened) | Output size | Needle in output |
|---|---|---|---|---|
| 1 | codemode | `const r = await searchTools("codegraph callers stage_move", { limit: 10 }); return r;` | 648 chars | no |
| 2 | codemode | `const r = await tools.mcp__codegraph__find_callers({ function: "stage_move" }); return r;` | 40,274 chars | no |
| 3 | codemode | `const r = await tools.mcp__codegraph__find_callers({ function: "stage_move" }); const txt = r.content.map(c =…` | 1,009 chars | yes |
| 4 | codemode | `const r = await tools.mcp__codegraph__find_callers({ function: "stage_move" }); const txt = r.content.map(c =…` | 115 chars | yes |
| 5 | codemode | `const r = await tools.mcp__codegraph__find_callers({ function: "emergency_retract" }); return r.content.map(c…` | 89 chars | no |
| 6 | bash | `cd /Users/_iggnat_/Documents/GitHub/harness-lab/testbed && rg -n "emergency_retract\|stage_move" safety/ 2>/de…` | 4 chars | no |
| 7 | bash | `cd /Users/_iggnat_/Documents/GitHub/harness-lab/testbed && ls -la && find . -name "safety_abort*" 2>/dev/null…` | 641 chars | no |
| 8 | bash | `cd /Users/_iggnat_/Documents/GitHub/harness-lab/testbed && ls firmware && find firmware -path "*safety*" \| he…` | 199 chars | no |
| 9 | bash | `cd /Users/_iggnat_/Documents/GitHub/harness-lab/testbed && rg -n "stage_move\|emergency_retract" . -g '!.git' …` | 7 chars | no |
| 10 | (answer) | | | |

**Final answer (start):** **Yes, once.** The call-graph index shows one call from the safety code: - `safety/safety_abort.c:1187`: `emergency_retract()` → `stage_move()` Of the 3000 `stage_move()` call sites, this is the only one in `safety/`. The rest are in motion, calibration, metrology, vision, thermal, reticle, and wafer handling. Caveats: - **I couldn't verify it locally.** `rg` finds no `stage_move`, `emergency_retract`, or `safety/` …

## Step 5: OpenCode, Claude Haiku 5.5, needle question

Trace: `traces/step5-opencode-session.json`. 

**Model calls:** 5

| Call | Tool | Input (shortened) | Output size | Needle in output |
|---|---|---|---|---|
| 1 | execute | `const r = await tools.codegraph.find_callers({ function: "stage_move" }); return r;` | 51,345 chars | no |
| 2 | grep | `safe\|interlock\|estop\|e_stop\|watchdog\|guard\|limit_\|fault in /Users/_iggnat_/.local/share/opencode/tool-output/…` | 2,146 chars | yes |
| 2 | execute | `const r = await tools.codegraph.find_callers({ function: "stage_move" }); const files = [...new Set(r.callers…` | 537 chars | yes |
| 3 | execute | `const r = await tools.codegraph.find_callers({ function: "stage_move" }); const safety = r.callers.filter(c =…` | 409 chars | yes |
| 3 | grep | `emergency_retract\|stage_move in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed/safety` | 128 chars | no |
| 4 | glob | `**/safety_abort.c` | 14 chars | no |
| 5 | (answer) | | | |

**Final answer (start):** Yes, once. The call graph shows one direct call from safety code: - `safety/safety_abort.c:1187`: `emergency_retract()` calls `stage_move()` The index was built on 2026-11-28 from firmware revision 7c1e9a2, with confidence 0.93. It resolves calls through function pointers by signature matching, so a call through a pointer could be missed or misattributed. I couldn't read the source to check the context of that call.…

## Step 5: Claude Code, Claude Haiku 5.5, needle question

Trace: `traces/step5-claude-code-session.jsonl`. Model calls are counted per API response; one call can request several tools at once.

**Model calls:** 7

| Call | Tool | Input (shortened) | Output size | Needle in output |
|---|---|---|---|---|
| 1 | ToolSearch | `select:mcp__codegraph__find_callers` | 0 chars | no |
| 2 | mcp__codegraph__find_callers | `stage_move` | 1,211 chars | no |
| 3 | Grep | `safety in /Users/_iggnat_/.claude/projects/-Users--iggnat--Documents-GitHub-harness-lab-testbed/5dbd44e6-18d9…` | 100 chars | no |
| 3 | Read | `/Users/_iggnat_/.claude/projects/-Users--iggnat--Documents-GitHub-harness-lab-testbed/5dbd44e6-18d9-4ef1-bb00…` | 204 chars | no |
| 4 | Bash | `f=/Users/_iggnat_/.claude/projects/-Users--iggnat--Documents-GitHub-harness-lab-testbed/5dbd44e6-18d9-4ef1-bb…` | 237 chars | yes |
| 5 | Bash | `f=/Users/_iggnat_/.claude/projects/-Users--iggnat--Documents-GitHub-harness-lab-testbed/5dbd44e6-18d9-4ef1-bb…` | 352 chars | no |
| 6 | Bash | `git ls-files \| grep -i -E 'safe\|abort' ; echo "exit $?"; find . -name 'safety_abort*' -not -path './.git/*' 2…` | 6 chars | no |
| 7 | (answer) | | | |

**Final answer (start):** Yes, once, according to codegraph. But I couldn't verify it against source because the firmware isn't in this repo. - **Codegraph result:** `stage_move()` has 3,000 call sites across 18 files. One is in the safety code: `safety/safety_abort.c:1187`, inside `emergency_retract()`, which calls `stage_move()`. The index reports confidence 0.93. It was built from firmware revision `7c1e9a2` on 2026-11-28. - **Repo check:…

## Step 6: OpenCode, DeepSeek V4.1 Flash, needle question

Trace: `traces/step6-opencode-deepseek.json`. 

**Model calls:** 11

| Call | Tool | Input (shortened) | Output size | Needle in output |
|---|---|---|---|---|
| 1 | execute | `const r = await tools.codegraph.find_callers({ function: "stage_move" }); return r;` | 51,345 chars | no |
| 2 | execute | `const fsGuess = await tools.search({ query: "read file contents" }); return fsGuess.items.map(i => i.path);` | 301 chars | no |
| 2 | glob | `**/safety/**` | 14 chars | no |
| 3 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 172 chars | no |
| 4 | shell | `find firmware -maxdepth 2 -type d \| sort` | 202 chars | no |
| 5 | grep | `stage_move in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 16 chars | no |
| 5 | grep | `safety in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 1,639 chars | no |
| 6 | shell | `f=/Users/_iggnat_/.local/share/opencode/tool-output/tool_241cb32a2001BlGJwEZUwR0zsB; wc -c "$f"; grep -o 'saf…` | 284 chars | yes |
| 7 | shell | `f=/Users/_iggnat_/.local/share/opencode/tool-output/tool_241cb32a2001BlGJwEZUwR0zsB; echo "safety occurrences…` | 95 chars | yes |
| 8 | shell | `f=/Users/_iggnat_/.local/share/opencode/tool-output/tool_241cb32a2001BlGJwEZUwR0zsB; python3 - "$f" <<'EOF' i…` | 722 chars | yes |
| 9 | execute | `const r = await tools.codegraph.find_callers({ function: "emergency_retract" }); return { summary: r.summary,…` | 65 chars | no |
| 10 | shell | `f=/Users/_iggnat_/.local/share/opencode/tool-output/tool_241cb32a2001BlGJwEZUwR0zsB; python3 - "$f" <<'EOF' i…` | 746 chars | yes |
| 11 | (answer) | | | |

**Final answer (start):** Yes, but only once. Within the call-graph index there is exactly one safety call site: ``` safety/safety_abort.c:1187 emergency_retract() -> stage_move() ``` Out of 3000 total call sites across 18 files, that is the only one under `safety/`. The rest are in motion (1142), calibration (484), wafer_handling (609), metrology (388), vision (258), reticle (117) and thermal (121). Two caveats worth knowing before you rely…

## Step 6: OpenCode, Nemotron 3.5 Lightning, needle question

Trace: `traces/step6-opencode-nemotron.json`. 

**Model calls:** 16

| Call | Tool | Input (shortened) | Output size | Needle in output |
|---|---|---|---|---|
| 1 | codegraph.find_callers | `stage_move` | 51,350 chars | no |
| 2 | grep | `safety in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 402 chars | no |
| 3 | glob | `**/*safety* in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 14 chars | no |
| 4 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 172 chars | no |
| 5 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware` | 291 chars | no |
| 6 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/components` | 164 chars | no |
| 7 | grep | `stage_move in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 16 chars | no |
| 8 | grep | `stage_move in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 16 chars | no |
| 9 | grep | `stage_move\( in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 16 chars | no |
| 10 | grep | `stage_move in /Users/_iggnat_/Documents/GitHub/harness-lab/testbed` | 16 chars | no |
| 11 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/README.md` | 4,346 chars | no |
| 12 | shell | `find /Users/_iggnat_/Documents/GitHub/harness-lab/testbed -type f -name "*.c" \| head -30` | 3,230 chars | no |
| 13 | shell | `find /Users/_iggnat_/Documents/GitHub/harness-lab/testbed -type f -name "*.c" \| grep -v test \| grep -v lwip \|…` | 11 chars | no |
| 14 | shell | `ls -la /Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/main/` | 373 chars | no |
| 15 | read | `/Users/_iggnat_/Documents/GitHub/harness-lab/testbed/firmware/HANDOVER.md` | 6,631 chars | no |
| 16 | (answer) | | | |

**Final answer (start):** Based on the codegraph call-graph analysis, **`stage_move()` has 3,000 call sites across 18 files** in the following subsystems: - **motion** (trajectory, servo loop, axis control, gantry sync) - **calibration** (stage cal, encoder cal, mirror map) - **wafer_handling** (prealigner, robot arm, load lock) - **metrology** (overlay, interferometer, level sensor) - **thermal** (chuck temperature) - **vision** (focus scan…
