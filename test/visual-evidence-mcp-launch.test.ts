import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { createVisualEvidenceMcpLaunch } from "../src/agent/visual-evidence-mcp-launch.js";
import { initializeDataRoot } from "../src/storage/layout.js";

it("discovers real evidence tools outside the application directory and rejects a broken binding", async () => {
  const directory = await mkdtemp(join(tmpdir(), "scholarloom-evidence-launch-"));
  try {
    const layout = initializeDataRoot(join(directory, "data"));
    const workspace = join(directory, "workspace");
    await mkdir(workspace);
    const bindingPath = join(directory, "binding.json");
    await writeFile(bindingPath, JSON.stringify({ dataRoot: layout.root, attemptId: "attempt:probe", runEpoch: 1 }),
      { mode: 0o600 });
    const serverPath = fileURLToPath(new URL("../src/agent/visual-evidence-mcp-server.ts", import.meta.url));
    const launch = createVisualEvidenceMcpLaunch(serverPath, bindingPath, workspace);
    await expect(launch.assertAvailable(new AbortController().signal)).resolves.toBeUndefined();
    await writeFile(bindingPath, "{}");
    await expect(launch.assertAvailable(new AbortController().signal))
      .rejects.toThrow("discussion-capability-mcp-unavailable");
    const controller = new AbortController();
    controller.abort(new Error("cancelled-probe"));
    await expect(launch.assertAvailable(controller.signal)).rejects.toThrow("cancelled-probe");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
