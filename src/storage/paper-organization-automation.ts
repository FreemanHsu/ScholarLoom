import { createHash, randomUUID } from "node:crypto";

import Database from "better-sqlite3";

import { normalizePaperLookup, type PaperAlias, type PaperOrganizationInput } from "../domain/paper-organization.js";
import type { StorageLayout } from "./layout.js";
import { PaperOrganizationStoreError } from "./paper-organization-store.js";
import { reportBackgroundFailure } from "../background-failure.js";

export const PREDICATE_VERSION = "organization-auto-accept.v2";
export const AUTOMATION_GATES = {
  minimumLabels: 25,
  wilsonLower: .85,
  holdoutRate: .1,
  dailyCap: 40,
} as const;
const HOLDOUT_MODULUS = 10;
const MINIMUM_IN_TITLE_LENGTH = 3;

export type OrganizationSectionKind = "alias" | "primary-direction" | "secondary-direction";
export type PredicateClass =
  | "alias:single-in-title" | "alias:single" | "alias:multiple"
  | "primary:initial" | "primary:replace" | "primary:ambiguous"
  | "secondary:single" | "secondary:multiple";

export const PREDICATE_CLASSES: ReadonlyArray<{
  id: PredicateClass;
  sectionKind: OrganizationSectionKind;
  label: string;
  // Classes that must never be automated regardless of calibration carry a fixed reason.
  blockedReason: string | null;
}> = [
  { id: "alias:single-in-title", sectionKind: "alias", label: "别名 · 单一候选，且出现在标题中", blockedReason: null },
  { id: "alias:single", sectionKind: "alias", label: "别名 · 单一候选，未出现在标题中", blockedReason: null },
  { id: "alias:multiple", sectionKind: "alias", label: "别名 · 多个候选", blockedReason: null },
  { id: "primary:initial", sectionKind: "primary-direction", label: "Primary · 首次分类，无歧义", blockedReason: null },
  { id: "primary:ambiguous", sectionKind: "primary-direction", label: "Primary · 存在候选歧义", blockedReason: null },
  { id: "primary:replace", sectionKind: "primary-direction", label: "Primary · 更改已确认方向",
    blockedReason: "confirmed-primary-never-automatic" },
  { id: "secondary:single", sectionKind: "secondary-direction", label: "Secondary · 单个方向", blockedReason: null },
  { id: "secondary:multiple", sectionKind: "secondary-direction", label: "Secondary · 多个方向", blockedReason: null },
];

export type AgentProposalPayload = {
  sourceKind?: string;
  changeKind?: string;
  before?: unknown;
  after?: unknown;
  alternatives?: Array<{ topicId: string }>;
  ambiguous?: boolean;
  collisionWarnings?: string[];
  rationale?: string;
  rationales?: Array<{ rationale?: string }>;
};

export type ProposalClassification = {
  sectionKind: OrganizationSectionKind;
  predicateClass: PredicateClass;
  normalizedTarget: string;
  exclusionReason: string | null;
  rationaleComplete: boolean;
};

