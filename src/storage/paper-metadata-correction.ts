import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import Database from "better-sqlite3";

import type { PaperMetadata } from "../adapters/pdf-metadata.js";
import { ImportStore } from "./import-store.js";
import type { StorageLayout } from "./layout.js";
import { acquireRuntimeLock } from "./runtime-lock.js";

export type PaperMetadataCorrection = {
  paperId: string;
  current: PaperMetadata;
  extracted: PaperMetadata | null;
  changedFields: Array<keyof PaperMetadata>;
  error: string | null;
};

type MetadataExtractor = { extract(input: Uint8Array): Promise<PaperMetadata> };

// Direct-PDF metadata comes from first-page heuristics, so an improved extractor can be re-run against the
// immutable original. arXiv metadata is authoritative and never re-derived here. Planning is read-only and is
// safe while the application runs.
export async function planPaperMetadataCorrections(layout: StorageLayout, extractor: MetadataExtractor,
  paperIds: string[] = []): Promise<PaperMetadataCorrection[]> {
  const database = new Database(layout.databasePath, { readonly: true, fileMustExist: true });
  let rows: Array<{ paper_id: string; title: string; metadata_json: string | null; storage_ref: string | null;
    content_hash: string | null }>;
  try {
    rows = database.prepare(`SELECT p.id paper_id,p.title,v.metadata_json,a.storage_ref,a.content_hash
      FROM papers p JOIN paper_versions v ON v.id=p.current_version_id
      LEFT JOIN artifacts a ON a.id=v.pdf_artifact_id
      WHERE v.source_type='direct-pdf' AND p.lifecycle_status='active' ORDER BY p.id`).all() as typeof rows;
  } finally { database.close(); }
  const selected = paperIds.length ? rows.filter((row) => paperIds.includes(row.paper_id)) : rows;
  const unknown = paperIds.filter((paperId) => !rows.some((row) => row.paper_id === paperId));
  if (unknown.length) throw new Error(`not active direct-PDF papers: ${unknown.join(", ")}`);
  const corrections: PaperMetadataCorrection[] = [];
  for (const row of selected) {
    const stored = JSON.parse(row.metadata_json ?? "{}") as Partial<PaperMetadata>;
    const current = { title: row.title, authors: stored.authors ?? [], year: stored.year ?? 0 };
    const path = row.storage_ref ? join(layout.root, row.storage_ref) : null;
    if (!path || !existsSync(path)) {
      corrections.push({ paperId: row.paper_id, current, extracted: null, changedFields: [], error: "original-missing" });
      continue;
    }
    const bytes = readFileSync(path);
    if (row.content_hash && createHash("sha256").update(bytes).digest("hex") !== row.content_hash) {
      corrections.push({ paperId: row.paper_id, current, extracted: null, changedFields: [], error: "original-hash-mismatch" });
      continue;
    }
    try {
      const extracted = await extractor.extract(new Uint8Array(bytes));
      const changedFields = (["title", "authors", "year"] as const).filter((field) =>
        JSON.stringify(extracted[field]) !== JSON.stringify(current[field]));
      corrections.push({ paperId: row.paper_id, current, extracted, changedFields, error: null });
    } catch (error) {
      corrections.push({ paperId: row.paper_id, current, extracted: null, changedFields: [],
        error: (error as { code?: string }).code ?? "metadata-extraction-failed" });
    }
  }
  return corrections;
}

export function applyPaperMetadataCorrections(layout: StorageLayout, corrections: PaperMetadataCorrection[]):
  Array<{ paperId: string; applied: boolean; error: string | null }> {
  const release = acquireRuntimeLock(layout);
  let store: ImportStore | null = null;
  try {
    store = ImportStore.open(layout);
    return corrections.filter((correction) => correction.extracted && correction.changedFields.length > 0)
      .map((correction) => {
        const metadata = correction.extracted!;
        const key = createHash("sha256").update(JSON.stringify([correction.paperId, metadata])).digest("hex").slice(0, 24);
        try {
          store!.correctPaperMetadata(correction.paperId, metadata, `paper-metadata:${key}`);
          return { paperId: correction.paperId, applied: true, error: null };
        } catch (error) {
          return { paperId: correction.paperId, applied: false,
            error: (error as { code?: string }).code ?? (error instanceof Error ? error.message : String(error)) };
        }
      });
  } finally {
    store?.close();
    release();
  }
}
