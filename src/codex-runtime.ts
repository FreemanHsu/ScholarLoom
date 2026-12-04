import { accessSync, constants, existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, isAbsolute } from "node:path";

export function resolveCodexExecutable(environment: NodeJS.ProcessEnv = process.env): string {
  for (const directory of (environment.PATH ?? "").split(":").filter(Boolean)) {
    const candidate = resolve(directory, "codex");
    try { accessSync(candidate, constants.X_OK); return candidate; } catch { /* Keep searching. */ }
  }
  throw new Error("renderer-isolation-unavailable");
}

export function codexSandboxReadPaths(executable: string): string[] {
  const actual = realpathSync(executable);
  if (actual.endsWith(".js")) {
    const root = dirname(dirname(actual));
    const homeFromRoot = relative(root, homedir());
    if (homeFromRoot === "" || (!homeFromRoot.startsWith("..") && !isAbsolute(homeFromRoot))) {
      throw new Error("codex-runtime-root-unsafe");
    }
    const protectedRoots = [process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      process.env.SCHOLARLOOM_DATA_ROOT ?? join(homedir(), "ScholarLoomData"), join(homedir(), ".ssh")];
    if (protectedRoots.some((path) => {
      const child = relative(root, resolve(path));
      return child === "" || (!child.startsWith("..") && !isAbsolute(child));
    })) throw new Error("codex-runtime-root-unsafe");
    const metadata = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown };
    if (metadata.name !== "@openai/codex") throw new Error("codex-runtime-package-unsupported");
    return [root];
  }
  const directory = dirname(actual);
  const helpers = [join(directory, "codex-code-mode-host"), join(directory, "rg"), join(directory, "..", "path", "rg")];
  return [actual, ...helpers.filter(existsSync).filter((path) => realpathSync(path) === resolve(path))];
}
