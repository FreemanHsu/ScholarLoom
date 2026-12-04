import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { createApp, type CodexRunner, type PaperSource } from "../src/app.js";
import { setBackgroundFailureSink } from "../src/background-failure.js";
import { initializeDataRoot, type StorageLayout } from "../src/storage/layout.js";

async function pdf(text: string): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  document.addPage().drawText(text, { x: 40, y: 700, font });
  return document.save();
}

async function layout(prefix: string): Promise<StorageLayout> {
  return initializeDataRoot(join(await mkdtemp(join(tmpdir(), prefix)), "data"));
}

const summaryRunner: CodexRunner = {
  async runSummary() {
    return { sections: [{ key: "overview", title: "概述", body: "fixture summary" }],
      claims: [{ voice: "paper-evidence", claim: "fixture claim", sourceHandle: "pdf-page:1" }], readStatus: "read" };
  },
};

const unusedArxiv: PaperSource = {
  async resolve(arxivId) { return { arxivId, latestVersion: 1, title: "unused", authors: ["unused"], year: 2025 }; },
};

function directSource(titles: Map<string, string>) {
  return {
    async prepare(reference: { normalizedUrl: string }) {
      const bytes = await pdf(`content for ${reference.normalizedUrl}`);
      const contentHash = createHash("sha256").update(bytes).digest("hex");
      return { reference, sourceIdentity: reference.normalizedUrl, sourceType: "direct-pdf" as const,
        sourceVersion: `sha256:${contentHash}`, canonicalUrl: reference.normalizedUrl, bytes, contentHash,
        byteSize: bytes.byteLength, mediaType: "application/pdf",
        metadata: { title: titles.get(reference.normalizedUrl)!, authors: ["Ada Researcher"], year: 2025 } };
    },
  } as never;
}

async function completedImport(app: Awaited<ReturnType<typeof createApp>>, importRequestId: string): Promise<string> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const status = (await app.inject({ method: "GET", url: `/api/imports/${importRequestId}` })).json();
    const state = status.jobs.at(-1)?.state as string | undefined;
    if (state && !["queued", "running"].includes(state)) {
      expect(state).toBe("succeeded");
      expect(status.importRequest.paperId).toEqual(expect.any(String));
      return status.importRequest.paperId;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("import did not finish");
}

function manifestPaths(storage: StorageLayout): Map<string, string> {
  const database = new Database(storage.databasePath, { readonly: true });
  try {
    return new Map((database.prepare("SELECT paper_id,markdown_path FROM paper_manifests").all() as
      Array<{ paper_id: string; markdown_path: string }>).map((row) => [row.paper_id, row.markdown_path]));
  } finally { database.close(); }
}

