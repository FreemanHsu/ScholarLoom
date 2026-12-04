import { createRequire } from "node:module";

import { assertMcpToolsAvailable } from "./stdio-mcp-preflight.js";

const TSX_LOADER_PATH = createRequire(import.meta.url).resolve("tsx");

export function createVisualEvidenceMcpLaunch(serverPath: string, bindingPath: string, workspaceRoot: string) {
  const command = process.execPath;
  const args = ["--import", TSX_LOADER_PATH, serverPath];
  const environment = { SCHOLARLOOM_VISUAL_BINDING_FILE: bindingPath };
  return {
    codexConfig: `mcp_servers.visual={command=${JSON.stringify(command)},args=${JSON.stringify(args)},` +
      `env={SCHOLARLOOM_VISUAL_BINDING_FILE=${JSON.stringify(bindingPath)}},` +
      "required=true,startup_timeout_sec=10,tool_timeout_sec=30}",
    assertAvailable(signal: AbortSignal) {
      return assertMcpToolsAvailable({ command, args, environment, signal, cwd: workspaceRoot,
        requiredTools: ["budget_status", "inspect_pdf_page", "verify_text_citation"],
        serverName: "scholarloom-visual", failureCode: "discussion-capability-mcp-unavailable" });
    },
  };
}
