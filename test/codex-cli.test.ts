import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { assertDiscussionCapability, CodexCliRunner } from "../src/adapters/codex-cli.js";
import type { PaperOrganizationManifest } from "../src/agent/paper-organization.js";
import { initializeDataRoot } from "../src/storage/layout.js";

describe("CodexCliRunner Paper Summary contract", () => {
  it("reports a newer installed Codex CLI as version-compatible before the capability canary runs", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-codex-version-"));
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.145.0"; exit 0; fi
exit 1
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      expect(new CodexCliRunner().runtimeStatus()).toMatchObject({
        installedVersion: "0.145.0",
        minimumVersion: "0.144.6",
        versionStatus: "compatible",
        capabilityStatus: "not-run",
      });
    } finally { process.env.PATH = originalPath; }
  });

  it("uses the ChatGPT-account-compatible Codex model ID instead of the display alias", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-model-id-"));
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { process.stdout.write("codex-cli 0.145.0\\n"); process.exit(0); }
const model = args[args.indexOf("--model") + 1];
if (model === "sol") {
  process.stderr.write("The 'sol' model is not supported when using Codex with a ChatGPT account.");
  process.exit(1);
}
if (model !== "gpt-6.1-sol") process.exit(2);
const outputPath = args[args.indexOf("--output-last-message") + 1];
process.stdin.resume();
process.stdin.on("end", () => fs.writeFileSync(outputPath, JSON.stringify({
  sections: [
    { key: "overview", title: "概述", body: "正文 [pdf-page:1]" },
    { key: "core-ideas", title: "核心想法", body: "动机 [pdf-page:1]" },
    { key: "technical-implementation", title: "方法", body: "实现 [pdf-page:1]" },
    { key: "experiments-analysis", title: "实验", body: "结果 [pdf-page:1]" },
    { key: "summary-thoughts", title: "总结", body: "总结 [pdf-page:1]" }
  ],
  claims: [{ voice: "paper-evidence", claim: "有证据的结论", sourceHandle: "pdf-page:1" }],
  readStatus: "read"
})));
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      await expect(new CodexCliRunner({ canaries: false }).runSummary({
        paperId: "paper:model-id",
        title: "Model ID",
        pages: [{ handle: "pdf-page:1", page: 1, text: "evidence" }],
      })).resolves.toMatchObject({ readStatus: "read" });
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it("sends Paper Organization through the Codex-supported strict schema subset", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-organization-schema-"));
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { process.stdout.write("codex-cli 0.145.0\\n"); process.exit(0); }
const schema = JSON.parse(fs.readFileSync(args[args.indexOf("--output-schema") + 1], "utf8"));
if (JSON.stringify(schema).includes('"uniqueItems"')) {
  process.stderr.write("Invalid schema for response_format 'codex_output_schema': 'uniqueItems' is not permitted.");
  process.exit(1);
}
const hasEmptyEnum = (value) => value && typeof value === "object" &&
  ((Array.isArray(value.enum) && value.enum.length === 0) ||
    Object.values(value).some(hasEmptyEnum));
if (hasEmptyEnum(schema)) {
  process.stderr.write("schema is invalid: enum must NOT have fewer than 1 items");
  process.exit(1);
}
const recommendedSchemas = schema.properties.primary.properties.recommendedTopicId.anyOf ?? [];
const recommendedTopicId = recommendedSchemas.flatMap((candidate) => candidate.enum ?? [])[0] ?? null;
const outputPath = args[args.indexOf("--output-last-message") + 1];
process.stdin.resume();
process.stdin.on("end", () => fs.writeFileSync(outputPath, JSON.stringify({
  coreProblem: "学习可迁移视觉表征。",
  mainContribution: "证明生成式预训练可迁移。",
  primary: {
    outcome: recommendedTopicId ? "proposal" : "no-fit",
    recommendedTopicId,
    rationale: recommendedTopicId ? "核心问题属于视觉表征学习。" : "当前没有可用 Research Direction。",
    alternatives: []
  },
  secondary: { outcome: "not-needed", candidates: [] },
  usage: { status: "unavailable", inputTokens: null, cachedInputTokens: null,
    outputTokens: null, totalTokens: null }
})));
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    const direction = {
      topicId: "topic:vision-learning", title: "Vision Learning", aliases: [],
      scope: "研究视觉表征学习。", revisionId: "topic:vision-learning:r1",
      markdownHash: "direction-hash", semanticHash: "semantic-hash",
    };
    const context: PaperOrganizationManifest = {
      contractVersion: "paper-organization.v1", scope: "all",
      requestedSections: ["primary", "secondary"],
      paper: { id: "paper:fixture", versionId: "paper-version:fixture:v1",
        title: "Video Models Learn Vision", authors: ["Ada Fixture"],
        externalIdentities: ["arxiv:2601.00001"] },
      summary: { revisionId: "summary:fixture:r1", markdownHash: "summary-hash",
        sections: [{ key: "overview", title: "概述", body: "视觉表征学习。" }] },
      organization: { aliases: [], directions: [] },
      paperManifest: { path: "library/papers/fixture/paper.md", hash: "paper-hash" },
      catalogSnapshotId: "catalog:fixture", catalogHash: "catalog-hash",
      promptHash: "prompt-hash", schemaHash: "schema-hash", skillHash: "skill-hash",
      lockedPrimaryTopicId: null,
    };
    try {
      await expect(new CodexCliRunner({ canaries: false }).analyze({
        context,
        directions: [direction], signal: new AbortController().signal, onActivity() {},
      })).resolves.toMatchObject({
        primary: { recommendedTopicId: direction.topicId },
        secondary: { outcome: "not-needed" },
      });
      await expect(new CodexCliRunner({ canaries: false }).analyze({
        context: { ...context, catalogSnapshotId: "catalog:empty", catalogHash: "catalog-empty" },
        directions: [], signal: new AbortController().signal, onActivity() {},
      })).resolves.toMatchObject({
        primary: { outcome: "no-fit", recommendedTopicId: null, alternatives: [] },
        secondary: { outcome: "not-needed", candidates: [] },
      });
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it("accepts a newer CLI for Paper Summary only after its structured launch canary passes", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-fake-codex-"));
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { process.stdout.write("codex-cli 0.145.0\\n"); process.exit(0); }
if (args[0] === "exec" && args.includes("--help")) {
  process.stdout.write("--strict-config --ephemeral --skip-git-repo-check --ignore-user-config --ignore-rules --json --cd --model --output-schema --output-last-message");
  process.exit(0);
}
if (args[0] === "sandbox") {
  const configs = args.flatMap((arg, index) => args[index - 1] === "-c" ? [arg] : []);
  if (!args.includes("-P") || !args.includes("scholarloom-structured")) process.exit(38);
  if (!configs.includes('default_permissions="scholarloom-structured"')) process.exit(37);
  if (!configs.some((value) => value.includes("permissions.scholarloom-structured=") &&
    value.includes('":root"="deny"') && value.includes('network={enabled=false}'))) process.exit(36);
  process.exit(0);
}
	const schemaPath = args[args.indexOf("--output-schema") + 1];
	const outputPath = args[args.indexOf("--output-last-message") + 1];
	if (!args.includes("--strict-config") || args.includes("--sandbox")) process.exit(35);
	if (!fs.existsSync(args[args.indexOf("--cd") + 1] + "/CANARY")) process.exit(33);
	if (args[args.indexOf("--model") + 1] !== "gpt-6.1-sol") process.exit(39);
	const configValues = args.flatMap((arg, index) => args[index - 1] === "-c" ? [arg] : []);
	if (!configValues.includes('model_reasoning_effort="high"')) process.exit(40);
	if (!configValues.includes('default_permissions="scholarloom-structured"')) process.exit(34);
	if (!configValues.includes('shell_environment_policy.inherit="core"')) process.exit(32);
	if (!configValues.some((value) => value.includes("shell_environment_policy.exclude=") &&
	  value.includes("*PROXY*") && value.includes("*TOKEN*"))) process.exit(31);
	const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
const allowed = schema.properties.claims.items.properties.sourceHandle.enum;
if (JSON.stringify(allowed) !== JSON.stringify(["pdf-page:1", "pdf-page:2"])) process.exit(41);
let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { prompt += chunk; });
process.stdin.on("end", () => {
  if (!prompt.includes("claims[].sourceHandle 必须逐字等于一个 Allowed context manifest handle")) process.exit(42);
  if (!prompt.includes("所有 Agent 评价都不要放入 claims")) process.exit(43);
  fs.writeFileSync(outputPath, JSON.stringify({
    sections: [
      { key: "overview", title: "概述", body: "正文 [pdf-page:1]" },
      { key: "core-ideas", title: "核心想法", body: "动机 [pdf-page:1]" },
      { key: "technical-implementation", title: "方法", body: "实现 [pdf-page:1]" },
      { key: "experiments-analysis", title: "实验", body: "结果 [pdf-page:2]" },
      { key: "summary-thoughts", title: "总结", body: "总结 [pdf-page:2]" }
    ],
    claims: [{ voice: "paper-evidence", claim: "有证据的结论", sourceHandle: "pdf-page:1" }],
    readStatus: "read"
  }));
});
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      const runner = new CodexCliRunner();
      const result = await runner.runSummary({
        paperId: "paper:fixture",
        title: "Fixture",
        pages: [
          { handle: "pdf-page:1", page: 1, text: "第一页" },
          { handle: "pdf-page:2", page: 2, text: "第二页" },
        ],
      });
      expect(result.claims).toEqual([
        { voice: "paper-evidence", claim: "有证据的结论", sourceHandle: "pdf-page:1" },
      ]);
      expect(runner.runtimeStatus()).toMatchObject({
        installedVersion: "0.145.0",
        versionStatus: "compatible",
        capabilityStatus: "partial",
        capabilityChecks: {
          structured: { status: "passed" },
          agenticEvidence: { status: "not-run" },
        },
      });
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it("keeps Takeaway generation out of the strict Paper answer schema", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-fake-chat-codex-"));
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const schemaPath = args[args.indexOf("--output-schema") + 1];
const outputPath = args[args.indexOf("--output-last-message") + 1];
const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
if (schema.properties.proposedTakeaways || schema.required.includes("proposedTakeaways")) process.exit(44);
process.stdin.resume();
process.stdin.on("end", () => fs.writeFileSync(outputPath, JSON.stringify({
  answer: "fixture answer",
  citations: []
})));
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      await expect(new CodexCliRunner({ canaries: false }).runChat!({
        paperId: "paper:fixture",
        conversationId: "conversation:fixture",
        content: "question",
        sources: [{ handle: "pdf-page:1", type: "pdf", text: "evidence", locator: "p. 1" }],
      })).resolves.toMatchObject({ answer: "fixture answer" });
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it("fails closed before a structured launch when Codex CLI is below the minimum", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-old-codex-"));
    const executable = join(directory, "codex");
    const launchMarker = join(directory, "launched");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { process.stdout.write("codex-cli 0.144.5\\n"); process.exit(0); }
if (args[0] === "exec" && args.includes("--help")) process.exit(0);
fs.writeFileSync(${JSON.stringify(launchMarker)}, "launched");
process.exit(0);
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      const runner = new CodexCliRunner();
      await expect(runner.runSummary({
        paperId: "paper:old-cli",
        title: "Old CLI",
        pages: [{ handle: "pdf-page:1", page: 1, text: "evidence" }],
      })).rejects.toThrow("structured-capability-version-uncertified:0.144.5");
      await expect(readFile(launchMarker, "utf8")).rejects.toThrow();
      expect(runner.runtimeStatus()).toMatchObject({
        installedVersion: "0.144.5",
        versionStatus: "below-minimum",
        capabilityStatus: "failed",
      });
    } finally { process.env.PATH = originalPath; }
  });

  it("launches one strict workspace-scoped Agentic Evidence exec and normalizes JSONL activity", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-fake-agentic-codex-"));
    const workspace = join(directory, "workspace");
    const runtimeRoot = join(directory, "runtime");
    await import("node:fs/promises").then(({ mkdir }) => mkdir(workspace));
    await mkdir(runtimeRoot);
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
	if (args[0] !== "exec" || !args.includes("--strict-config") || args.includes("--sandbox")) process.exit(51);
	const configValues = args.flatMap((arg, index) => args[index - 1] === "-c" ? [arg] : []);
	if (args[args.indexOf("--model") + 1] !== "gpt-6.1-sol") process.exit(58);
	if (!configValues.includes('model_reasoning_effort="medium"')) process.exit(59);
	if (!configValues.includes('default_permissions="scholarloom-evidence"')) process.exit(54);
if (!configValues.some((value) => value.includes('permissions.scholarloom-evidence=') &&
  value.includes('":root"="deny"') && value.includes('":minimal"="read"') &&
  value.includes('":workspace_roots"={"."="read"}') && value.includes('network={enabled=false}'))) process.exit(55);
if (args.includes("resume") || args[args.indexOf("--cd") + 1] !== ${JSON.stringify(workspace)}) process.exit(52);
if (process.env.SCHOLARLOOM_FAKE_TOKEN !== "model-auth-sentinel") process.exit(53);
if (!configValues.some((value) => value.includes('shell_environment_policy.exclude=') &&
  value.includes('*PROXY*') && value.includes('*TOKEN*'))) process.exit(57);
if (!process.env.TMPDIR?.startsWith(${JSON.stringify(`${runtimeRoot}/`)})) process.exit(56);
const output = args[args.indexOf("--output-last-message") + 1];
process.stdout.write(JSON.stringify({ type: "turn.started" }) + "\\n");
process.stdout.write(JSON.stringify({ type: "item.completed", item: { type: "command_execution", command: "rg user-secret-quote paper" } }) + "\\n");
fs.writeFileSync(output, JSON.stringify({ answer: "grounded", groundingStatus: "answered",
  citations: [{ kind: "text", path: "paper/pages/page-0001.md", lineStart: 10, lineEnd: 10, quote: "evidence" }],
  usage: { status: "reported", inputTokens: 10, cachedInputTokens: 2, outputTokens: 3, totalTokens: 13 } }));
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    const originalHttpProxy = process.env.HTTP_PROXY;
    const originalNoProxy = process.env.NO_PROXY;
    const originalFakeToken = process.env.SCHOLARLOOM_FAKE_TOKEN;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    process.env.HTTP_PROXY = "http://should-be-scrubbed.invalid";
    process.env.NO_PROXY = "should-also-be-scrubbed.invalid";
    process.env.SCHOLARLOOM_FAKE_TOKEN = "model-auth-sentinel";
    const activities: string[] = [];
    try {
      const result = await new CodexCliRunner({ canaries: false, runtimeRoot }).run({ attemptId: "job:1", runEpoch: 1,
        workspaceRoot: workspace, question: "question", signal: new AbortController().signal,
        onActivity(activity) { activities.push(`${activity.type}:${activity.text}`); } });
      expect(result).toMatchObject({ answer: "grounded", citations: [{ quote: "evidence" }], usage: { totalTokens: 13 } });
      expect(activities).toEqual(expect.arrayContaining([expect.stringMatching(/^started:/), expect.stringMatching(/^command:/)]));
      expect(activities.join(" ")).not.toContain("user-secret-quote");
    } finally {
      process.env.PATH = originalPath;
      restoreEnvironment("HTTP_PROXY", originalHttpProxy);
      restoreEnvironment("NO_PROXY", originalNoProxy);
      restoreEnvironment("SCHOLARLOOM_FAKE_TOKEN", originalFakeToken);
    }
  });

  it("accepts a visual citation without requiring a fabricated text quote", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-fake-visual-codex-"));
    const workspace = join(directory, "workspace");
    const runtimeRoot = join(directory, "runtime");
    await mkdir(workspace);
    await mkdir(runtimeRoot);
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const output = args[args.indexOf("--output-last-message") + 1];
const schema = JSON.parse(fs.readFileSync(args[args.indexOf("--output-schema") + 1], "utf8"));
const citationBranches = schema.properties.citations.items.anyOf;
if (!citationBranches.every((branch) => branch.properties.kind.type === "string")) process.exit(58);
process.stdin.resume();
process.stdin.on("end", () => fs.writeFileSync(output, JSON.stringify({
  answer: "the orange bar is tallest", groundingStatus: "answered",
  citations: [{ kind: "visual", sourceId: "artifact:pdf:fixture", page: 2,
    imageHash: "${"a".repeat(64)}", observation: "The orange bar labelled B is tallest." }],
  usage: { status: "unavailable", inputTokens: null, cachedInputTokens: null,
    outputTokens: null, totalTokens: null }
})));
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      const result = await new CodexCliRunner({ canaries: false, runtimeRoot }).run({
        attemptId: "job:visual", runEpoch: 1, workspaceRoot: workspace, question: "question",
        signal: new AbortController().signal, onActivity() {},
      });
      expect(result.citations).toEqual([{ kind: "visual", sourceId: "artifact:pdf:fixture", page: 2,
        imageHash: "a".repeat(64), observation: "The orange bar labelled B is tallest." }]);
    } finally { process.env.PATH = originalPath; }
  });

  it("surfaces a sanitized Codex JSONL failure code when stderr is empty", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-fake-jsonl-failure-"));
    const workspace = join(directory, "workspace");
    const runtimeRoot = join(directory, "runtime");
    await mkdir(workspace);
    await mkdir(runtimeRoot);
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => {
  process.stdout.write(JSON.stringify({ type: "error", message: JSON.stringify({ error: {
    code: "invalid_json_schema", message: "sensitive raw provider detail" } }) }) + "\\n");
  process.exit(1);
});
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      let failure = "";
      try {
        await new CodexCliRunner({ canaries: false, runtimeRoot }).run({ attemptId: "job:jsonl-failure", runEpoch: 1,
          workspaceRoot: workspace, question: "question", signal: new AbortController().signal, onActivity() {} });
      } catch (error) { failure = error instanceof Error ? error.message : String(error); }
      expect(failure).toBe("agentic-codex-failed:1:invalid-json-schema");
      expect(failure).not.toContain("sensitive raw provider detail");
    } finally { process.env.PATH = originalPath; }
  });

  it("registers the evidence preflight and visual shim over stdio in the same strict exec", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-fake-visual-mcp-"));
    const layout = initializeDataRoot(join(directory, "data"));
    const workspace = join(directory, "workspace");
    await mkdir(workspace);
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const args = process.argv.slice(2);
const configs = args.flatMap((arg, index) => args[index - 1] === "-c" ? [arg] : []);
if (!configs.includes('approval_policy="never"')) process.exit(61);
const visual = configs.find((value) => value.startsWith("mcp_servers.visual="));
if (!visual || !visual.includes("visual-evidence-mcp-server.ts") || !visual.includes("command=")) process.exit(62);
if (visual.includes("http") || visual.includes("filesystem") || visual.includes("search")) process.exit(63);
if (process.env.SCHOLARLOOM_VISUAL_BINDING_FILE) process.exit(74);
if (!visual.includes("required=true")) process.exit(73);
const bindingMatch = /env=\\{SCHOLARLOOM_VISUAL_BINDING_FILE=("(?:[^"\\\\]|\\\\.)*")\\}/.exec(visual);
if (!bindingMatch) process.exit(75);
const binding = JSON.parse(bindingMatch[1]);

if (!binding || !fs.existsSync(binding)) process.exit(64);
const parsed = JSON.parse(fs.readFileSync(binding, "utf8"));
if (parsed.attemptId !== "job:visual-mcp" || parsed.runEpoch !== 7) process.exit(65);
const commandMatch = /command=("(?:[^"\\\\]|\\\\.)*")/.exec(visual);
const argsMatch = /args=(\\[[^\\]]*\\])/.exec(visual);
if (!commandMatch || !argsMatch) process.exit(78);
const mcp = spawn(JSON.parse(commandMatch[1]), JSON.parse(argsMatch[1]), {
  cwd: args[args.indexOf("--cd") + 1],
  env: { ...process.env, SCHOLARLOOM_VISUAL_BINDING_FILE: binding },
  stdio: ["pipe", "pipe", "pipe"],
});
let buffer = "";
let stderr = "";
const pending = new Map();
mcp.stdout.on("data", (chunk) => {
  buffer += chunk.toString();
  const lines = buffer.split("\\n");
  buffer = lines.pop();
  for (const line of lines) {
    if (!line) continue;
    const response = JSON.parse(line);
    pending.get(response.id)?.(response);
    pending.delete(response.id);
  }
});
mcp.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
function request(id, method, params) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("mcp-timeout:" + stderr)), 5_000);
    pending.set(id, (response) => { clearTimeout(timer); resolve(response); });
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n");
  });
}
const output = args[args.indexOf("--output-last-message") + 1];
process.stdin.resume();
process.stdin.on("end", async () => {
  try {
    await request(1, "initialize", { protocolVersion: "2024-11-05", capabilities: {},
      clientInfo: { name: "fixture-codex", version: "1" } });
    const listed = await request(2, "tools/list", {});
    const names = listed.result?.tools?.map((tool) => tool.name).sort();
    if (JSON.stringify(names) !== JSON.stringify([
      "budget_status", "inspect_pdf_page", "verify_text_citation",
    ])) throw new Error("mcp-tools-missing");
    fs.writeFileSync(output, JSON.stringify({ answer: "insufficient",
      groundingStatus: "insufficient_evidence", citations: [], usage: { status: "unavailable",
      inputTokens: null, cachedInputTokens: null, outputTokens: null, totalTokens: null } }));
  } catch (error) {
    process.stderr.write(String(error));
    process.exitCode = 79;
  } finally { mcp.kill("SIGTERM"); }
});
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      await expect(new CodexCliRunner({ canaries: false, runtimeRoot: layout.tmpRoot, storageLayout: layout }).run({
        attemptId: "job:visual-mcp", runEpoch: 7, workspaceRoot: workspace, question: "question",
        signal: new AbortController().signal, onActivity() {},
      })).resolves.toMatchObject({ groundingStatus: "insufficient_evidence" });
      await expect(readdir(join(layout.tmpRoot, "visual-bindings"))).resolves.toEqual([]);
    } finally { process.env.PATH = originalPath; }
  });

  it("fails before generating an answer when the evidence MCP cannot open its database", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-evidence-capability-failure-"));
    const originalPath = process.env.PATH;
    try {
      const layout = initializeDataRoot(join(directory, "data"));
      const workspace = join(directory, "workspace");
      await mkdir(workspace);
      const executable = join(directory, "codex");
      const marker = join(directory, "generation-started");
      await writeFile(executable, `#!/usr/bin/env node
if (process.argv.includes("--version")) { console.log("codex-cli 0.145.0"); process.exit(0); }
require("node:fs").writeFileSync(${JSON.stringify(marker)}, "started");
process.exit(79);
`, { mode: 0o700 });
      process.env.PATH = `${directory}:${originalPath ?? ""}`;
      await mkdir(layout.databasePath);
      await expect(new CodexCliRunner({ canaries: false, runtimeRoot: layout.tmpRoot, storageLayout: layout }).run({
        attemptId: "attempt:broken-mcp", runEpoch: 1, workspaceRoot: workspace, question: "question",
        signal: new AbortController().signal, onActivity() {},
      })).rejects.toThrow("discussion-capability-mcp-unavailable");
      await expect(readFile(marker)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readdir(join(layout.tmpRoot, "visual-bindings"))).resolves.toEqual([]);
    } finally {
      process.env.PATH = originalPath;
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("registers invocation-local curated tools and accepts a citation-free model fallback", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-fake-curated-mcp-"));
    const layout = initializeDataRoot(join(directory, "data"));
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const args = process.argv.slice(2);
const configs = args.flatMap((arg, index) => args[index - 1] === "-c" ? [arg] : []);
if (!configs.includes('approval_policy="never"')) process.exit(71);
const curated = configs.find((value) => value.startsWith("mcp_servers.curated="));
if (!curated || !curated.includes("curated-knowledge-mcp-server.ts") || !curated.includes("command=")) process.exit(72);
if (!configs.some((value) => value.includes("shell_environment_policy.exclude=") &&
  value.includes("*SCHOLARLOOM_CURATED*"))) process.exit(73);
if (process.env.SCHOLARLOOM_CURATED_BINDING_FILE) process.exit(74);
const bindingMatch = /env=\\{SCHOLARLOOM_CURATED_BINDING_FILE=("(?:[^"\\\\]|\\\\.)*")\\}/.exec(curated);
if (!bindingMatch) process.exit(75);
const binding = JSON.parse(bindingMatch[1]);
if (!fs.existsSync(binding)) process.exit(76);
const parsed = JSON.parse(fs.readFileSync(binding, "utf8"));
if (parsed.attemptId !== "attempt:curated" || parsed.jobRunId !== "job:curated" || parsed.runEpoch !== 1) process.exit(77);
const commandMatch = /command=("(?:[^"\\\\]|\\\\.)*")/.exec(curated);
const argsMatch = /args=(\\[[^\\]]*\\])/.exec(curated);
if (!commandMatch || !argsMatch) process.exit(78);
const mcp = spawn(JSON.parse(commandMatch[1]), JSON.parse(argsMatch[1]), {
  cwd: args[args.indexOf("--cd") + 1],
  env: { ...process.env, SCHOLARLOOM_CURATED_BINDING_FILE: binding },
  stdio: ["pipe", "pipe", "pipe"],
});
let buffer = "";
let stderr = "";
const pending = new Map();
mcp.stdout.on("data", (chunk) => {
  buffer += chunk.toString();
  const lines = buffer.split("\\n");
  buffer = lines.pop();
  for (const line of lines) {
    if (!line) continue;
    const response = JSON.parse(line);
    pending.get(response.id)?.(response);
    pending.delete(response.id);
  }
});
mcp.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
function request(id, method, params) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("mcp-timeout:" + stderr)), 5_000);
    pending.set(id, (response) => { clearTimeout(timer); resolve(response); });
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n");
  });
}
const output = args[args.indexOf("--output-last-message") + 1];
process.stdin.resume();
process.stdin.on("end", async () => {
  try {
    const initialized = await request(1, "initialize", { protocolVersion: "2024-11-05", capabilities: {},
      clientInfo: { name: "fixture-codex", version: "1" } });
    if (initialized.error) throw new Error("mcp-initialize-failed");
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\\n");
    const listed = await request(2, "tools/list", {});
    const names = listed.result?.tools?.map((tool) => tool.name).sort();
    if (JSON.stringify(names) !== JSON.stringify([
      "open_curated_source", "search_curated_knowledge", "verify_curated_citation",
    ])) throw new Error("mcp-tools-missing");
    mcp.kill("SIGTERM");
    fs.writeFileSync(output, JSON.stringify({
      answerBasis: "model-knowledge", coverage: "none", directAnswer: "知识库没有可用证据，这是通用回答。",
      claims: [], disagreements: [], unknowns: [], citations: [],
      retrievalSummary: { searched: false, queryCount: 0, candidateCount: 0, openedSourceCount: 0,
        usedSourceCount: 0, budgetExhausted: false, projectionStale: false, lastSuccessfulAt: null }
    }));
  } catch (error) {
    mcp.kill("SIGTERM");
    process.stderr.write(String(error));
    process.exit(79);
  }
});
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      const runner = new CodexCliRunner({ canaries: false, runtimeRoot: layout.tmpRoot, storageLayout: layout });
      await expect(runner.answer({
        question: "uncovered", conversation: [], attemptId: "attempt:curated", jobRunId: "job:curated",
        runEpoch: 1, signal: new AbortController().signal,
      })).resolves.toMatchObject({ answerBasis: "model-knowledge", citations: [],
        retrievalSummary: { searched: false } });
      expect(runner.runtimeStatus().capabilityChecks.agenticCurated.status).toBe("passed");
      await expect(readdir(join(layout.tmpRoot, "curated-bindings"))).resolves.toEqual([]);
    } finally { process.env.PATH = originalPath; }
  }, 10_000);

  it("fails closed before generation when invocation-local curated tools cannot start", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-curated-capability-failure-"));
    const layout = initializeDataRoot(join(directory, "data"));
    const executable = join(directory, "codex");
    await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { process.stdout.write("codex-cli 0.145.0\\n"); process.exit(0); }
const output = args[args.indexOf("--output-last-message") + 1];
process.stdin.resume();
process.stdin.on("end", () => fs.writeFileSync(output, JSON.stringify({
  answerBasis: "model-knowledge", coverage: "none", directAnswer: "不应生成", claims: [],
  disagreements: [], unknowns: [], citations: [], retrievalSummary: { searched: false, queryCount: 0,
    candidateCount: 0, openedSourceCount: 0, usedSourceCount: 0, budgetExhausted: false,
    projectionStale: false, lastSuccessfulAt: null }
})));
`, "utf8");
    await chmod(executable, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      const runner = new CodexCliRunner({ canaries: false, storageLayout: layout,
        curatedKnowledgeLimits: { searchCalls: 9 } });
      await expect(runner.answer({ question: "ADEPT", conversation: [], attemptId: "attempt:invalid-limit",
        jobRunId: "job:invalid-limit", runEpoch: 1, signal: new AbortController().signal }))
        .rejects.toThrow("curated-mcp-capability-unavailable");
      expect(runner.runtimeStatus().capabilityChecks.agenticCurated.status).toBe("failed");
    } finally { process.env.PATH = originalPath; }
  }, 10_000);

  it("accepts a newer Codex CLI after running the launch canary through the same native permission profile", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-sandbox-codex-path-"));
    const workspace = join(directory, "workspace");
    await import("node:fs/promises").then(({ mkdir }) => mkdir(workspace));
    await writeFile(join(workspace, "MANIFEST.json"), "{}", "utf8");
    const codex = join(directory, "codex");
    const canaryLog = join(directory, "canary.log");
    await writeFile(codex, `#!/bin/sh
	if [ "$1" = "--version" ]; then echo "codex-cli 0.145.0"; exit 0; fi
if [ "$1" = "exec" ]; then echo --strict-config --json --output-schema; exit 0; fi
if [ "$1" = "sandbox" ]; then
  printf '%s\\n' "$@" > ${JSON.stringify(canaryLog)}
  case " $* " in *" -P scholarloom-evidence "*) ;; *) exit 72 ;; esac
  case " $* " in *" default_permissions=\\\"scholarloom-evidence\\\" "*) ;; *) exit 73 ;; esac
  case " $* " in *" permissions.scholarloom-evidence="*) ;; *) exit 74 ;; esac
  case " $* " in *" shell_environment_policy.inherit="*) ;; *) exit 75 ;; esac
  case " $* " in *" shell_environment_policy.exclude="*) ;; *) exit 76 ;; esac
  case " $* " in *"MANIFEST.json"*) ;; *) exit 77 ;; esac
  case " $* " in *"parent-write-canary"*) ;; *) exit 78 ;; esac
  case " $* " in *"127.0.0.1"*) ;; *) exit 79 ;; esac
  case " $* " in *"example.com"*) ;; *) exit 80 ;; esac
  exit 0
