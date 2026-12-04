import { createRequire } from "node:module";

import { assertMcpToolsAvailable } from "./stdio-mcp-preflight.js";

const TSX_LOADER_PATH = createRequire(import.meta.url).resolve("tsx");
const REQUIRED_TOOLS = [
  "open_curated_source",
  "search_curated_knowledge",
  "verify_curated_citation",
] as const;

export type CuratedKnowledgeMcpLaunch = {
  codexConfig: string;
  assertAvailable(signal: AbortSignal): Promise<void>;
};

export function createCuratedKnowledgeMcpLaunch(serverPath: string, bindingPath: string): CuratedKnowledgeMcpLaunch {
  const command = process.execPath;
  const args = ["--import", TSX_LOADER_PATH, serverPath];
  const environment = { SCHOLARLOOM_CURATED_BINDING_FILE: bindingPath };
  return {
    codexConfig: `mcp_servers.curated={command=${JSON.stringify(command)},args=${JSON.stringify(args)},` +
      `env={SCHOLARLOOM_CURATED_BINDING_FILE=${JSON.stringify(bindingPath)}},` +
      "startup_timeout_sec=10,tool_timeout_sec=30}",
    assertAvailable(signal) {
      return assertMcpToolsAvailable({ command, args, environment, signal, cwd: process.cwd(),
        requiredTools: REQUIRED_TOOLS, serverName: "scholarloom-curated-knowledge",
        failureCode: "curated-mcp-capability-unavailable" });
    },
  };
}
