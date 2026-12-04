import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { codexSandboxReadPaths } from "../src/codex-runtime.js";

describe("Codex runtime sandbox reads", () => {
  it("grants a standalone executable without granting its containing directory or symlinked helpers", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "scholarloom-codex-runtime-")));
    try {
      const executable = join(root, "codex");
      const secret = join(root, "private-credentials");
      writeFileSync(executable, "executable");
      writeFileSync(secret, "private");
      symlinkSync(secret, join(root, "codex-code-mode-host"));
      expect(codexSandboxReadPaths(executable)).toEqual([executable]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("allows the identified npm payload and rejects unrelated JavaScript launchers", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "scholarloom-codex-package-")));
    try {
      mkdirSync(join(root, "bin"));
      const executable = join(root, "bin", "codex.js");
      writeFileSync(executable, "launcher");
      writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@openai/codex" }));
      expect(codexSandboxReadPaths(executable)).toEqual([root]);
      writeFileSync(join(root, "package.json"), JSON.stringify({ name: "unrelated" }));
      expect(() => codexSandboxReadPaths(executable)).toThrow("codex-runtime-package-unsupported");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