fi
exit 70
`, "utf8");
    await chmod(codex, 0o700);
    const originalPath = process.env.PATH;
    process.env.PATH = `${directory}:${originalPath ?? ""}`;
    try {
      await expect(assertDiscussionCapability({ workspaceRoot: workspace, runDirectory: directory })).resolves.toBeUndefined();
      await expect(readFile(canaryLog, "utf8")).resolves.toMatch(/sandbox[\s\S]*scholarloom-evidence/);
    } finally { process.env.PATH = originalPath; }
  });

  it("cleans the Attempt run directory when the Codex executable is unavailable", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-missing-codex-"));
    const workspace = join(directory, "workspace");
    const runtimeRoot = join(directory, "runtime");
    await Promise.all([mkdir(workspace), mkdir(runtimeRoot)]);
    const originalPath = process.env.PATH;
    process.env.PATH = "";
    try {
      await expect(new CodexCliRunner({ canaries: false, runtimeRoot }).run({
        attemptId: "job:missing", runEpoch: 1, workspaceRoot: workspace, question: "question",
        signal: new AbortController().signal, onActivity() {},
      })).rejects.toThrow("discussion-capability-executable-unavailable:codex");
      await expect(readdir(runtimeRoot)).resolves.toEqual([]);
    } finally { process.env.PATH = originalPath; }
  });

  it("fails closed when the private runtime root is accessible by another account", async () => {
    const runtimeRoot = await mkdtemp(join(process.cwd(), ".scholarloom-shared-runtime-"));
    await chmod(runtimeRoot, 0o750);
    try {
      await expect(new CodexCliRunner({ runtimeRoot }).run({
        attemptId: "job:shared", runEpoch: 1, workspaceRoot: process.cwd(), question: "question",
        signal: new AbortController().signal, onActivity() {},
      })).rejects.toThrow("discussion-runtime-root-permissions");
    } finally { await rm(runtimeRoot, { recursive: true, force: true }); }
  });
});

function restoreEnvironment(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
