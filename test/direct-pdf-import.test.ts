import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PDFDocument, StandardFonts } from "pdf-lib";
import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { PaperSourceError, SafePdfDownloader } from "../src/adapters/safe-pdf-downloader.js";
import { DirectPdfPreparationError, DirectPdfSource } from "../src/adapters/direct-pdf.js";
import { createSnapshot, restoreSnapshot, verifySnapshot } from "../src/storage/data-operations.js";
import { ImportStore } from "../src/storage/import-store.js";
import { initializeDataRoot } from "../src/storage/layout.js";

async function directPdf(text = "Locate Anything reports grounded localization."): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText(text, { x: 40, y: 700, font });
  return pdf.save();
}

function completionGate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

async function importStatus(app: FastifyInstance, id: string) {
  return (await app.inject({ method: "GET", url: `/api/imports/${encodeURIComponent(id)}` })).json();
}

async function completedImport(app: FastifyInstance, id: string) {
  let status = await importStatus(app, id);
  for (let attempt = 0; attempt < 100 && ["queued", "running"].includes(status.jobs.at(-1)?.state); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    status = await importStatus(app, id);
  }
  expect(status.jobs.at(-1)?.state).toMatch(/^(succeeded|failed|interrupted)$/);
  return status;
}

describe("direct PDF import", () => {
  it("accepts a direct PDF before the body finishes and records actual download progress", async () => {
    const firstChunk = new TextEncoder().encode("%PDF-");
    const rest = new TextEncoder().encode("fixture");
    const bodyCanFinish = completionGate();
    const firstChunkRead = completionGate();
    const source = new DirectPdfSource(new SafePdfDownloader({
      resolve: async () => ["203.0.113.10"],
      transport: { async request() {
        return { status: 200, headers: { "content-type": "application/pdf", "content-length": "12" },
          body: (async function* () { yield firstChunk; firstChunkRead.release(); await bodyCanFinish.promise; yield rest; })() };
      } },
    }), { async extract() { return { title: "Slow PDF", authors: ["Ada Researcher"], year: 2025 }; } });
    const app = await createApp({
      storageLayout: initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-background-")), "data")),
      paperSource: { async resolve() { throw new Error("unexpected arXiv lookup"); } },
      directPdfSource: source,
    });
    try {
      const submitted = app.inject({ method: "POST", url: "/api/imports", payload: { reference: "https://papers.example.test/slow.pdf" } });
      const accepted = await Promise.race([
        submitted.then((response) => ({ statusCode: response.statusCode, ...response.json() })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_000)),
      ]);
      expect(accepted).toMatchObject({ statusCode: 202, importRequest: { status: "pending" }, job: { state: "running" } });
      await firstChunkRead.promise;
      const id = accepted.importRequest.id;
      expect(await importStatus(app, id)).toMatchObject({
        importRequest: { paperId: null },
        jobs: [{ state: "running", activity: { stage: "pdf-download", receivedBytes: 5, totalBytes: 12 } }],
      });
      const events = await app.inject({ method: "GET", url: `/api/events?once=1&scope=${encodeURIComponent(id)}` });
      expect(events.body).toContain('"receivedBytes":5');
      bodyCanFinish.release();
      expect(await completedImport(app, id)).toMatchObject({
        importRequest: { paperId: expect.any(String), resolutionStatus: "resolved" },
        jobs: [{ state: "succeeded" }],
      });
    } finally {
      bodyCanFinish.release();
      await app.close();
    }
  });

  it("redownloads on retry when acquisition failed before any PDF was frozen", async () => {
    const bytes = await directPdf();
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    let attempts = 0;
    const source = "https://papers.example.test/download-retry.pdf";
    const app = await createApp({
      storageLayout: initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-download-retry-")), "data")),
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } },
      directPdfSource: { async prepare(reference) { attempts += 1; if (attempts === 1) throw new PaperSourceError("paper-source-dns-failed"); return {
        reference, sourceIdentity: source, sourceType: "direct-pdf" as const, sourceVersion: `sha256:${contentHash}`,
        canonicalUrl: source, bytes, contentHash, byteSize: bytes.byteLength, mediaType: "application/pdf",
        metadata: { title: "Download Retry", authors: ["Ada Researcher"], year: 2025 },
      }; } },
    });
    const failed = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: source } });
    const status = await completedImport(app, failed.json().importRequest.id);
    expect(status.jobs[0]).toMatchObject({ state: "failed", error: { code: "paper-source-dns-failed" } });
    const retried = await app.inject({ method: "POST", url: `/api/jobs/${status.jobs[0].id}/retry`,
      headers: { "idempotency-key": "retry-download" } });
    expect(retried.statusCode, retried.body).toBe(202);
    expect(retried.json().job.attempt).toBe(2);
    expect((await completedImport(app, retried.json().importRequest.id)).jobs.at(-1)?.state).toBe("succeeded");
    expect(attempts).toBe(2);
    expect((await app.inject({ method: "GET", url: "/api/papers" })).json().papers).toHaveLength(1);
    await app.close();
  });

  it("recovers a running download from a verified snapshot and retries it once", async () => {
    const parent = await mkdtemp(join(tmpdir(), "scholarloom-direct-restored-"));
    const layout = initializeDataRoot(join(parent, "data"));
    const source = "https://papers.example.test/interrupted.pdf";
    const store = ImportStore.open(layout);
    const accepted = store.beginDirectSourceImport(source, source);
    store.updateImportActivity(accepted.job.id, { stage: "pdf-download", receivedBytes: 400, totalBytes: 2000 });
    store.close();

    const snapshot = join(parent, "snapshot");
    await createSnapshot(layout, snapshot);
    expect(verifySnapshot(snapshot)).toMatchObject({ healthy: true });
    const bytes = await directPdf();
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    let downloads = 0;
    const app = await createApp({
      storageLayout: restoreSnapshot(snapshot, join(parent, "restored")),
      paperSource: { async resolve() { throw new Error("unexpected arXiv lookup"); } },
      directPdfSource: { async prepare(reference) {
        downloads += 1;
        return { reference, sourceIdentity: source, sourceType: "direct-pdf", sourceVersion: `sha256:${contentHash}`,
          canonicalUrl: source, bytes, contentHash, byteSize: bytes.byteLength, mediaType: "application/pdf",
          metadata: { title: "Restored Download", authors: ["Ada Researcher"], year: 2025 } };
      } },
    });
    try {
      const id = accepted.importRequest.id;
      expect(await importStatus(app, id)).toMatchObject({
        importRequest: { resolutionStatus: "failed", error: { code: "process-interrupted" } },
        jobs: [{ state: "interrupted", activity: { receivedBytes: 400 } }],
      });
      const retryRequest = { method: "POST" as const, url: `/api/jobs/${accepted.job.id}/retry`,
        headers: { "idempotency-key": "retry-restored-download" } };
      const retry = await app.inject(retryRequest);
      expect(retry.statusCode).toBe(202);
      expect(await completedImport(app, id)).toMatchObject({
        importRequest: { resolutionStatus: "resolved", paperId: expect.any(String) },
        jobs: [{ state: "interrupted" }, { state: "succeeded", attempt: 2 }],
      });
      const replayed = await app.inject(retryRequest);
      expect(replayed.json().job.id).toBe(retry.json().job.id);
      expect(downloads).toBe(1);
    } finally { await app.close(); }
  });

  it("keeps the arXiv retry availability check when no PDF fetch adapter exists", async () => {
    const layout = initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-arxiv-retry-compat-")), "data"));
    const bytes = await directPdf();
    const first = await createApp({
      storageLayout: layout,
      paperSource: {
        async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "arXiv Retry", authors: ["Ada Researcher"], year: 2025 }; },
        async fetchPdf() { return bytes; },
      },
      codexRunner: { async runSummary() { throw new Error("summary failed"); } },
    });
    const imported = await first.inject({ method: "POST", url: "/api/imports", payload: { reference: "https://arxiv.org/abs/2501.00001" } });
    let failedJob = "";
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const status = (await first.inject({ method: "GET", url: `/api/imports/${imported.json().importRequest.id}` })).json();
      if (status.jobs.at(-1)?.state === "failed") { failedJob = status.jobs.at(-1).id; break; }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await first.close();

    const resumed = await createApp({
      storageLayout: layout,
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "arXiv Retry", authors: ["Ada Researcher"], year: 2025 }; } },
      codexRunner: { async runSummary() { return { sections: [], claims: [], readStatus: "read" }; } },
    });
    const retry = await resumed.inject({ method: "POST", url: `/api/jobs/${failedJob}/retry`, headers: { "idempotency-key": "arxiv-retry-no-fetch" } });
    expect(retry.statusCode).toBe(503);
    expect(retry.json()).toEqual({ code: "import-runner-unavailable" });
    await resumed.close();
  });

  it("creates a non-arXiv Paper and completes the existing ingestion lifecycle", async () => {
    const bytes = await directPdf();
    const hash = createHash("sha256").update(bytes).digest("hex");
    const source = "https://research.nvidia.com/labs/lpr/locate-anything/LocateAnything.pdf";
    const app = await createApp({
      storageLayout: initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-")), "data")),
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } },
      directPdfSource: { async prepare(reference) { return { reference, sourceIdentity: source, sourceType: "direct-pdf" as const,
        sourceVersion: `sha256:${hash}`, canonicalUrl: source, bytes, contentHash: hash, byteSize: bytes.byteLength,
        mediaType: "application/pdf", metadata: { title: "Locate Anything", authors: ["Junyan Zhu"], year: 2025 } }; } },
      codexRunner: { async runSummary() { return { sections: [{ key: "overview", title: "概述", body: "grounded localization" }],
        claims: [{ voice: "paper-evidence", claim: "Locate Anything reports grounded localization.", sourceHandle: "pdf-page:1" }], readStatus: "read" }; } },
    });

    const imported = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: source } });
    expect(imported.statusCode, imported.body).toBe(202);
    const status = await completedImport(app, imported.json().importRequest.id);
    expect(status.jobs.at(-1)?.state).toBe("succeeded");
    const workspace = await app.inject({ method: "GET", url: `/api/papers/${encodeURIComponent(status.importRequest.paperId)}` });
    expect(workspace.json()).toMatchObject({ paper: { sourceType: "direct-pdf", sourceUrl: source }, pdf: { pageCount: 1 },
      summary: { status: "active" } });
    expect(JSON.stringify(workspace.json())).not.toContain("arxivId");
    await app.close();
  });

  it("deduplicates by content hash and proposes changed bytes for the same URL", async () => {
    const firstBytes = new TextEncoder().encode("%PDF-first");
    const secondBytes = new TextEncoder().encode("%PDF-second");
    let selected = firstBytes;
    const layout = initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-dedup-")), "data"));
    const app = await createApp({
      storageLayout: layout,
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } },
      directPdfSource: { async prepare(reference) { const hash = createHash("sha256").update(selected).digest("hex"); return {
        reference, sourceIdentity: reference.normalizedUrl, sourceType: "direct-pdf" as const, sourceVersion: `sha256:${hash}`,
        canonicalUrl: reference.normalizedUrl, bytes: selected, contentHash: hash, byteSize: selected.byteLength,
        mediaType: "application/pdf", metadata: { title: "One Paper", authors: ["Ada Researcher"], year: 2025 },
      }; } },
    });
    const firstUrl = "https://papers.example.test/paper.pdf";
    const mirrorUrl = "https://mirror.example.test/paper.pdf";
    const first = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: firstUrl } });
    const firstStatus = await completedImport(app, first.json().importRequest.id);
    const mirror = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: mirrorUrl } });
    const mirrorStatus = await completedImport(app, mirror.json().importRequest.id);
    expect(mirrorStatus.importRequest.paperId).toBe(firstStatus.importRequest.paperId);
    expect((await app.inject({ method: "GET", url: "/api/papers" })).json().papers).toHaveLength(1);
    selected = secondBytes;
    const changed = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: firstUrl } });
    expect(await completedImport(app, changed.json().importRequest.id)).toMatchObject({
      importRequest: { paperId: firstStatus.importRequest.paperId }, versionProposal: true });
    const proposals = (await app.inject({ method: "GET", url: "/api/proposals" })).json().proposals;
    expect(proposals).toEqual(expect.arrayContaining([expect.objectContaining({ proposalType: "paper-version-update", reviewStatus: "pending",
      payload: expect.objectContaining({ sourceType: "direct-pdf", candidateVersionId: expect.any(String) }) })]));
    const proposal = proposals.find((item: { proposalType: string }) => item.proposalType === "paper-version-update");
    const opened = await app.inject({ method: "POST", url: `/api/proposals/${encodeURIComponent(proposal.id)}/open-source` });
    expect(opened.statusCode).toBe(201);
    expect(opened.json().pdfUrl).toMatch(/^\/api\/artifacts\/[0-9a-f]{64}\/pdf#page=1$/);
    const database = new Database(layout.databasePath);
    expect((database.prepare("SELECT count(*) count FROM source_open_events WHERE proposal_id=?")
      .get(proposal.id) as { count: number }).count).toBe(1);
    expect((database.prepare("SELECT count(*) count FROM source_open_tokens WHERE proposal_id=?")
      .get(proposal.id) as { count: number }).count).toBe(0);
    database.close();
    const reopened = await app.inject({ method: "POST", url: `/api/proposals/${encodeURIComponent(proposal.id)}/open-source` });
    expect(reopened.json().pdfUrl).toBe(opened.json().pdfUrl);
    const reopenedDatabase = new Database(layout.databasePath);
    expect((reopenedDatabase.prepare("SELECT count(*) count FROM source_open_events WHERE proposal_id=?")
      .get(proposal.id) as { count: number }).count).toBe(2);
    reopenedDatabase.close();
    const candidatePdf = await app.inject({ method: "GET", url: opened.json().pdfUrl });
    expect(candidatePdf.statusCode).toBe(200);
    expect(candidatePdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    await app.close();
  });

  it("keeps content deduplication stable after reopening the data root", async () => {
    const layout = initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-restart-dedup-")), "data"));
    const bytes = await directPdf();
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    const source = "https://papers.example.test/restart.pdf";
    const directPdfSource = { async prepare(reference: import("../src/domain/paper-import-reference.js").DirectPdfReference) { return {
      reference, sourceIdentity: source, sourceType: "direct-pdf" as const, sourceVersion: `sha256:${contentHash}`,
      canonicalUrl: source, bytes, contentHash, byteSize: bytes.byteLength, mediaType: "application/pdf",
      metadata: { title: "Restart PDF", authors: ["Ada Researcher"], year: 2025 },
    }; } };
    const paperSource = { async resolve(arxivId: string) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } };
    const firstApp = await createApp({ storageLayout: layout, paperSource, directPdfSource });
    const first = await firstApp.inject({ method: "POST", url: "/api/imports", payload: { reference: source } });
    const firstStatus = await completedImport(firstApp, first.json().importRequest.id);
    await firstApp.close();
    const reopened = await createApp({ storageLayout: layout, paperSource, directPdfSource });
    const again = await reopened.inject({ method: "POST", url: "/api/imports", payload: { reference: source } });
    expect((await completedImport(reopened, again.json().importRequest.id)).importRequest.paperId).toBe(firstStatus.importRequest.paperId);
    expect((await reopened.inject({ method: "GET", url: "/api/papers" })).json().papers).toHaveLength(1);
    await reopened.close();
  });

  it("keeps a changed URL candidate on its original Paper when those bytes already belong to another Paper", async () => {
    const firstBytes = new TextEncoder().encode("%PDF-original-paper");
    const sharedBytes = new TextEncoder().encode("%PDF-other-paper");
    let selected = firstBytes;
    const app = await createApp({
      storageLayout: initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-cross-paper-")), "data")),
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } },
      directPdfSource: { async prepare(reference) { const hash = createHash("sha256").update(selected).digest("hex"); return {
        reference, sourceIdentity: reference.normalizedUrl, sourceType: "direct-pdf" as const, sourceVersion: `sha256:${hash}`,
        canonicalUrl: reference.normalizedUrl, bytes: selected, contentHash: hash, byteSize: selected.byteLength,
        mediaType: "application/pdf", metadata: { title: "Paper", authors: ["Ada Researcher"], year: 2025 },
      }; } },
    });
    const originalUrl = "https://papers.example.test/original.pdf";
    const original = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: originalUrl } });
    const originalStatus = await completedImport(app, original.json().importRequest.id);
    selected = sharedBytes;
    const other = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: "https://papers.example.test/other.pdf" } });
    expect((await completedImport(app, other.json().importRequest.id)).importRequest.paperId).not.toBe(originalStatus.importRequest.paperId);

    const changed = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: originalUrl } });
    expect(await completedImport(app, changed.json().importRequest.id)).toMatchObject({
      importRequest: { paperId: originalStatus.importRequest.paperId }, versionProposal: true });
    await app.close();
  });

  it("opens and accepts a changed direct PDF version before ingesting it", async () => {
    let evidence = "Version one evidence.";
    let selected = await directPdf(evidence);
    const source = "https://papers.example.test/versioned.pdf";
    const app = await createApp({
      storageLayout: initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-accept-version-")), "data")),
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } },
      directPdfSource: { async prepare(reference) { const contentHash = createHash("sha256").update(selected).digest("hex"); return {
        reference, sourceIdentity: source, sourceType: "direct-pdf" as const, sourceVersion: `sha256:${contentHash}`,
        canonicalUrl: source, bytes: selected, contentHash, byteSize: selected.byteLength, mediaType: "application/pdf",
        metadata: { title: "Versioned PDF", authors: ["Ada Researcher"], year: 2025 },
      }; } },
      codexRunner: { async runSummary() { return { sections: [{ key: "overview", title: "概述", body: evidence }],
        claims: [{ voice: "paper-evidence" as const, claim: evidence, sourceHandle: "pdf-page:1" }], readStatus: "read" as const }; } },
    });
    const first = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: source } });
    const firstStatus = await completedImport(app, first.json().importRequest.id);
    expect(firstStatus.jobs.at(-1)?.state).toBe("succeeded");

    evidence = "Version two evidence.";
    selected = await directPdf(evidence);
    const changed = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: source } });
    expect(await completedImport(app, changed.json().importRequest.id)).toMatchObject({ versionProposal: true });
    const proposal = (await app.inject({ method: "GET", url: "/api/proposals" })).json().proposals
      .find((item: { proposalType: string }) => item.proposalType === "paper-version-update");
    const opened = await app.inject({ method: "POST", url: `/api/proposals/${encodeURIComponent(proposal.id)}/open-source` });
    await app.inject({ method: "GET", url: opened.json().pdfUrl });
    const accepted = await app.inject({ method: "POST", url: `/api/proposals/${encodeURIComponent(proposal.id)}/decisions`,
      headers: { "idempotency-key": "accept-direct-version" }, payload: { action: "accept" } });
    expect(accepted.statusCode, accepted.body).toBe(202);
    expect((await completedImport(app, changed.json().importRequest.id)).jobs.at(-1)?.state).toBe("succeeded");
    const workspace = (await app.inject({ method: "GET", url: `/api/papers/${encodeURIComponent(firstStatus.importRequest.paperId)}` })).json();
    expect(workspace.paper.versionId).toBe(proposal.payload.candidateVersionId);
    expect(JSON.stringify(workspace.summary)).toContain("Version two evidence.");
    await app.close();
  });

  it("persists metadata-incomplete without creating a fabricated Paper", async () => {
    const layout = initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-metadata-")), "data"));
    const bytes = await directPdf();
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    let downloads = 0;
    let frozenReuses = 0;
    const app = await createApp({
      storageLayout: layout,
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } },
      directPdfSource: { async prepare(reference) { downloads += 1; throw new DirectPdfPreparationError(
        new PaperSourceError("paper-metadata-incomplete", "缺少 metadata 字段：authors, year"),
        { bytes, contentHash, byteSize: bytes.byteLength, canonicalUrl: reference.normalizedUrl, mediaType: "application/pdf" }, reference);
      }, async prepareDownloaded(reference, downloaded) { frozenReuses += 1; return { ...downloaded, reference,
        sourceIdentity: reference.normalizedUrl, sourceType: "direct-pdf" as const, sourceVersion: `sha256:${downloaded.contentHash}`,
        metadata: { title: "Recovered Metadata", authors: ["Ada Researcher"], year: 2025 } };
      } },
    });
    const failed = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: "https://papers.example.test/incomplete.pdf" } });
    expect(failed.statusCode).toBe(202);
    const status = await completedImport(app, failed.json().importRequest.id);
    expect(status).toMatchObject({ importRequest: { resolutionStatus: "failed",
      error: { code: "paper-metadata-incomplete", detail: expect.stringContaining("authors, year") } },
      jobs: [expect.objectContaining({ state: "failed", error: expect.objectContaining({ code: "paper-metadata-incomplete", retryable: true }) })] });
    expect((await app.inject({ method: "GET", url: "/api/papers" })).json()).toEqual({ papers: [] });
    expect(existsSync(join(layout.originalsRoot, "papers", contentHash.slice(0, 2), `${contentHash}.pdf`))).toBe(true);
    const retry = await app.inject({ method: "POST", url: `/api/jobs/${status.jobs[0].id}/retry`,
      headers: { "idempotency-key": "retry-frozen-metadata" } });
    expect(retry.statusCode, retry.body).toBe(202);
    expect((await completedImport(app, retry.json().importRequest.id)).jobs.at(-1)?.state).toBe("succeeded");
    expect(downloads).toBe(1);
    expect(frozenReuses).toBe(1);
    expect((await app.inject({ method: "GET", url: "/api/papers" })).json().papers).toHaveLength(1);
    await app.close();
  });

  it("reuses the frozen PDF artifact when retrying Summary", async () => {
    const bytes = await directPdf();
    const hash = createHash("sha256").update(bytes).digest("hex");
    let preparations = 0;
    let summaries = 0;
    const source = "https://papers.example.test/retry.pdf";
    const app = await createApp({
      storageLayout: initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-direct-retry-")), "data")),
      paperSource: { async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; } },
      directPdfSource: { async prepare(reference) { preparations += 1; return { reference, sourceIdentity: source, sourceType: "direct-pdf" as const,
        sourceVersion: `sha256:${hash}`, canonicalUrl: source, bytes, contentHash: hash, byteSize: bytes.byteLength,
        mediaType: "application/pdf", metadata: { title: "Retry PDF", authors: ["Ada Researcher"], year: 2025 } }; } },
      codexRunner: { async runSummary() { summaries += 1; if (summaries === 1) throw new Error("summary failed"); return {
        sections: [{ key: "overview", title: "概述", body: "retry" }], claims: [{ voice: "paper-evidence", claim: "Locate Anything reports grounded localization.", sourceHandle: "pdf-page:1" }], readStatus: "read" }; } },
    });
    const imported = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: source } });
    let failedJob = "";
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const status = (await app.inject({ method: "GET", url: `/api/imports/${imported.json().importRequest.id}` })).json();
      if (status.jobs.at(-1)?.state === "failed") { failedJob = status.jobs.at(-1).id; break; }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const retried = await app.inject({ method: "POST", url: `/api/jobs/${failedJob}/retry`, headers: { "idempotency-key": "direct-retry" } });
    expect(retried.statusCode, retried.body).toBe(202);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const status = (await app.inject({ method: "GET", url: `/api/imports/${imported.json().importRequest.id}` })).json();
      if (status.jobs.at(-1)?.state === "succeeded") break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(preparations).toBe(1);
    expect(summaries).toBe(2);
    expect((await app.inject({ method: "GET", url: "/api/papers" })).json().papers).toHaveLength(1);
    await app.close();
  });
});
