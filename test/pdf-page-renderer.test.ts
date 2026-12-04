import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { createRendererSandbox, PdfPageRenderer } from "../src/storage/pdf-page-renderer.js";

describe("PdfPageRenderer", () => {
  it("renders one requested page deterministically in an isolated child", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.addPage([320, 240]).drawText("page one", { x: 24, y: 180, font });
    const page = pdf.addPage([320, 240]);
    page.drawRectangle({ x: 40, y: 40, width: 80, height: 140, color: rgb(1, 0.5, 0) });
    page.drawText("B", { x: 70, y: 20, font });
    const bytes = Buffer.from(await pdf.save({ useObjectStreams: false }));
    const sourceHash = createHash("sha256").update(bytes).digest("hex");
    const renderer = new PdfPageRenderer();

    const first = await renderer.render({ artifactId: "artifact:pdf:fixture", contentHash: sourceHash, bytes }, 2);
    const second = await renderer.render({ artifactId: "artifact:pdf:fixture", contentHash: sourceHash, bytes }, 2);

    expect(first.imageBytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(first.imageHash).toBe(createHash("sha256").update(first.imageBytes).digest("hex"));
    expect(second.imageHash).toBe(first.imageHash);
    expect(second.imageBytes).toEqual(first.imageBytes);
    expect(first.descriptor).toMatchObject({ page: 2, pageCount: 2, pixelWidth: 640, pixelHeight: 480,
      rendererName: "pdfjs-napi-canvas", rendererVersion: "6.1.200+1.0.2",
      isolation: process.platform === "linux" ? "linux-codex" : "macos-seatbelt" });
  });

  it("protects host files and denies sibling reads and loopback connections while scrubbing credentials", async () => {
    const directory = await mkdtemp(join(tmpdir(), "scholarloom-renderer-isolation-"));
    const childPath = join(directory, "probe.mjs");
    const protectedPath = join(directory, "protected");
    const outputPath = join(directory, "forbidden-output");
    const server = createServer((socket) => socket.end());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("invalid-test-listener");
    await writeFile(protectedPath, "private sibling");
    await writeFile(childPath, `
import { readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
const result = {};
try { readFileSync(process.argv[2]); result.read = true; } catch { result.read = false; }
try { writeFileSync(process.argv[3], "forbidden"); result.write = true; } catch { result.write = false; }
result.network = await new Promise((resolve) => {
  const socket = connect(Number(process.argv[4]), "127.0.0.1");
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
  socket.setTimeout(1500, () => { socket.destroy(); resolve("timeout"); });
});
result.credentials = Object.keys(process.env).some((key) => /secret|token|proxy|key/i.test(key));
process.stdout.write(JSON.stringify(result));
`, "utf8");
    const previousSecret = process.env.SCHOLARLOOM_TEST_SECRET;
    process.env.SCHOLARLOOM_TEST_SECRET = "must not reach child";
    try {
      const launch = createRendererSandbox(childPath);
      const execution = promisify(execFile)(launch.command,
        [...launch.args, protectedPath, outputPath, String(address.port)],
        { cwd: launch.cwd, env: launch.env, timeout: 15_000 });
      execution.child.stdin?.end();
      const { stdout } = await execution;
      expect(JSON.parse(stdout)).toMatchObject({ read: false, network: false, credentials: false });
      if (process.platform === "darwin") expect(JSON.parse(stdout).write).toBe(false);
      await expect(readFile(outputPath)).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(protectedPath, "utf8")).toBe("private sibling");
    } finally {
      if (previousSecret === undefined) delete process.env.SCHOLARLOOM_TEST_SECRET;
      else process.env.SCHOLARLOOM_TEST_SECRET = previousSecret;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  });
});
