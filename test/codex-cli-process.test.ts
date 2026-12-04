import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CodexCliRunner } from "../src/adapters/codex-cli.js";

const originalPath = process.env.PATH;

async function fakeCodex(prefix: string, source: string | ((directory: string) => string)):
  Promise<{ directory: string; workspace: string; runtimeRoot: string }> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  const workspace = join(directory, "workspace");
  const runtimeRoot = join(directory, "runtime");
  await mkdir(workspace);
  await mkdir(runtimeRoot);
  const executable = join(directory, "codex");
  await writeFile(executable, `#!/usr/bin/env node
if (process.argv[2] === "--version") { process.stdout.write("codex-cli 0.145.0\\n"); process.exit(0); }
${typeof source === "string" ? source : source(directory)}`, "utf8");
  await chmod(executable, 0o700);
  process.env.PATH = `${directory}:${originalPath ?? ""}`;
  return { directory, workspace, runtimeRoot };
}

const selection = (signal: AbortSignal) => ({
  context: {} as never, material: {} as never, signal, onActivity() {},
});

describe("Codex child process lifecycle", () => {
  afterEach(() => { process.env.PATH = originalPath; });

  it("fails the turn instead of crashing the server when Codex writes a non-JSON stdout line", async () => {
    const { workspace, runtimeRoot } = await fakeCodex("scholarloom-codex-nonjson-", `
process.stdout.write("this is not jsonl\\n");
setInterval(() => {}, 1_000);
`);
    const started = Date.now();
    await expect(new CodexCliRunner({ canaries: false, runtimeRoot }).run({ attemptId: "job:nonjson", runEpoch: 1,
      workspaceRoot: workspace, question: "question", signal: new AbortController().signal, onActivity() {} }))
      .rejects.toThrow(/^agentic-codex-failed:.*:codex-jsonl-invalid$/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("fails the turn when recording activity throws, without an uncaught listener exception", async () => {
    const { workspace, runtimeRoot } = await fakeCodex("scholarloom-codex-activity-", `
process.stdout.write(JSON.stringify({ type: "turn.started" }) + "\\n");
setInterval(() => {}, 1_000);
`);
    await expect(new CodexCliRunner({ canaries: false, runtimeRoot }).run({ attemptId: "job:activity", runEpoch: 1,
      workspaceRoot: workspace, question: "question", signal: new AbortController().signal,
      onActivity() { throw new Error("SQLITE_BUSY: database is locked"); } }))
      .rejects.toThrow(/^agentic-codex-failed:.*:codex-activity-failed$/);
  });

  it("reports an early Codex exit instead of an unhandled stdin EPIPE", async () => {
    const { runtimeRoot } = await fakeCodex("scholarloom-codex-epipe-", "process.exit(3);\n");
    const largePage = "evidence ".repeat(1_000_000);
    await expect(new CodexCliRunner({ canaries: false, runtimeRoot }).runSummary({ paperId: "paper:epipe",
      title: "EPIPE", pages: [{ handle: "pdf-page:1", page: 1, text: largePage }] }))
      .rejects.toThrow(/paper-summary Codex failed \(3\)/);
  });

  it("escalates to SIGKILL when a canceled structured Codex run ignores SIGTERM", async () => {
    const { runtimeRoot } = await fakeCodex("scholarloom-codex-sigterm-", `
process.on("SIGTERM", () => {});
process.stdin.resume();
setInterval(() => {}, 1_000);
`);
    const controller = new AbortController();
    const run = new CodexCliRunner({ canaries: false, runtimeRoot }).select(selection(controller.signal));
    setTimeout(() => controller.abort(new Error("application-closing")), 200);
    const started = Date.now();
    await expect(run).rejects.toThrow("application-closing");
    expect(Date.now() - started).toBeLessThan(6_000);
  });

  it("does not launch Codex when the run was canceled before spawn", async () => {
    const { directory, runtimeRoot } = await fakeCodex("scholarloom-codex-preabort-", (root) =>
      `require("node:fs").writeFileSync(${JSON.stringify(join(root, "launched"))}, "launched");\n`);
    const marker = join(directory, "launched");
    const controller = new AbortController();
    controller.abort(new Error("user-canceled"));
    await expect(new CodexCliRunner({ canaries: false, runtimeRoot }).select(selection(controller.signal)))
      .rejects.toThrow("user-canceled");
    expect(existsSync(marker)).toBe(false);
  });
});
