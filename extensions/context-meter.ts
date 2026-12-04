import {appendFileSync} from "node:fs";
import {join} from "node:path";
import {CONFIG_DIR_NAME, type ExtensionAPI} from "@earendil-works/pi-coding-agent";

export default function(pi: ExtensionAPI) {
    const logFile = join (process.cwd(), CONFIG_DIR_NAME, "context-meter.log");
    let call = 0;

    function log(line: string){
        appendFileSync(logFile, line + "\n");
    }

    pi.on("before_provider_request", (event, ctx) => {

    call += 1;
    const payload = event.payload as { system?: unknown; tools?: unknown[]; messages?: unknown[] };

    const systemChars = JSON.stringify(payload.system ?? "").length;
    const toolsChars = JSON.stringify(payload.tools ?? []).length;
    const messagesChars = JSON.stringify(payload.messages ?? []).length;
    const toolCount = payload.tools?.length ?? 0;
    const messageCount = payload.messages?.length ?? 0;
    const tokens = ctx.getContextUsage()?.tokens ?? "unknown";

    log(`call ${call}: system ${systemChars} chars | tools ${toolCount} defs, ${toolsChars} chars | messages ${messageCount}, ${messagesChars} chars | Pi estimate ${tokens} tokens`);

});

    pi.on("tool_result", (event) => {

        let chars = 0;
        let needle = false;

        for (const block of event.content) {
            if (block.type === "text") {
                chars += block.text.length;
                if (block.text.includes("safety_abort.c")) {
                    needle = true;
                }
            }
        }

        const where = event.parentToolCallId ? "inside a script, not sent to the model" : "sent to the model";
        log(`   tool ${event.toolName}: ${chars} chars, ${where}${needle ? ", NEEDLE" : ""}`);
        
    });
    
}


