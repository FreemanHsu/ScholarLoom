import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { AUTOMATION_GATES, classifyOrganizationProposal, wilsonLowerBound }
  from "../src/storage/paper-organization-automation.js";
import { initializeDataRoot } from "../src/storage/layout.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const TOPIC = "topic:alias-learning";

async function pdf(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  document.addPage().drawText("A memorable whole-paper alias.", { x: 40, y: 700, font });
  return document.save();
}

async function waitFor<T>(read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const value = await read();
    if (ready(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition-not-reached");
}

// Proposal ids whose hash lands in the deterministic holdout bucket stay manual; tests pick ids outside it.
function nonHoldoutId(prefix: string): string {
  let candidate = 0;
  while (Number.parseInt(hash(`${prefix}:${candidate}`).slice(0, 8), 16) % 10 === 0) candidate += 1;
  return `${prefix}:${candidate}`;
}

describe("Predicate classes for organization proposals", () => {
  it("uses the corrected Wilson gate", () => {
    expect(wilsonLowerBound(17, 20)).toBeLessThan(AUTOMATION_GATES.wilsonLower);
    expect(wilsonLowerBound(AUTOMATION_GATES.minimumLabels, AUTOMATION_GATES.minimumLabels)).toBeGreaterThanOrEqual(AUTOMATION_GATES.wilsonLower);
    expect(wilsonLowerBound(95, 100)).toBeGreaterThanOrEqual(AUTOMATION_GATES.wilsonLower);
  });

  it("classifies alias proposals by candidate count and title presence", () => {
    const single = classifyOrganizationProposal({ changeKind: "alias", collisionWarnings: [],
      after: [{ name: "SPOT", kind: "model-name", preferred: true }], rationales: [{ rationale: "整篇 Paper 的名字。" }] },
    "SPOT: SE(3) Pose Trajectory Diffusion for Object-Centric Manipulation");
    expect(single).toMatchObject({ predicateClass: "alias:single-in-title", normalizedTarget: "spot", exclusionReason: null,
      rationaleComplete: true });
    expect(classifyOrganizationProposal({ changeKind: "alias", after: [{ name: "Genception", kind: "project-name", preferred: true }],
      rationales: [{ rationale: "x" }] }, "Video Generation Models are General-Purpose Vision Learners").predicateClass)
      .toBe("alias:single");
    expect(classifyOrganizationProposal({ changeKind: "alias", after: [
      { name: "FTP-1", kind: "model-name", preferred: true }, { name: "Foundation Tactile Policy", kind: "method-name", preferred: false },
    ], rationales: [{ rationale: "a" }, { rationale: "b" }] }, "FTP-1: A Generalist Foundation Tactile Policy").predicateClass)
      .toBe("alias:multiple");
    expect(classifyOrganizationProposal({ changeKind: "alias", collisionWarnings: ["SPOT"],
      after: [{ name: "SPOT", kind: "model-name", preferred: true }], rationales: [{ rationale: "x" }] }, "SPOT: ...").exclusionReason)
      .toBe("collision-warning");
  });

  it("never classifies a change to a confirmed Primary as automatable", () => {
    expect(classifyOrganizationProposal({ changeKind: "primary-direction", before: null, alternatives: [],
      after: { topicId: TOPIC, role: "primary" }, rationale: "核心问题匹配。" }, "T"))
      .toMatchObject({ predicateClass: "primary:initial", normalizedTarget: TOPIC, rationaleComplete: true });
    expect(classifyOrganizationProposal({ changeKind: "primary-direction", before: { topicId: "topic:other", role: "primary" },
      alternatives: [], after: { topicId: TOPIC, role: "primary" }, rationale: "x" }, "T").predicateClass).toBe("primary:replace");
    expect(classifyOrganizationProposal({ changeKind: "primary-direction", before: null, ambiguous: true,
      alternatives: [{ topicId: "topic:other" }], after: { topicId: TOPIC, role: "primary" }, rationale: "x" }, "T").predicateClass)
      .toBe("primary:ambiguous");
    expect(classifyOrganizationProposal({ changeKind: "secondary-direction", before: [], after: [{ topicId: TOPIC, role: "secondary" }],
      rationales: [{ rationale: "x" }] }, "T")).toMatchObject({ predicateClass: "secondary:single", normalizedTarget: TOPIC });
  });
});

describe("Calibrated auto-accept per predicate class", () => {
  it("stays manual without history, then auto-accepts calibrated alias and primary classes and undoes safely", async () => {
    const root = await mkdtemp(join(tmpdir(), "scholarloom-organization-automation-"));
    const layout = initializeDataRoot(join(root, "data"));
    const clock = { now: () => new Date("2026-11-22T08:00:00.000Z") };
    const app = await createApp({
      storageLayout: layout,
      clock,
      paperSource: {
        async resolve() { return { arxivId: "2611.00001", latestVersion: 1,
          title: "AliasLoom: General Alias Learners", authors: ["Ada Fixture"], year: 2026 }; },
        async fetchPdf() { return pdf(); },
      },
      codexRunner: {
        async runSummary() { return { sections: [{ key: "overview", title: "概述", body: "Alias 学习。" }],
          claims: [{ voice: "authors-claim" as const, claim: "Learns an alias.", sourceHandle: "pdf-page:1" }],
          readStatus: "read" as const }; },
      },
      paperOrganizationRunner: {
        async analyze({ directions }) {
          const topic = directions.find((direction) => direction.topicId === TOPIC);
          return {
            coreProblem: "如何提供可记忆的 Paper 名称。", mainContribution: "给出整体 Paper Alias。",
            alias: { outcome: "proposal" as const, candidates: [{ name: "AliasLoom",
              kind: "project-name" as const, preferred: true, rationale: "该名称指代整篇 Paper。" }] },
            primary: topic
              ? { outcome: "proposal" as const, recommendedTopicId: TOPIC, rationale: "核心问题是别名学习。", alternatives: [] }
              : { outcome: "no-fit" as const, recommendedTopicId: null, rationale: "当前目录无匹配方向。", alternatives: [] },
            secondary: { outcome: "not-needed" as const, candidates: [] },
            usage: { status: "unavailable" as const, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, totalTokens: 0 },
          };
        },
      },
    });
    const direction = await app.inject({ method: "POST", url: "/api/directions", headers: { "idempotency-key": "direction-1" },
      payload: { id: TOPIC, title: "Alias Learning", scope: "研究 Paper 别名的学习与解析。" } });
    expect(direction.statusCode, direction.body).toBe(201);
    const imported = await app.inject({ method: "POST", url: "/api/imports",
      payload: { arxivUrl: "https://arxiv.org/abs/2611.00001" } });
    const paperId = imported.json().paper.id as string;
    const suggestions = await waitFor(
      async () => (await app.inject({ method: "GET",
        url: `/api/papers/${encodeURIComponent(paperId)}/organization-suggestions` })).json(),
      (value: any) => value.runs[0]?.state === "succeeded" && value.suggestions.length === 2,
    ) as any;
    const aliasProposalId = suggestions.suggestions.find((item: any) => item.changeKind === "alias").id as string;
    const primaryProposalId = suggestions.suggestions.find((item: any) => item.changeKind === "primary-direction").id as string;

    // No review history yet: the switch is on but every class fails the minimum-label gate.
    const initial = (await app.inject({ method: "GET", url: "/api/paper-organization/automation" })).json();
    expect(initial.mode).toBe("enabled");
    expect(initial.classes.find((item: any) => item.predicateClass === "alias:single-in-title")).toMatchObject({
      passed: false, labelCount: 0, reasons: [`minimum-labels:0/${AUTOMATION_GATES.minimumLabels}`, expect.stringMatching(/^wilson-lower/)],
    });
    expect(initial.classes.find((item: any) => item.predicateClass === "primary:replace").reasons)
      .toContain("confirmed-primary-never-automatic");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(suggestions.suggestions.every((item: any) => item.reviewStatus === "pending")).toBe(true);
    const stillPending = (await app.inject({ method: "GET",
      url: `/api/papers/${encodeURIComponent(paperId)}/organization-suggestions` })).json() as any;
    expect(stillPending.suggestions.every((item: any) => item.reviewStatus === "pending")).toBe(true);

    // Seed the owner's history: minimumLabels unchanged acceptances for alias:single-in-title and primary:initial,
    // plus a rejected multi-candidate alias that keeps alias:multiple manual.
    const database = new Database(layout.databasePath);
    const terminal = "2026-10-01T08:00:00.000Z";
    const seed = database.prepare(`INSERT INTO proposals
      (id,proposal_type,paper_id,payload_json,review_status,one_click_eligible,created_at,decided_at)
      VALUES (?,'paper-organization',?,?,?,1,?,?)`);
    const aliasCanaryId = nonHoldoutId("proposal:auto-canary:alias");
    const primaryCanaryId = nonHoldoutId("proposal:auto-canary:primary");
    database.transaction(() => {
      for (let index = 0; index < AUTOMATION_GATES.minimumLabels; index += 1) {
        seed.run(`proposal:calibration:alias:${index}`, paperId, JSON.stringify({ sourceKind: "agent", changeKind: "alias",
          before: [], after: [{ name: "AliasLoom", kind: "project-name", preferred: true }],
          rationales: [{ name: "AliasLoom", rationale: "整篇 Paper 的名字。" }], collisionWarnings: [] }), "accepted", terminal, terminal);
        seed.run(`proposal:calibration:primary:${index}`, paperId, JSON.stringify({ sourceKind: "agent",
          changeKind: "primary-direction", before: null, after: { topicId: TOPIC, role: "primary" }, alternatives: [],
          rationale: "核心问题匹配。" }), "accepted", terminal, terminal);
      }
      seed.run("proposal:calibration:alias-multi", paperId, JSON.stringify({ sourceKind: "agent", changeKind: "alias", before: [],
        after: [{ name: "AliasLoom", kind: "project-name", preferred: true }, { name: "General Alias Learners", kind: "method-name",
          preferred: false }], rationales: [{ rationale: "a" }, { rationale: "b" }], collisionWarnings: [] }), "rejected", terminal, terminal);
      database.prepare("DELETE FROM paper_organization_auto_events WHERE proposal_id IN (?,?)").run(aliasProposalId, primaryProposalId);
      database.prepare("UPDATE proposals SET id=? WHERE id=?").run(aliasCanaryId, aliasProposalId);
      database.prepare("UPDATE proposals SET id=? WHERE id=?").run(primaryCanaryId, primaryProposalId);
    })();
    database.close();

    const evaluation = await app.inject({ method: "POST", url: "/api/paper-organization/automation/evaluate" });
    expect(evaluation.statusCode, evaluation.body).toBe(200);
    const classes = Object.fromEntries(evaluation.json().classes.map((item: any) => [item.predicateClass, item]));
    expect(classes["alias:single-in-title"]).toMatchObject({ passed: true, labelCount: AUTOMATION_GATES.minimumLabels,
      acceptedCount: AUTOMATION_GATES.minimumLabels });
    expect(classes["primary:initial"]).toMatchObject({ passed: true, labelCount: AUTOMATION_GATES.minimumLabels,
      acceptedCount: AUTOMATION_GATES.minimumLabels });
    expect(classes["alias:multiple"]).toMatchObject({ passed: false, labelCount: 1, rejectedCount: 1 });

    const paper = await waitFor(
      async () => (await app.inject({ method: "GET", url: "/api/papers?q=AliasLoom" })).json(),
      (value: any) => value.papers[0]?.preferredAlias === "AliasLoom" &&
        value.papers[0]?.directions?.some((item: any) => item.topicId === TOPIC && item.role === "primary"),
    ) as any;
    expect(paper.papers[0].id).toBe(paperId);
    const model = (await app.inject({ method: "GET", url: "/api/paper-organization/automation" })).json();
    const succeeded = model.events.filter((item: any) => item.kind === "automatic" && item.state === "succeeded");
    expect(succeeded.map((item: any) => item.sectionKind).toSorted()).toEqual(["alias", "primary-direction"]);
    expect(model.acceptedToday).toBe(2);
    const decided = (await app.inject({ method: "GET",
      url: `/api/papers/${encodeURIComponent(paperId)}/organization-suggestions` })).json() as any;
    expect(decided.suggestions.filter((item: any) => [aliasCanaryId, primaryCanaryId].includes(item.id))
      .map((item: any) => item.reviewStatus)).toEqual(["accepted", "accepted"]);
    // Automated decisions are not calibration evidence.
    expect(model.classes.find((item: any) => item.predicateClass === "alias:single-in-title").labelCount).toBe(AUTOMATION_GATES.minimumLabels);

    const aliasEvent = succeeded.find((item: any) => item.sectionKind === "alias");
    const preview = await app.inject({ method: "POST",
      url: `/api/paper-organization/automation/events/${encodeURIComponent(aliasEvent.id)}/undo/preview` });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json().safe).toBe(true);
    const undone = await app.inject({ method: "POST",
      url: `/api/paper-organization/automation/events/${encodeURIComponent(aliasEvent.id)}/undo` });
    expect(undone.statusCode, undone.body).toBe(200);
    expect(undone.json().state).toBe("undone");
    const restored = (await app.inject({ method: "GET", url: `/api/papers/${encodeURIComponent(paperId)}` })).json() as any;
    expect(restored.preferredAlias ?? restored.paper?.preferredAlias ?? null).toBeNull();
    const afterUndo = (await app.inject({ method: "GET", url: "/api/paper-organization/automation" })).json();
    expect(afterUndo.mode).toBe("enabled");
    expect(afterUndo.classes.find((item: any) => item.predicateClass === "alias:single-in-title"))
      .toMatchObject({ labelCount: AUTOMATION_GATES.minimumLabels + 1, reversedCount: 1 });

    const suspended = await app.inject({ method: "POST", url: "/api/paper-organization/automation/suspend",
      payload: { reason: "owner-request" } });
    expect(suspended.json()).toMatchObject({ status: "suspended", suspensionReason: "owner-request" });
    expect((await app.inject({ method: "GET", url: "/api/paper-organization/automation" })).json().mode).toBe("suspended");
    const enabled = await app.inject({ method: "POST", url: "/api/paper-organization/automation/enable" });
    expect(enabled.json().status).toBe("enabled");
    await app.close();
  });
});