describe("runtime hardening", () => {
  const failures: string[] = [];
  beforeEach(() => { failures.length = 0; setBackgroundFailureSink((line) => failures.push(line)); });
  afterEach(() => setBackgroundFailureSink(null));

  it("keeps two arXiv papers with colliding readable ids and identical titles as separate Papers", async () => {
    const storage = await layout("scholarloom-arxiv-collision-");
    const paperSource: PaperSource = {
      async resolve(arxivId) {
        return { arxivId, latestVersion: 1, title: "A Survey on Large Language Model Alignment", authors: ["Wei Wang"], year: 2023 };
      },
      async fetchPdf(arxivId) { return pdf(`arXiv ${arxivId}`); },
    };
    const app = await createApp({ storageLayout: storage, paperSource, codexRunner: summaryRunner });
    try {
      const first = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: "https://arxiv.org/abs/2301.00001" } });
      const firstId = await completedImport(app, first.json().importRequest.id);
      const second = await app.inject({ method: "POST", url: "/api/imports", payload: { reference: "https://arxiv.org/abs/2302.00002" } });
      const secondId = await completedImport(app, second.json().importRequest.id);
      expect(secondId).not.toBe(firstId);

      const papers = (await app.inject({ method: "GET", url: "/api/papers" })).json().papers as Array<{ id: string; arxivId: string }>;
      expect(papers.map((paper) => paper.arxivId).sort()).toEqual(["2301.00001", "2302.00002"]);
      const paths = manifestPaths(storage);
      expect(new Set(paths.values()).size).toBe(2);
      for (const paper of papers) {
        const workspace = (await app.inject({ method: "GET", url: `/api/papers/${encodeURIComponent(paper.id)}` })).json();
        expect(workspace.summary).toMatchObject({ status: "active" });
      }
    } finally { await app.close(); }
  });

  it("gives Papers with non-Latin titles separate vault directories and active Summaries", async () => {
    const storage = await layout("scholarloom-cjk-directory-");
    const titles = new Map([
      ["https://papers.example.test/a.pdf", "大型语言模型综述"],
      ["https://papers.example.test/b.pdf", "视觉语言模型研究"],
    ]);
    const app = await createApp({ storageLayout: storage, paperSource: unusedArxiv,
      directPdfSource: directSource(titles), codexRunner: summaryRunner });
    try {
      const ids: string[] = [];
      for (const reference of titles.keys()) {
        const imported = await app.inject({ method: "POST", url: "/api/imports", payload: { reference } });
        ids.push(await completedImport(app, imported.json().importRequest.id));
      }
      const paths = manifestPaths(storage);
      expect(new Set(ids.map((id) => paths.get(id))).size).toBe(2);
      for (const id of ids) {
        const workspace = (await app.inject({ method: "GET", url: `/api/papers/${encodeURIComponent(id)}` })).json();
        expect(workspace.summary).toMatchObject({ status: "active" });
        expect(paths.get(id)).toMatch(/^library\/papers\/paper-[0-9a-f]{8}\/paper\.md$/);
      }
    } finally { await app.close(); }
  });

  it("writes titles with quotes and backslashes as valid YAML and keeps the Paper editable", async () => {
    const storage = await layout("scholarloom-yaml-title-");
    const title = "\"Why Should I Trust You?\": Explaining $\\mathcal{O}(n)$ Predictions";
    const reference = "https://papers.example.test/trust.pdf";
    const app = await createApp({ storageLayout: storage, paperSource: unusedArxiv,
      directPdfSource: directSource(new Map([[reference, title]])), codexRunner: summaryRunner });
    try {
      const imported = await app.inject({ method: "POST", url: "/api/imports", payload: { reference } });
      const paperId = await completedImport(app, imported.json().importRequest.id);
      const markdown = readFileSync(join(storage.vaultRoot, manifestPaths(storage).get(paperId)!), "utf8");
      const frontmatter = parse(markdown.split("---\n")[1]!) as { title: string };
      expect(frontmatter.title).toBe(title);
      const saved = await app.inject({ method: "PUT", url: `/api/papers/${encodeURIComponent(paperId)}/organization`,
        headers: { "idempotency-key": "yaml-title-alias" },
        payload: { aliases: [{ name: "LIME", kind: "method-name", preferred: true }], directions: [] } });
      expect(saved.statusCode, saved.body).toBe(200);
    } finally { await app.close(); }
  });

  it("rejects a stale organization save instead of overwriting another editor's aliases", async () => {
    const storage = await layout("scholarloom-organization-stale-");
    const reference = "https://papers.example.test/shared.pdf";
    const app = await createApp({ storageLayout: storage, paperSource: unusedArxiv,
      directPdfSource: directSource(new Map([[reference, "Shared Editing Paper"]])), codexRunner: summaryRunner });
    try {
      const imported = await app.inject({ method: "POST", url: "/api/imports", payload: { reference } });
      const paperId = await completedImport(app, imported.json().importRequest.id);
      const url = `/api/papers/${encodeURIComponent(paperId)}/organization`;
      const opened = { aliases: [], directions: [] };
      const first = await app.inject({ method: "PUT", url, headers: { "idempotency-key": "editor-a" },
        payload: { aliases: [{ name: "FooNet", kind: "model-name", preferred: true }], directions: [], expected: opened } });
      expect(first.statusCode, first.body).toBe(200);
      const stale = await app.inject({ method: "PUT", url, headers: { "idempotency-key": "editor-b" },
        payload: { aliases: [{ name: "BarNet", kind: "model-name", preferred: true }], directions: [], expected: opened } });
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toEqual({ code: "paper-organization-stale" });
      const replay = await app.inject({ method: "PUT", url, headers: { "idempotency-key": "editor-a" },
        payload: { aliases: [{ name: "FooNet", kind: "model-name", preferred: true }], directions: [], expected: opened } });
      expect(replay.statusCode, replay.body).toBe(200);
      const refreshed = await app.inject({ method: "PUT", url, headers: { "idempotency-key": "editor-b-2" },
        payload: { aliases: [{ name: "FooNet", kind: "model-name", preferred: true },
          { name: "BarNet", kind: "acronym", preferred: false }], directions: [],
        expected: { aliases: [{ name: "FooNet", kind: "model-name", preferred: true }], directions: [] } } });
      expect(refreshed.statusCode, refreshed.body).toBe(200);
      expect(refreshed.json().organization.aliases.map((alias: { name: string }) => alias.name)).toEqual(["FooNet", "BarNet"]);
    } finally { await app.close(); }
  });

  it("starts with an unrecoverable write intent isolated and reported by diagnostics", async () => {
    const storage = await layout("scholarloom-recovery-isolation-");
    await (await createApp({ storageLayout: storage, paperSource: unusedArxiv })).close();
    const database = new Database(storage.databasePath);
    const now = new Date().toISOString();
    database.prepare(`INSERT INTO knowledge_write_requests
      (id,request_type,target_path,staged_path,result_hash,phase,created_at,updated_at,payload_json)
      VALUES (?,?,?,?,?,?,?,?,?)`).run("knowledge-write:takeaway:lost", "takeaway",
        "library/papers/lost/takeaways/lost.md", "library/papers/lost/takeaways/lost.md.staged", "a".repeat(64),
        "staged", now, now, JSON.stringify({ paperId: "paper:lost" }));
    database.prepare(`INSERT INTO knowledge_write_requests
      (id,request_type,target_path,staged_path,result_hash,phase,created_at,updated_at,payload_json)
      VALUES (?,?,?,?,?,?,?,?,?)`).run("knowledge-write:summary:broken", "summary",
        "library/papers/broken/summary.md", "library/papers/broken/summary.md.staged", "b".repeat(64),
        "renamed", now, now, JSON.stringify({ versionId: "paper-version:missing" }));
    database.close();

    const app = await createApp({ storageLayout: storage, paperSource: unusedArxiv });
    try {
      const rows = new Database(storage.databasePath, { readonly: true });
      try {
        expect(rows.prepare("SELECT phase,error_code FROM knowledge_write_requests WHERE id=?")
          .get("knowledge-write:takeaway:lost")).toEqual({ phase: "failed", error_code: "staged-file-missing" });
        expect(rows.prepare("SELECT phase,error_code FROM knowledge_write_requests WHERE id=?")
          .get("knowledge-write:summary:broken")).toEqual({ phase: "renamed", error_code: "recovery-error" });
      } finally { rows.close(); }
      const diagnostics = (await app.inject({ method: "GET", url: "/api/diagnostics" })).json();
      expect(diagnostics).toMatchObject({ healthy: false, recoveryBlockedWrites: ["knowledge-write:summary:broken"] });
      expect(failures.some((line) => line.includes("knowledge-write.recover:knowledge-write:summary:broken"))).toBe(true);
      expect(existsSync(join(storage.vaultRoot, "library/papers/lost"))).toBe(false);
    } finally { await app.close(); }
  });

  it("returns a stable code for unexpected route failures and logs the detail server-side", async () => {
    const storage = await layout("scholarloom-error-handler-");
    const app = await createApp({ storageLayout: storage, paperSource: unusedArxiv });
    try {
      app.get("/api/test-only/explode", async () => { throw new Error(`ENOENT ${storage.vaultRoot}/secret.md`); });
      const response = await app.inject({ method: "GET", url: "/api/test-only/explode" });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ statusCode: 500, code: "internal-error" });
      expect(response.body).not.toContain(storage.vaultRoot);
      expect(failures.some((line) => line.includes("request-failure GET /api/test-only/explode") &&
        line.includes("secret.md"))).toBe(true);
      const invalid = await app.inject({ method: "POST", url: "/api/imports",
        headers: { "content-type": "application/json" }, payload: "{" });
      expect(invalid.statusCode).toBe(400);
    } finally { await app.close(); }
  });
});
