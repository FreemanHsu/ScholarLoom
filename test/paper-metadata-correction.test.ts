import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { PdfMetadataExtractor } from "../src/adapters/pdf-metadata.js";
import { initializeDataRoot, type StorageLayout } from "../src/storage/layout.js";
import { applyPaperMetadataCorrections, planPaperMetadataCorrections } from "../src/storage/paper-metadata-correction.js";
import { acquireRuntimeLock } from "../src/storage/runtime-lock.js";

async function whitepaper(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(new Date("2026-11-09T00:00:00.000Z"));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage();
  page.drawText("GR00T 2: Scaling Robot Foundation Models for", { x: 40, y: 744, font, size: 17 });
  page.drawText("Generalization, Dexterity, and Adaptation", { x: 40, y: 721, font, size: 17 });
  page.drawText("NVIDIA", { x: 40, y: 691, font, size: 9 });
  page.drawText("https://research.nvidia.com/labs/gear/gr00t-2", { x: 40, y: 677, font, size: 9 });
  page.drawText("Contents", { x: 40, y: 637, font, size: 13 });
  page.drawText("1 Introduction 3", { x: 40, y: 613, font, size: 10 });
  return pdf.save();
}

// Reproduces a Paper imported before the extractor stopped treating URLs and headings as authors.
async function subtitledPaper(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(new Date("2026-10-14T00:00:00.000Z"));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage();
  page.drawText("Learning to Compose", { x: 160, y: 743, font, size: 26 });
  page.drawText("Recursive Self-Improvement of Shared Executable Stacks", { x: 80, y: 708, font, size: 16 });
  page.drawText("Yangzhi Chen", { x: 80, y: 656, font, size: 11 });
  page.drawText("Wenjuan Han", { x: 220, y: 656, font, size: 11 });
  return pdf.save();
}

const legacyGr00t = { title: "GR00T 2: Scaling Robot Foundation Models for Generalization, Dexterity, and Adaptation",
  authors: ["NVIDIA", "https://research.nvidia.com/labs/gear/gr00t-", "Introduction"], year: 2026 };

async function importLegacyDirectPdf(bytes?: Uint8Array, metadata = legacyGr00t):
  Promise<{ layout: StorageLayout; paperId: string }> {
  const layout = initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-paper-metadata-")), "data"));
  const pdfBytes = bytes ?? await whitepaper();
  const hash = createHash("sha256").update(pdfBytes).digest("hex");
  const source = "https://research.nvidia.com/labs/gear/gr00t-2/assets/gr00t2_whitepaper.pdf";
  const app = await createApp({
    storageLayout: layout,
    paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } },
    directPdfSource: { async prepare(reference) { return { reference, sourceIdentity: source, sourceType: "direct-pdf" as const,
      sourceVersion: `sha256:${hash}`, canonicalUrl: source, bytes: pdfBytes, contentHash: hash, byteSize: pdfBytes.byteLength,
      mediaType: "application/pdf", metadata }; } },
    codexRunner: { async runSummary() { return { sections: [{ key: "overview", title: "概述", body: "robot foundation model" }],
      claims: [{ voice: "paper-evidence", claim: "GR00T 2 scales robot foundation models.", sourceHandle: "pdf-page:1" }], readStatus: "read" }; } },
  });
  const imported = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: source } });
  expect(imported.statusCode, imported.body).toBe(202);
  const paperId = await vi.waitFor(async () => {
    const status = await app.inject({ method: "GET", url: `/api/imports/${imported.json().importRequest.id}` });
    const body = status.json();
    expect(body.jobs.at(-1)?.state).toBe("succeeded");
    return body.importRequest.paperId as string;
  });
  await app.close();
  return { layout, paperId };
}

function paperManifest(layout: StorageLayout, paperId: string): string {
  const database = new Database(layout.databasePath, { readonly: true });
  try {
    const path = database.prepare("SELECT markdown_path FROM paper_manifests WHERE paper_id=?").pluck().get(paperId) as string;
    return readFileSync(join(layout.vaultRoot, path), "utf8");
  } finally { database.close(); }
}

