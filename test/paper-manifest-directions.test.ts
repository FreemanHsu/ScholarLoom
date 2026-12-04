import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createSnapshot, restoreSnapshot, verifySnapshot } from "../src/storage/data-operations.js";
import { initializeDataRoot } from "../src/storage/layout.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "scholarloom-manifest-directions-"));
  const storageLayout = initializeDataRoot(join(root, "data"));
  let latestVersion = 3;
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  document.addPage().drawText("Video prediction for robot actions.", { font, size: 12 });
  const bytes = await document.save();
  const clock = { now: () => new Date("2026-10-29T00:00:00.000Z") };
  const options = { storageLayout, clock, paperSource: {
    async resolve(arxivId: string) {
      return { arxivId, latestVersion, title: "Organized Version Fixture", authors: ["Ada Fixture"], year: 2026 };
    },
    async fetchPdf() { return bytes; },
  }, codexRunner: {
    async runSummary(context: { pages: Array<{ text: string }> }) {
      return { sections: [{ key: "overview", title: "概述", body: context.pages[0]!.text }],
        claims: [{ voice: "paper-evidence" as const, claim: context.pages[0]!.text, sourceHandle: "pdf-page:1" }],
        readStatus: "read" as const };
    },
  } };
  const app = await createApp(options);
  const imported = await app.inject({ method: "POST", url: "/api/imports",
    payload: { arxivUrl: "https://arxiv.org/abs/2608.00020v3" } });
  async function waitForImport(id: string) {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const response = await app.inject({ method: "GET", url: `/api/imports/${encodeURIComponent(id)}` });
      const job = response.json().jobs.find((item: { jobType: string }) => item.jobType === "paper-import");
      if (job && ["succeeded", "failed"].includes(job.state)) {
        expect(job.state, JSON.stringify(job)).toBe("succeeded");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("import did not finish");
  }
  await waitForImport(imported.json().importRequest.id);
  const paperId = imported.json().paper.id as string;
  const directions = [{ topicId: "topic:world-actions", role: "primary" },
    { topicId: "topic:video-prediction", role: "secondary" }];
  for (const direction of directions) {
    const created = await app.inject({ method: "POST", url: "/api/directions",
      headers: { "idempotency-key": direction.topicId },
      payload: { id: direction.topicId, title: direction.topicId, scope: "用于验证升版时保留研究方向。" } });
    expect(created.statusCode, created.body).toBe(201);
  }
  const organization = { aliases: [{ name: "VPP", kind: "model-name", preferred: true }], directions };
  const organized = await app.inject({ method: "PUT", url: `/api/papers/${encodeURIComponent(paperId)}/organization`,
    headers: { "idempotency-key": "organize-version-fixture" }, payload: organization });
  expect(organized.statusCode, organized.body).toBe(200);
  return { root, storageLayout, options, app, paperId, organization, waitForImport,
    nextVersion() { latestVersion = 4; } };
}

