"""Turn the raw session traces into DIGEST.md: one line per model call.

Usage: python3 traces/make_digest.py   (run from the repo root or from traces/)
It only reads the trace files and changes nothing.
"""
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
NEEDLE = "safety_abort.c"


def squash(s, n=110):
    s = re.sub(r"\s+", " ", str(s)).strip()
    return s if len(s) <= n else s[: n - 1] + "…"


def cell(s):
    s = s.replace("|", "\\|")
    return f"`{s}`" if "`" not in s else s


def describe_input(args):
    if not isinstance(args, dict):
        return squash(args)
    for key in ("code", "command", "pattern", "query", "filePath", "file_path", "path", "function"):
        if key in args:
            extra = ""
            if key == "pattern" and ("path" in args or "include" in args):
                extra = f" in {args.get('path') or args.get('include')}"
            return squash(f"{args[key]}{extra}")
    return squash(json.dumps(args, ensure_ascii=False))


def text_of(content):
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    out = []
    for block in content:
        if isinstance(block, dict) and block.get("type") == "text":
            out.append(block.get("text", ""))
        elif isinstance(block, str):
            out.append(block)
    return "\n".join(out)


# ---------- readers: each returns (calls, final_answer); a call is a list of (tool, input, output_text)

def read_pi(path):
    lines = [json.loads(l) for l in open(path)]
    results = {}
    for e in lines:
        m = e.get("message") or {}
        if m.get("role") == "toolResult":
            results[m["toolCallId"]] = text_of(m.get("content"))
    calls, final = [], ""
    for e in lines:
        m = e.get("message") or {}
        if m.get("role") != "assistant":
            continue
        tools = [(b["name"], describe_input(b.get("arguments")), results.get(b["id"], ""))
                 for b in m["content"] if b.get("type") == "toolCall"]
        texts = [b["text"] for b in m["content"] if b.get("type") == "text"]
        calls.append(tools)
        if texts:
            final = "\n".join(texts)
    return calls, final


def read_claude_code(path):
    lines = [json.loads(l) for l in open(path)]
    results, order, blocks = {}, [], {}
    for e in lines:
        m = e.get("message") or {}
        if e.get("type") == "user" and isinstance(m.get("content"), list):
            for b in m["content"]:
                if b.get("type") == "tool_result":
                    results[b["tool_use_id"]] = text_of(b.get("content"))
        if e.get("type") == "assistant" and m.get("model") != "<synthetic>":
            if m["id"] not in blocks:
                order.append(m["id"])
                blocks[m["id"]] = []
            blocks[m["id"]].extend(m.get("content") or [])
    calls, final = [], ""
    for mid in order:
        tools = [(b["name"], describe_input(b.get("input")), results.get(b["id"], ""))
                 for b in blocks[mid] if b.get("type") == "tool_use"]
        texts = [b["text"] for b in blocks[mid] if b.get("type") == "text"]
        calls.append(tools)
        if texts:
            final = "\n".join(texts)
    return calls, final


def read_opencode(path):
    data = json.load(open(path))
    calls, final = [], ""
    for m in data["messages"]:
        if m.get("type") != "assistant":
            continue
        tools, texts = [], []
        for p in m.get("content") or []:
            if p.get("type") == "tool":
                state = p.get("state") or {}
                out = text_of(state.get("content")) or str(state.get("output") or state.get("error") or "")
                tools.append((p.get("name"), describe_input(state.get("input")), out))
            elif p.get("type") == "text":
                texts.append(p.get("text", ""))
        calls.append(tools)
        if texts:
            final = "\n".join(texts)
    return calls, final


# ---------- writer

def section(title, note, path, reader, needle):
    calls, final = reader(HERE / path)
    rows = ["| Call | Tool | Input (shortened) | Output size | Needle in output |",
            "|---|---|---|---|---|"]
    for i, tools in enumerate(calls, 1):
        if not tools:
            rows.append(f"| {i} | (answer) | | | |")
            continue
        for tool, inp, out in tools:
            hit = ("yes" if NEEDLE in out else "no") if needle else "n/a"
            rows.append(f"| {i} | {tool} | {cell(inp)} | {len(out):,} chars | {hit} |")
    answer = squash(final, 420)
    return "\n".join([f"## {title}", "", f"Trace: `traces/{path}`. {note}", "",
                      f"**Model calls:** {len(calls)}", "", *rows, "",
                      f"**Final answer (start):** {answer}", ""])


RUNS = [
    ("Step 1: Pi, Claude Haiku 5.5, CSI question", "Warm-up run on my firmware, no mock tool.",
     "step1-pi-session.jsonl", read_pi, False),
    ("Step 2: OpenCode, Claude Haiku 5.5, CSI question", "Same warm-up question in OpenCode.",
     "step2-opencode-session.json", read_opencode, False),
    ("Step 5: Pi, Claude Haiku 5.5, needle question",
     "The calls the script made to `find_callers` run inside `codemode` and are not in the session file. "
     "They are in the context meter log, `traces/step5-pi-context-meter.log`.",
     "step5-pi-session.jsonl", read_pi, True),
    ("Step 5: OpenCode, Claude Haiku 5.5, needle question", "",
     "step5-opencode-session.json", read_opencode, True),
    ("Step 5: Claude Code, Claude Haiku 5.5, needle question",
     "Model calls are counted per API response; one call can request several tools at once.",
     "step5-claude-code-session.jsonl", read_claude_code, True),
    ("Step 6: OpenCode, DeepSeek V4.1 Flash, needle question", "",
     "step6-opencode-deepseek.json", read_opencode, True),
    ("Step 6: OpenCode, Nemotron 3.5 Lightning, needle question", "",
     "step6-opencode-nemotron.json", read_opencode, True),
]

HEADER = """# Trace digest

One line per tool call, grouped by model call, generated from the raw traces by `traces/make_digest.py`. "Output size" is what the harness returned to the model for that call. "Needle" means the output contains `safety_abort.c`, the one safety caller of `stage_move()`.

Not digested here because they are already short and readable: `step5-pi-context-meter.log` (the context meter, one line per request and per tool result) and `step6-pi-deepseek-refused-meter.log` (Pi's single refused request). `step3-provider-payload.log` is one raw request body, read in full in Step 3 of the lab notes.
"""

if __name__ == "__main__":
    parts = [HEADER] + [section(*run) for run in RUNS]
    (HERE / "DIGEST.md").write_text("\n".join(parts))
    print("wrote", HERE / "DIGEST.md")