describe("direct-PDF metadata correction", () => {
  it("plans a correction from the immutable original and repairs paper.md, SQLite and the catalog together", async () => {
    const { layout, paperId } = await importLegacyDirectPdf();
    const plan = await planPaperMetadataCorrections(layout, new PdfMetadataExtractor());
    expect(plan).toEqual([expect.objectContaining({ paperId, changedFields: ["authors"], error: null,
      extracted: expect.objectContaining({ authors: ["NVIDIA"] }) })]);

    expect(applyPaperMetadataCorrections(layout, plan)).toEqual([{ paperId, applied: true, error: null }]);
    expect(paperManifest(layout, paperId)).toContain('authors:\n  - NVIDIA\nyear: 2026');
    expect(paperManifest(layout, paperId)).not.toContain("Introduction");

    const app = await createApp({ storageLayout: layout,
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } } });
    try {
      const papers = (await app.inject({ method: "GET", url: "/api/papers" })).json().papers;
      expect(papers).toEqual([expect.objectContaining({ id: paperId, authors: ["NVIDIA"] })]);
      const search = (await app.inject({ method: "GET", url: "/api/papers?q=Introduction" })).json().papers;
      expect(search).toEqual([]);
      const diagnostics = (await app.inject({ method: "GET", url: "/api/diagnostics" })).json();
      expect(diagnostics.recoveryBlockedWrites).toEqual([]);
    } finally { await app.close(); }

    expect((await planPaperMetadataCorrections(layout, new PdfMetadataExtractor()))[0]!.changedFields).toEqual([]);
    expect(applyPaperMetadataCorrections(layout, plan)).toEqual([{ paperId, applied: true, error: null }]);
  });

  it("restores a truncated title and renames the paper.md heading", async () => {
    const { layout, paperId } = await importLegacyDirectPdf(await subtitledPaper(), { title: "Learning to Compose",
      authors: ["Recursive Self-Improvement of Shared Executable Stacks"], year: 2026 });
    const plan = await planPaperMetadataCorrections(layout, new PdfMetadataExtractor(), [paperId]);
    expect(plan[0]).toMatchObject({ changedFields: ["title", "authors"], extracted: {
      title: "Learning to Compose: Recursive Self-Improvement of Shared Executable Stacks",
      authors: ["Yangzhi Chen", "Wenjuan Han"] } });
    expect(applyPaperMetadataCorrections(layout, plan)).toEqual([{ paperId, applied: true, error: null }]);
    const manifest = paperManifest(layout, paperId);
    expect(manifest).toContain("\n# Learning to Compose: Recursive Self-Improvement of Shared Executable Stacks\n");
    expect(manifest).not.toContain("\n# Learning to Compose\n");
    const database = new Database(layout.databasePath, { readonly: true });
    try {
      expect(database.prepare("SELECT title FROM papers WHERE id=?").pluck().get(paperId))
        .toBe("Learning to Compose: Recursive Self-Improvement of Shared Executable Stacks");
      expect(database.prepare("SELECT canonical_title FROM paper_catalog_documents WHERE paper_id=?").pluck().get(paperId))
        .toBe("Learning to Compose: Recursive Self-Improvement of Shared Executable Stacks");
    } finally { database.close(); }
  });

  it("refuses to apply while the application holds the data root", async () => {
    const { layout } = await importLegacyDirectPdf();
    const plan = await planPaperMetadataCorrections(layout, new PdfMetadataExtractor());
    const release = acquireRuntimeLock(layout);
    try {
      expect(() => applyPaperMetadataCorrections(layout, plan)).toThrow("already running");
    } finally { release(); }
  });

  it("never touches a paper.md that was edited outside the application", async () => {
    const { layout, paperId } = await importLegacyDirectPdf();
    const database = new Database(layout.databasePath, { readonly: true });
    const path = join(layout.vaultRoot, database.prepare("SELECT markdown_path FROM paper_manifests WHERE paper_id=?")
      .pluck().get(paperId) as string);
    database.close();
    const edited = `${readFileSync(path, "utf8")}\nMy own note.\n`;
    (await import("node:fs")).writeFileSync(path, edited, "utf8");
    const plan = await planPaperMetadataCorrections(layout, new PdfMetadataExtractor());
    expect(applyPaperMetadataCorrections(layout, plan)).toEqual([{ paperId, applied: false,
      error: "paper-organization-source-drift" }]);
    expect(readFileSync(path, "utf8")).toBe(edited);
  });
});
