import { chmodSync, existsSync, lstatSync, readdirSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

// Frozen Evidence Workspaces are read-only; restore owner write access before removing the fixture root.
export function removeFixtureTree(root) {
  const visit = (path) => {
    const entry = lstatSync(path);
    if (!entry.isDirectory()) return;
    chmodSync(path, 0o700);
    for (const name of readdirSync(path)) visit(join(path, name));
  };
  if (existsSync(root)) visit(root);
  rmSync(root, { recursive: true, force: true });
}

export function cleanupPdfBrowserFixture(port) {
  const fixtureMarker = join(tmpdir(), `scholarloom-pdf-browser-${port}.root`);
  if (!existsSync(fixtureMarker)) return;

  const fixtureRoot = readFileSync(fixtureMarker, "utf8");
  if (dirname(fixtureRoot) !== tmpdir() || !basename(fixtureRoot).startsWith("scholarloom-pdf-browser-")) {
    throw new Error(`Refusing to clean unexpected browser fixture root: ${fixtureRoot}`);
  }

  removeFixtureTree(fixtureRoot);
  unlinkSync(fixtureMarker);
}

export default function teardownPdfBrowserFixture() {
  cleanupPdfBrowserFixture(3014);
}