describe("Paper manifest direction serialization", () => {
  it("keeps confirmed directions and the catalog synchronized after accepting a newer version and restarting", async () => {
    const f = await fixture();
    try {
      f.nextVersion();
      const check = await f.app.inject({ method: "POST", url: `/api/papers/${encodeURIComponent(f.paperId)}/check-version` });
      const proposalId = check.json().proposal.id;
      const prepared = await f.app.inject({ method: "POST", url: `/api/proposals/${encodeURIComponent(proposalId)}/prepare`,
        headers: { "idempotency-key": "prepare-organized-v4" } });
      expect(prepared.statusCode, prepared.body).toBe(202);
      await f.waitForImport(prepared.json().importRequest.id);
      const accepted = await f.app.inject({ method: "POST", url: `/api/proposals/${encodeURIComponent(proposalId)}/decisions`,
        headers: { "idempotency-key": "accept-organized-v4" }, payload: { action: "accept" } });
      expect(accepted.statusCode, accepted.body).toBe(201);
      const database = new Database(f.storageLayout.databasePath, { readonly: true });
      try {
        const manifest = database.prepare("SELECT markdown_path,markdown_hash FROM paper_manifests WHERE paper_id=?")
          .get(f.paperId) as { markdown_path: string; markdown_hash: string };
        const markdown = await readFile(join(f.storageLayout.vaultRoot, manifest.markdown_path), "utf8");
        expect(parse(markdown.split("---")[1]!).directions).toEqual(f.organization.directions.map((d) =>
          ({ topic_id: d.topicId, role: d.role })));
        expect(manifest.markdown_hash).toBe(hash(markdown));
      } finally { database.close(); }
    } finally { await f.app.close(); }
    const resumed = await createApp(f.options);
    try {
      const catalog = (await resumed.inject({ method: "GET", url: "/api/papers?q=VPP" })).json().papers;
      expect(catalog[0]).toMatchObject({ id: f.paperId, version: 4, directions: f.organization.directions });
      expect((await resumed.inject({ method: "GET", url: "/api/proposals" })).json().proposals
        .filter((p: { proposalType: string; reviewStatus: string }) =>
          p.proposalType === "reconciliation" && p.reviewStatus === "pending")).toEqual([]);
    } finally { await resumed.close(); }
  });

  it.each(["internal", "unprojected", "external-edit", "wrong-base", "wrong-version", "unfinished", "invalid-direction"] as const)(
    "recovers legacy internal writes without trusting unrelated changes: %s", async (scenario) => {
      const f = await fixture();
      await f.app.close();
      const database = new Database(f.storageLayout.databasePath);
      let markdownPath: string;
      let legacy: string;
      const shouldRecover = scenario === "internal" || scenario === "unprojected";
      try {
        const manifest = database.prepare("SELECT markdown_path,markdown_hash FROM paper_manifests WHERE paper_id=?")
          .get(f.paperId) as { markdown_path: string; markdown_hash: string };
        markdownPath = manifest.markdown_path;
        const canonical = await readFile(join(f.storageLayout.vaultRoot, markdownPath), "utf8");
        legacy = scenario === "unprojected" ? canonical : canonical.replaceAll("topic_id:", "topicId:");
        if (scenario !== "unprojected") expect(legacy).not.toBe(canonical);
        if (scenario === "invalid-direction") legacy = legacy.replace("role: primary", "role: invalid");
        const versionId = database.prepare("SELECT current_version_id FROM papers WHERE id=?").pluck().get(f.paperId) as string;
        database.prepare(`UPDATE knowledge_write_requests SET result_hash=?,phase=?,payload_json=?
          WHERE request_type='paper-manifest' AND target_path=?`).run(hash(legacy),
          scenario === "unfinished" ? "failed" : "complete", JSON.stringify({ paperId: f.paperId,
            versionId: scenario === "wrong-version" ? `${versionId}-unrelated` : versionId,
            expectedHash: scenario === "unprojected" ? null
              : scenario === "wrong-base" ? "unrelated" : manifest.markdown_hash }), markdownPath);
        if (scenario === "unprojected") {
          database.prepare("DELETE FROM paper_manifests WHERE paper_id=?").run(f.paperId);
        }
        await writeFile(join(f.storageLayout.vaultRoot, markdownPath),
          legacy + (scenario === "external-edit" ? "\nExternal reader note.\n" : ""));
        for (const source of ["invalid-markdown-rebuild", "external-markdown-rebuild"]) {
          database.prepare(`INSERT INTO proposals(id,proposal_type,paper_id,payload_json,review_status,one_click_eligible,created_at)
            VALUES (?,'reconciliation',?,?,'pending',0,?)`).run(`proposal:${source}`, f.paperId,
              JSON.stringify({ targetKind: "paper", targetPath: markdownPath, actualHash: hash(legacy),
                expectedHash: manifest.markdown_hash, source,
                ...(source === "invalid-markdown-rebuild" ? { validationError: "paper-direction-invalid" } : {}) }),
              "2026-10-28T14:34:44.938Z");
        }
      } finally { database.close(); }
      const resumed = await createApp(f.options);
      try {
        const rebuilt = await resumed.inject({ method: "POST", url: "/api/diagnostics/rebuild-paper-catalog" });
        expect(rebuilt.json().blocked === true).toBe(!shouldRecover);
        const check = new Database(f.storageLayout.databasePath, { readonly: true });
        try {
          const states = check.prepare("SELECT review_status FROM proposals WHERE id IN (?,?) ORDER BY id").pluck()
            .all("proposal:invalid-markdown-rebuild", "proposal:external-markdown-rebuild");
          expect(states).toEqual(shouldRecover ? ["superseded", "superseded"] : ["pending", "pending"]);
          const currentHash = check.prepare("SELECT markdown_hash FROM paper_manifests WHERE paper_id=?").pluck().get(f.paperId);
          expect(currentHash === hash(legacy)).toBe(shouldRecover);
        } finally { check.close(); }
        expect(await readFile(join(f.storageLayout.vaultRoot, markdownPath!), "utf8"))
          .toBe(legacy! + (scenario === "external-edit" ? "\nExternal reader note.\n" : ""));
      } finally { await resumed.close(); }
      if (scenario === "internal") {
        const snapshot = join(f.root, "snapshot");
        await createSnapshot(f.storageLayout, snapshot);
        expect(verifySnapshot(snapshot).healthy).toBe(true);
        const restoredLayout = restoreSnapshot(snapshot, join(f.root, "restored"));
        const restored = await createApp({ ...f.options, storageLayout: restoredLayout });
        try {
          const catalog = (await restored.inject({ method: "GET", url: "/api/papers?q=VPP" })).json().papers;
          expect(catalog[0]).toMatchObject({ id: f.paperId, directions: f.organization.directions });
        } finally { await restored.close(); }
      }
    });
});