const stableJson = (value: unknown) => JSON.stringify(value, (_key, item) => {
  if (!item || typeof item !== "object" || Array.isArray(item)) return item;
  return Object.fromEntries(Object.entries(item as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right)));
});
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function localDay(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function wilsonLowerBound(successes: number, total: number): number {
  if (total <= 0) return 0;
  const z = 1.959963984540054;
  const ratio = successes / total;
  const z2 = z * z;
  const center = ratio + z2 / (2 * total);
  const spread = z * Math.sqrt((ratio * (1 - ratio) + z2 / (4 * total)) / total);
  return (center - spread) / (1 + z2 / total);
}

// Structural features of a Proposal decide its predicate class. The class, not the model's
// self-reported confidence, is what gets calibrated against the owner's review history.
export function classifyOrganizationProposal(payload: AgentProposalPayload, paperTitle: string): ProposalClassification {
  const rationales = payload.rationales ?? [];
  if (payload.changeKind === "alias") {
    const after = Array.isArray(payload.after) ? payload.after as PaperAlias[] : [];
    const preferred = after.find((alias) => alias.preferred) ?? after[0];
    const target = preferred ? normalizePaperLookup(preferred.name) : "";
    const inTitle = target.length >= MINIMUM_IN_TITLE_LENGTH && normalizePaperLookup(paperTitle).includes(target);
    return {
      sectionKind: "alias",
      predicateClass: after.length > 1 ? "alias:multiple" : inTitle ? "alias:single-in-title" : "alias:single",
      normalizedTarget: target || "excluded",
      exclusionReason: (payload.collisionWarnings?.length ?? 0) > 0 ? "collision-warning" : !target ? "empty-target" : null,
      rationaleComplete: rationales.length === after.length && rationales.every((item) => Boolean(item.rationale?.trim())),
    };
  }
  if (payload.changeKind === "primary-direction") {
    const after = payload.after as { topicId?: string } | null | undefined;
    const target = after?.topicId ?? "";
    const ambiguous = Boolean(payload.ambiguous) || (payload.alternatives?.length ?? 0) > 0;
    return {
      sectionKind: "primary-direction",
      predicateClass: ambiguous ? "primary:ambiguous" : payload.before == null ? "primary:initial" : "primary:replace",
      normalizedTarget: target || "excluded",
      exclusionReason: target ? null : "empty-target",
      rationaleComplete: Boolean(payload.rationale?.trim()),
    };
  }
  if (payload.changeKind === "secondary-direction") {
    const after = Array.isArray(payload.after) ? payload.after as Array<{ topicId: string }> : [];
    const target = after.map((direction) => direction.topicId).toSorted().join(",");
    return {
      sectionKind: "secondary-direction",
      predicateClass: after.length > 1 ? "secondary:multiple" : "secondary:single",
      normalizedTarget: target || "excluded",
      exclusionReason: target ? null : "empty-target",
      rationaleComplete: rationales.length === after.length && rationales.every((item) => Boolean(item.rationale?.trim())),
    };
  }
  throw new PaperOrganizationStoreError("paper-organization-proposal-invalid", 409);
}

type AutomationSource = {
  paperOrganizationProposalState(proposalId: string): {
    applicability: "ready" | "blocked" | "stale";
    materialization: "not-started" | "applying" | "succeeded" | "failed" | "conflicted";
  };
  decidePaperOrganizationProposal(proposalId: string, input: {
    action?: unknown;
    value?: unknown;
    automation?: unknown;
  }, idempotencyKey: string): unknown;
  savePaperOrganization(paperId: string, input: unknown, idempotencyKey: string): unknown;
};

type LabelRow = {
  proposal_id: string;
  predicate_class: string;
  outcome: string;
  proposal_hash: string;
  resulting_hash: string | null;
  exclusion_reason: string | null;
};

export type PredicateClassEvaluation = {
  predicateClass: PredicateClass;
  sectionKind: OrganizationSectionKind;
  label: string;
  labelCount: number;
  acceptedCount: number;
  editedCount: number;
  rejectedCount: number;
  reversedCount: number;
  excludedCount: number;
  wilsonLower: number;
  passed: boolean;
  reasons: string[];
  evaluationHash: string;
};

export class PaperOrganizationAutomation {
  readonly #database: Database.Database;
  readonly #now: () => Date;
  #localMutations = 0;

  constructor(layout: StorageLayout, private readonly source: AutomationSource, now: () => Date = () => new Date()) {
    this.#database = new Database(layout.databasePath);
    this.#database.pragma("foreign_keys = ON");
    this.#database.pragma("busy_timeout = 5000");
    this.#now = now;
    this.#database.prepare(`INSERT OR IGNORE INTO paper_organization_automation_switch
      (id,status,predicate_version,changed_by,changed_at) VALUES (1,'enabled',?,'default',?)`)
      .run(PREDICATE_VERSION, this.#now().toISOString());
    this.reconcileOrphans();
  }

  close(): void {
    this.#database.close();
  }

  // Pending proposals can only change outcome when the database changes (other connections bump
  // data_version), when this connection mutates the switch, or when the local day resets the daily cap.
  changeToken(): string {
    const dataVersion = this.#database.pragma("data_version", { simple: true }) as number;
    return `${dataVersion}:${this.#localMutations}:${localDay(this.#now())}`;
  }

  // Every terminal human decision on an agent Proposal becomes one calibration label. Decisions
  // taken by automation itself never count as evidence; an undone automatic decision counts against.
  syncLabels(): { synchronized: number } {
    const rows = this.#database.prepare(`SELECT p.id,p.paper_id,p.payload_json,p.review_status,p.decided_at,
      d.id decision_id,d.result_json,m.manifest_json,a.model,c.canonical_title title,
      (SELECT e.state FROM paper_organization_auto_events e WHERE e.proposal_id=p.id AND e.event_kind='automatic'
        ORDER BY e.created_at DESC LIMIT 1) auto_state
      FROM proposals p
      LEFT JOIN review_decisions d ON d.id=(SELECT id FROM review_decisions WHERE proposal_id=p.id
        ORDER BY created_at DESC LIMIT 1)
      LEFT JOIN paper_organization_manifests m ON m.id=json_extract(p.payload_json,'$.manifestId')
      LEFT JOIN agent_runs a ON a.job_run_id=json_extract(p.payload_json,'$.jobRunId')
      LEFT JOIN paper_catalog_documents c ON c.paper_id=p.paper_id
      WHERE p.proposal_type='paper-organization'
        AND json_extract(p.payload_json,'$.sourceKind')='agent'
        AND p.review_status IN ('accepted','rejected')
        AND p.decided_at IS NOT NULL
      ORDER BY p.decided_at,p.id`).all() as Array<{
        id: string; paper_id: string; payload_json: string; review_status: string; decided_at: string;
        decision_id: string | null; result_json: string | null; manifest_json: string | null; model: string | null;
        title: string | null; auto_state: string | null;
      }>;
    let synchronized = 0;
    const now = this.#now().toISOString();
    const upsert = this.#database.prepare(`INSERT INTO paper_organization_calibration_labels
      (proposal_id,paper_id,normalized_target,section_kind,predicate_class,outcome,exclusion_reason,review_decision_id,
       proposal_hash,resulting_hash,policy_tuple_hash,terminal_at,matures_at,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(proposal_id) DO UPDATE SET normalized_target=excluded.normalized_target,
        section_kind=excluded.section_kind,predicate_class=excluded.predicate_class,outcome=excluded.outcome,
        exclusion_reason=excluded.exclusion_reason,review_decision_id=excluded.review_decision_id,
        resulting_hash=excluded.resulting_hash,updated_at=excluded.updated_at
      WHERE paper_organization_calibration_labels.outcome IS NOT excluded.outcome
        OR paper_organization_calibration_labels.predicate_class IS NOT excluded.predicate_class
        OR paper_organization_calibration_labels.normalized_target IS NOT excluded.normalized_target
        OR paper_organization_calibration_labels.exclusion_reason IS NOT excluded.exclusion_reason
        OR paper_organization_calibration_labels.resulting_hash IS NOT excluded.resulting_hash`);
    this.#database.transaction(() => {
      for (const row of rows) {
        const payload = JSON.parse(row.payload_json) as AgentProposalPayload;
        const decision = row.result_json ? JSON.parse(row.result_json) as {
          edited?: boolean; resultingOrganization?: unknown; automation?: unknown;
        } : null;
        const manifest = row.manifest_json ? JSON.parse(row.manifest_json) as {
          promptHash?: string; schemaHash?: string; paper?: { title?: string };
        } : null;
        const classification = classifyOrganizationProposal(payload, row.title ?? manifest?.paper?.title ?? "");
        const automated = Boolean(decision?.automation);
        const reversed = automated && row.auto_state === "undone";
        const exclusionReason = automated && !reversed ? "automated" : classification.exclusionReason;
        const outcome = exclusionReason ? "excluded"
          : reversed ? "reversed"
            : row.review_status === "rejected" ? "rejected"
              : decision?.edited ? "accepted-edited" : "accepted-unchanged";
        const tupleHash = sha256(stableJson({ modelIdentity: row.model ?? "unknown",
          promptHash: manifest?.promptHash ?? "unknown", schemaHash: manifest?.schemaHash ?? "unknown",
          predicateVersion: PREDICATE_VERSION }));
        upsert.run(row.id, row.paper_id, classification.normalizedTarget, classification.sectionKind,
          classification.predicateClass, outcome, exclusionReason, row.decision_id, sha256(row.payload_json),
          decision?.resultingOrganization ? sha256(stableJson(decision.resultingOrganization)) : null,
          tupleHash, row.decided_at, row.decided_at, now, now);
        synchronized += 1;
      }
    })();
    return { synchronized };
  }

  evaluate(): { predicateVersion: string; windowEnd: string; classes: PredicateClassEvaluation[] } {
    this.syncLabels();
    const windowEnd = this.#now().toISOString();
    const rows = this.#database.prepare(`SELECT proposal_id,predicate_class,outcome,proposal_hash,resulting_hash,
      exclusion_reason FROM paper_organization_calibration_labels ORDER BY terminal_at,proposal_id`).all() as LabelRow[];
    const insert = this.#database.prepare(`INSERT OR IGNORE INTO paper_organization_predicate_evaluations
      (id,evaluation_hash,predicate_version,predicate_class,label_count,accepted_count,excluded_count,wilson_lower,
       sample_hash,passed,reasons_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    const classes = PREDICATE_CLASSES.map((definition): PredicateClassEvaluation => {
      const mine = rows.filter((row) => row.predicate_class === definition.id);
      const included = mine.filter((row) => row.outcome !== "excluded");
      const count = (outcome: string) => included.filter((row) => row.outcome === outcome).length;
      const accepted = count("accepted-unchanged");
      const lower = wilsonLowerBound(accepted, included.length);
      const reasons = [
        ...(definition.blockedReason ? [definition.blockedReason] : []),
        ...(included.length < AUTOMATION_GATES.minimumLabels
          ? [`minimum-labels:${included.length}/${AUTOMATION_GATES.minimumLabels}`] : []),
        ...(lower < AUTOMATION_GATES.wilsonLower ? [`wilson-lower:${lower.toFixed(4)}`] : []),
      ];
      const sampleHash = sha256(stableJson(included.map((row) => ({
        proposalId: row.proposal_id, outcome: row.outcome, proposalHash: row.proposal_hash,
        resultingHash: row.resulting_hash,
      }))));
      const evaluation = {
        predicateClass: definition.id, sectionKind: definition.sectionKind, label: definition.label,
        labelCount: included.length, acceptedCount: accepted, editedCount: count("accepted-edited"),
        rejectedCount: count("rejected"), reversedCount: count("reversed"),
        excludedCount: mine.length - included.length, wilsonLower: lower, passed: reasons.length === 0, reasons,
      };
      const evaluationHash = sha256(stableJson({ predicateVersion: PREDICATE_VERSION, ...evaluation, sampleHash }));
      insert.run(`paper-organization-evaluation:${evaluationHash}`, evaluationHash, PREDICATE_VERSION,
        definition.id, included.length, accepted, evaluation.excludedCount, lower, sampleHash,
        reasons.length ? 0 : 1, stableJson(reasons), windowEnd);
      return { ...evaluation, evaluationHash };
    });
    return { predicateVersion: PREDICATE_VERSION, windowEnd, classes };
  }

  readSwitch(): { status: "enabled" | "suspended"; changedBy: string; changedAt: string; suspensionReason: string | null } {
    const row = this.#database.prepare("SELECT * FROM paper_organization_automation_switch WHERE id=1")
      .get() as Record<string, unknown>;
    return { status: row.status as "enabled" | "suspended", changedBy: String(row.changed_by),
      changedAt: String(row.changed_at), suspensionReason: row.suspension_reason ? String(row.suspension_reason) : null };
  }

  enable(actor = "owner") {
    this.#localMutations += 1;
    this.#database.prepare(`UPDATE paper_organization_automation_switch SET status='enabled',predicate_version=?,
      changed_by=?,changed_at=?,suspension_reason=NULL WHERE id=1`).run(PREDICATE_VERSION, actor, this.#now().toISOString());
    return this.readSwitch();
  }

  suspend(reason = "owner-request", actor = "owner") {
    this.#localMutations += 1;
    this.#database.prepare(`UPDATE paper_organization_automation_switch SET status='suspended',changed_by=?,
      changed_at=?,suspension_reason=? WHERE id=1`).run(actor, this.#now().toISOString(), reason);
    return this.readSwitch();
  }

  processPending(): { observed: number; automatic: number } {
    // Only whole-paper runs (automatic post-summary triggers and backfills) are candidates. A
    // single-section regeneration was requested by the owner, who is looking at the result.
    const proposals = this.#database.prepare(`SELECT p.id FROM proposals p
      JOIN paper_organization_runs r ON r.job_run_id=json_extract(p.payload_json,'$.jobRunId')
      WHERE p.proposal_type='paper-organization' AND p.review_status='pending'
        AND json_extract(p.payload_json,'$.sourceKind')='agent' AND r.scope='all'
      ORDER BY p.created_at,p.id LIMIT 64`).all() as Array<{ id: string }>;
    if (proposals.length === 0) return { observed: 0, automatic: 0 };
    const evaluation = this.evaluate();
    const passing = new Map(evaluation.classes.map((item) => [item.predicateClass, item]));
    let observed = 0;
    let automatic = 0;
    for (const proposal of proposals) {
      try {
        const result = this.#processProposal(proposal.id, passing);
        if (result) observed += 1;
        if (result === "automatic") automatic += 1;
      } catch (error) {
        if (!(error instanceof PaperOrganizationStoreError)) throw error;
      }
    }
    return { observed, automatic };
  }

  automationModel() {
    const evaluation = this.evaluate();
    const counts = Object.fromEntries((this.#database.prepare(`SELECT state,count(*) count
      FROM paper_organization_auto_events WHERE event_kind='automatic' GROUP BY state`).all() as
      Array<{ state: string; count: number }>).map((row) => [row.state, row.count]));
    const labelCount = Number(this.#database.prepare(`SELECT count(*) FROM paper_organization_calibration_labels
      WHERE outcome<>'excluded'`).pluck().get());
    const acceptedToday = Number(this.#database.prepare(`SELECT count(*) FROM paper_organization_auto_events
      WHERE event_kind='automatic' AND state='succeeded' AND local_day=?`).pluck().get(localDay(this.#now())));
    const toggle = this.readSwitch();
    return {
      mode: toggle.status,
      predicateVersion: PREDICATE_VERSION,
      switch: toggle,
      gates: { ...AUTOMATION_GATES },
      labelCount,
      acceptedToday,
      classes: evaluation.classes,
      eventCounts: counts,
      events: this.listEvents(30),
    };
  }

  listEvents(limit = 50) {
    return (this.#database.prepare(`SELECT e.*,c.canonical_title paper_title FROM paper_organization_auto_events e
      LEFT JOIN paper_catalog_documents c ON c.paper_id=e.paper_id
      WHERE e.event_kind<>'shadow' OR e.created_at>=?
      ORDER BY e.created_at DESC,e.id DESC LIMIT ?`).all(this.#localDayStart(), Math.max(1, Math.min(200, limit))) as
      Array<Record<string, unknown>>).map((row) => ({
        id: row.id, proposalId: row.proposal_id, paperId: row.paper_id, paperTitle: row.paper_title ?? null,
        sectionKind: row.section_kind, predicateClass: row.predicate_class, normalizedTarget: row.normalized_target,
        policyId: row.policy_id, kind: row.event_kind, state: row.state, errorCode: row.error_code,
        after: JSON.parse(String(row.after_json)) as unknown,
        createdAt: row.created_at, completedAt: row.completed_at,
      }));
  }

  undoPreview(eventId: string) {
    const event = this.#event(eventId);
    const organization = this.#currentOrganization(event.paper_id);
    const current = this.#section(organization, event.section_kind);
    const before = JSON.parse(event.before_json) as unknown;
    let reason: string | null = null;
    if (event.state !== "succeeded") reason = "event-not-undoable";
    else if (stableJson(current) !== stableJson(JSON.parse(event.after_json))) reason = "section-changed";
    else if (event.section_kind === "primary-direction" && before === null &&
      organization.directions.some((direction) => direction.role === "secondary")) reason = "secondary-requires-primary";
    return { eventId, safe: reason === null, before, after: JSON.parse(event.after_json) as unknown, reason };
  }

  undo(eventId: string) {
    const event = this.#event(eventId);
    const preview = this.undoPreview(eventId);
    if (!preview.safe) throw new PaperOrganizationStoreError("alias-automation-undo-stale", 409);
    const organization = this.#currentOrganization(event.paper_id);
    const before = JSON.parse(event.before_json) as unknown;
    const restored: PaperOrganizationInput = event.section_kind === "alias"
      ? { aliases: before as PaperAlias[], directions: organization.directions }
      : event.section_kind === "primary-direction"
        ? { aliases: organization.aliases, directions: [
          ...(before ? [before as PaperOrganizationInput["directions"][number]] : []),
          ...organization.directions.filter((direction) => direction.role === "secondary"),
        ] }
        : { aliases: organization.aliases, directions: [
          ...organization.directions.filter((direction) => direction.role === "primary"),
          ...(before as PaperOrganizationInput["directions"]),
        ] };
    const result = this.source.savePaperOrganization(event.paper_id, restored, `alias-automation-undo:${event.id}`);
    const now = this.#now().toISOString();
    this.#localMutations += 1;
    this.#database.transaction(() => {
      this.#database.prepare(`UPDATE paper_organization_auto_events SET state='undone',result_json=?,
        updated_at=?,completed_at=? WHERE id=? AND state='succeeded'`).run(stableJson(result), now, now, event.id);
      this.#database.prepare(`INSERT OR IGNORE INTO paper_organization_auto_ineligibility
        (paper_id,normalized_target,reason,source_event_id,created_at) VALUES (?,?,'owner-undo',?,?)`)
        .run(event.paper_id, event.normalized_target, event.id, now);
    })();
    this.syncLabels();
    return { eventId, state: "undone", result };
  }

  reconcileOrphans(): void {
    const now = this.#now().toISOString();
    const rows = this.#database.prepare(`SELECT e.id,e.proposal_id FROM paper_organization_auto_events e
      WHERE e.state IN ('reserved','applying')`).all() as Array<{ id: string; proposal_id: string }>;
    for (const row of rows) {
      const decision = this.#database.prepare(`SELECT result_json FROM review_decisions WHERE proposal_id=?
        ORDER BY created_at DESC LIMIT 1`).get(row.proposal_id) as { result_json: string } | undefined;
      const result = decision ? JSON.parse(decision.result_json) as { automation?: { eventId?: string } } : null;
      const succeeded = result?.automation?.eventId === row.id;
      this.#database.prepare(`UPDATE paper_organization_auto_events SET state=?,result_json=?,error_code=?,
        updated_at=?,completed_at=? WHERE id=?`).run(succeeded ? "succeeded" : "skipped",
          decision?.result_json ?? null, succeeded ? null : "orphaned-reservation-manual",
          now, now, row.id);
    }
  }

  #processProposal(proposalId: string, classes: Map<PredicateClass, PredicateClassEvaluation>):
    "shadow" | "holdout" | "automatic" | null {
    const row = this.#database.prepare(`SELECT p.paper_id,p.payload_json,c.canonical_title title
      FROM proposals p LEFT JOIN paper_catalog_documents c ON c.paper_id=p.paper_id
      WHERE p.id=? AND p.review_status='pending'`).get(proposalId) as {
        paper_id: string; payload_json: string; title: string | null;
      } | undefined;
    if (!row) return null;
    const payload = JSON.parse(row.payload_json) as AgentProposalPayload;
    if (payload.sourceKind !== "agent") return null;
    const classification = classifyOrganizationProposal(payload, row.title ?? "");
    if (classification.exclusionReason || !classification.rationaleComplete) return null;
    const evaluation = classes.get(classification.predicateClass);
    if (!evaluation?.passed) return null;
    if (this.#database.prepare(`SELECT 1 FROM paper_organization_auto_ineligibility
      WHERE paper_id=? AND normalized_target=?`).get(row.paper_id, classification.normalizedTarget)) return null;
    if (this.#database.prepare(`SELECT 1 FROM paper_organization_auto_events
      WHERE proposal_id=? AND event_kind='automatic'`).get(proposalId)) return null;
    if (classification.sectionKind === "alias" && this.#hasLiveCollision(row.paper_id, payload.after as PaperAlias[])) return null;
    const state = this.source.paperOrganizationProposalState(proposalId);
    if (state.applicability !== "ready" || state.materialization !== "not-started") return null;
    const proposalHash = sha256(row.payload_json);
    const snapshotHash = sha256(stableJson({ proposalHash, state }));
    const now = this.#now();
    const day = localDay(now);
    const rationale = [payload.rationale, ...(payload.rationales ?? []).map((item) => item.rationale)]
      .filter((item): item is string => Boolean(item)).join(" ");
    const base = { proposalId, paperId: row.paper_id, classification, proposalHash, snapshotHash,
      evaluationHash: evaluation.evaluationHash, before: payload.before, after: payload.after, day };
    if (this.readSwitch().status !== "enabled") {
      this.#insertEvent({ ...base, kind: "shadow", state: "would-accept", rationale });
      return "shadow";
    }
    if (Number.parseInt(sha256(proposalId).slice(0, 8), 16) % HOLDOUT_MODULUS === 0) {
      this.#insertEvent({ ...base, kind: "holdout", state: "skipped", rationale: "deterministic-manual-holdout" });
      return "holdout";
    }
    const acceptedToday = Number(this.#database.prepare(`SELECT count(*) FROM paper_organization_auto_events
      WHERE event_kind='automatic' AND state='succeeded' AND local_day=?`).pluck().get(day));
    if (acceptedToday >= AUTOMATION_GATES.dailyCap) return null;
    const event = this.#insertEvent({ ...base, kind: "automatic", state: "reserved", rationale });
    if (!event.created) return null;
    const metadata = { actor: "agent-auto", eventId: event.id, policyId: `${PREDICATE_VERSION}:${classification.predicateClass}`,
      policyVersion: 2, evaluationHash: evaluation.evaluationHash, proposalHash,
      predicateVersion: PREDICATE_VERSION, snapshotHash };
    try {
      this.#database.prepare(`UPDATE paper_organization_auto_events SET state='applying',updated_at=? WHERE id=?`)
        .run(now.toISOString(), event.id);
      const result = this.source.decidePaperOrganizationProposal(proposalId,
        { action: "accept", automation: metadata }, event.idempotencyKey);
      const completed = this.#now().toISOString();
      this.#database.prepare(`UPDATE paper_organization_auto_events SET state='succeeded',result_json=?,
        updated_at=?,completed_at=? WHERE id=?`).run(stableJson(result), completed, completed, event.id);
      return "automatic";
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      const stateValue = code.includes("conflict") || code.includes("stale") ? "conflicted" : "failed";
      const completed = this.#now().toISOString();
      this.#database.prepare(`UPDATE paper_organization_auto_events SET state=?,error_code=?,
        updated_at=?,completed_at=? WHERE id=?`).run(stateValue, code, completed, completed, event.id);
      return null;
    }
  }

  #insertEvent(input: { proposalId: string; paperId: string; classification: ProposalClassification;
    kind: "shadow" | "holdout" | "automatic"; state: string; proposalHash: string; snapshotHash: string;
    evaluationHash: string | null; before: unknown; after: unknown; rationale: string; day: string }) {
    const identity = stableJson({ proposalId: input.proposalId, proposalHash: input.proposalHash,
      predicateVersion: PREDICATE_VERSION, kind: input.kind, snapshotHash: input.snapshotHash });
    const key = `alias-automation:${sha256(identity)}`;
    const existing = this.#database.prepare("SELECT id FROM paper_organization_auto_events WHERE idempotency_key=?")
      .pluck().get(key) as string | undefined;
    if (existing) return { id: existing, idempotencyKey: key, created: false };
    const id = `paper-organization-auto-event:${randomUUID()}`;
    const now = this.#now().toISOString();
    this.#database.prepare(`INSERT INTO paper_organization_auto_events
      (id,proposal_id,paper_id,normalized_target,section_kind,predicate_class,policy_id,event_kind,state,proposal_hash,
       snapshot_hash,evaluation_hash,idempotency_key,before_json,after_json,rationale,local_day,created_at,updated_at)
      VALUES (?,?,?,?,?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, input.proposalId, input.paperId,
        input.classification.normalizedTarget, input.classification.sectionKind, input.classification.predicateClass,
        input.kind, input.state, input.proposalHash, input.snapshotHash, input.evaluationHash, key,
        stableJson(input.before ?? null), stableJson(input.after ?? null), input.rationale.slice(0, 2_000), input.day, now, now);
    return { id, idempotencyKey: key, created: true };
  }

  #event(id: string) {
    const row = this.#database.prepare("SELECT * FROM paper_organization_auto_events WHERE id=?")
      .get(id) as Record<string, unknown> | undefined;
    if (!row) throw new PaperOrganizationStoreError("alias-automation-event-not-found", 404);
    return row as { id: string; proposal_id: string; paper_id: string; normalized_target: string;
      section_kind: OrganizationSectionKind; state: string; before_json: string; after_json: string };
  }

  #hasLiveCollision(paperId: string, aliases: PaperAlias[]): boolean {
    return aliases.some((alias) => Boolean(this.#database.prepare(`SELECT 1 FROM paper_aliases
      WHERE normalized_name=? AND paper_id<>? LIMIT 1`).get(normalizePaperLookup(alias.name), paperId)) ||
      Boolean(this.#database.prepare(`SELECT 1 FROM paper_catalog_documents
        WHERE lower(canonical_title)=lower(?) AND paper_id<>? LIMIT 1`).get(alias.name, paperId)));
  }

  #currentOrganization(paperId: string): PaperOrganizationInput {
    const aliases = (this.#database.prepare(`SELECT name,alias_kind,preferred FROM paper_aliases
      WHERE paper_id=? ORDER BY ordinal`).all(paperId) as Array<{
        name: string; alias_kind: PaperAlias["kind"]; preferred: number;
      }>).map((alias) => ({ name: alias.name, kind: alias.alias_kind, preferred: Boolean(alias.preferred) }));
    const directions = (this.#database.prepare(`SELECT topic_id,assignment_role FROM paper_direction_assignments
      WHERE paper_id=? ORDER BY ordinal`).all(paperId) as Array<{
        topic_id: string; assignment_role: "primary" | "secondary";
      }>).map((row) => ({ topicId: row.topic_id, role: row.assignment_role }));
    return { aliases, directions };
  }

  #section(organization: PaperOrganizationInput, sectionKind: OrganizationSectionKind): unknown {
    return sectionKind === "alias" ? organization.aliases
      : sectionKind === "primary-direction"
        ? organization.directions.find((direction) => direction.role === "primary") ?? null
        : organization.directions.filter((direction) => direction.role === "secondary");
  }

  #localDayStart(): string {
    const now = this.#now();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  }
}

export class PaperOrganizationAutoAcceptCoordinator {
  readonly #timer: ReturnType<typeof setInterval>;
  #running = false;
  #closed = false;
  #processedToken: string | null = null;

  constructor(readonly automation: PaperOrganizationAutomation) {
    this.#timer = setInterval(() => this.#tick(), 250);
    this.#timer.unref();
    queueMicrotask(() => this.wake());
  }

  wake(): void {
    if (this.#running || this.#closed) return;
    this.#running = true;
    try {
      // Capture the token before processing so concurrent commits from other connections trigger another pass.
      const token = this.automation.changeToken();
      this.automation.processPending();
      this.#processedToken = token;
    } catch (error) {
      reportBackgroundFailure("paper-organization-auto-accept", error);
    } finally { this.#running = false; }
  }

  #tick(): void {
    if (this.#closed) return;
    let token: string;
    try { token = this.automation.changeToken(); }
    catch (error) { reportBackgroundFailure("paper-organization-auto-accept", error); return; }
    if (token !== this.#processedToken) this.wake();
  }

  close(): void {
    this.#closed = true;
    clearInterval(this.#timer);
    this.automation.close();
  }
}
