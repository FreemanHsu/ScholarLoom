import type { ImportJobError, ImportJobState } from "../domain/import-job.js";
import type { ConversationProposal } from "./conversation-message.js";
import type { RepositoryAssociation } from "./repository-panel.js";

// Browser-side shapes of the JSON returned by /api/papers, /api/directions, /api/domains and
// /api/directions/:id/knowledge.
export type Paper = {
  id: string;
  title: string;
  authors: string[];
  year: number;
  arxivId?: string;
  version: number;
  versionLabel: string;
  sourceType: "arxiv" | "direct-pdf";
  sourceUrl: string;
  updatedAt?: string;
  processing?: { state: ImportJobState; progress: number; needsAttention: boolean; error: ImportJobError | null } | null;
  summaryStatus?: "ready" | "processing" | "failed";
  codeStatus?: "ready" | "failed" | "not-linked";
  pendingReviewCount?: number;
  aliases: Array<{ name: string; kind: "model-name" | "method-name" | "acronym" | "project-name" | "user-defined"; preferred: boolean }>;
  preferredAlias: string | null;
  directions: Array<{ topicId: string; title: string; role: "primary" | "secondary" }>;
  externalIdentities: string[];
  pendingOrganizationCount: number;
  aliasCollision: boolean;
  starred: boolean;
  matchedBy?: { kind: string; value: string; exact: boolean };
};
export type ResearchDirection = {
  id: string;
  title: string;
  aliases: string[];
  scope: string;
  usageLevel: "classification" | "knowledge-ready";
  parentDomainId: string | null;
  revisionId: string;
  markdownHash: string;
  semanticHash: string;
  primaryCount: number;
  secondaryCount: number;
};
export type ResearchDomain = {
  id: string; title: string; aliases: string[]; scope: string; revisionId: string;
  markdownHash: string; primaryCount: number; childCount: number;
};
export type DirectionHierarchyModel = {
  enabled: boolean; everEnabled: boolean; threshold: number; directionCount: number;
  canEnable: boolean; ungroupedPrimaryCount: number; domains: ResearchDomain[];
};
export type TopicKnowledgeModel = {
  topicId: string;
  title: string;
  aliases: string[];
  scope: string;
  parentDomainId: string | null;
  revisionId: string;
  markdownHash: string;
  usageLevel: "classification" | "knowledge-ready";
  eligibilityStatus: string;
  indexed: boolean;
  sections: Record<string, string>;
  provenance: Array<{ sourceType: "summary" | "takeaway"; sourceId: string }>;
  provenanceValid: boolean;
  ownerAttested: boolean;
  drifted: boolean;
  substantiveSections: string[];
};

export type OrganizationSuggestion = {
  id: string;
  changeKind: "alias" | "primary-direction" | "secondary-direction";
  after: unknown;
  before: unknown;
  rationale?: string;
  rationales?: Array<{ name?: string; topicId?: string; rationale: string }>;
  alternatives?: Array<{ topicId: string; rationale: string }>;
  conditionedOnPrimaryTopicId?: string;
  ambiguous?: boolean;
  collisionWarnings?: string[];
  reviewStatus: string;
  applicability: "ready" | "blocked" | "stale";
  materialization: "not-started" | "applying" | "succeeded" | "failed" | "conflicted";
  sequence: number | null;
};

export type OrganizationSuggestionModel = {
  availability: "ready" | "runner-unavailable";
  runs: Array<{ id: string; state: string; sequence: number; scope: string;
    outcomes: Record<string, unknown> | null; error: { code?: string } | null }>;
  suggestions: OrganizationSuggestion[];
};

export type OrganizationQueueItem = {
  paper: {
    id: string;
    title: string;
    authors: string[];
    year: number;
    aliases: Paper["aliases"];
    preferredAlias: string | null;
    directions: Paper["directions"];
    pendingOrganizationCount: number;
  };
  latestRun: OrganizationSuggestionModel["runs"][number] | null;
  sections: {
    alias: OrganizationSuggestion | null;
    primary: OrganizationSuggestion | null;
    secondary: OrganizationSuggestion | null;
  };
  pendingSectionCount: number;
  attention: boolean;
  unclassified: boolean;
  latestSequence: number;
};

export type OrganizationQueueModel = {
  items: OrganizationQueueItem[];
  truncated: boolean;
  counts: { pendingPapers: number; attentionPapers: number; unclassifiedPapers: number };
};

export type TaxonomyProposal = {
  id: string;
  manifestId: string;
  suggested: {
    topicId: string;
    title: string;
    aliases: string[];
    scope: string;
    exclusions: string[];
  };
  representativePaperIds: string[];
  rationale: string;
  ambiguous: boolean;
  overlaps: Array<{ topicId: string; rationale: string }>;
  reviewStatus: string;
  createdAt: string;
};

export type TaxonomyModel = {
  availability: "ready" | "runner-unavailable";
  runs: Array<{
    id: string;
    state: string;
    sequence: number;
    manifestId: string;
    selectionMode: "next" | "regenerate" | "refresh";
    outcome: null | { noNewDirection: boolean; emitted: number; dropped: number; ambiguous: number };
    error: null | { code?: string };
  }>;
  proposals: TaxonomyProposal[];
};

export type TaxonomyPreview = {
  eligibleCount: number;
  selectedCount: number;
  remainingCount: number;
  paperIds: string[];
};

export type BackfillPreview = {
  eligibleCount: number;
  selectedCount: number;
  remainingCount: number;
  staleOldSummaryCount: number;
  activeCampaign: null | { id: string; state: string };
};

export type BackfillModel = {
  campaign: {
    id: string;
    state: string;
    requestedLimit: number;
    eligibleCount: number;
    remainingCount: number;
  };
  counts: { scheduled: number; completed: number; failed: number; skipped: number; remaining: number };
  olderCatalogCount: number;
};

export type OrganizationBatchPreview = {
  action: "accept" | "reject";
  selectedProposalCount: number;
  selectedPaperCount: number;
  eligibleProposalCount: number;
  eligiblePaperCount: number;
  sectionCounts: { alias: number; primary: number; secondary: number };
  samples: Array<{ proposalId: string; paperId: string; paperTitle: string; sectionKind: string }>;
  excluded: Array<{ proposalId: string; reason: string }>;
};

export type OrganizationBatchModel = {
  batch: { id: string; action: string; state: string };
  counts: Record<string, number>;
  papers: Array<{ paperId: string; sections: Array<{
    proposalId: string; sectionKind: string; state: string; errorCode: string | null;
  }> }>;
};

export type OrganizationAutomationModel = {
  mode: "enabled" | "suspended";
  predicateVersion: string;
  switch: { status: "enabled" | "suspended"; changedBy: string; changedAt: string; suspensionReason: string | null };
  gates: { minimumLabels: number; wilsonLower: number; holdoutRate: number; dailyCap: number };
  labelCount: number;
  acceptedToday: number;
  classes: Array<{ predicateClass: string; sectionKind: "alias" | "primary-direction" | "secondary-direction"; label: string;
    labelCount: number; acceptedCount: number; editedCount: number; rejectedCount: number; reversedCount: number;
    excludedCount: number; wilsonLower: number; passed: boolean; reasons: string[] }>;
  eventCounts: Record<string, number>;
  events: Array<{ id: string; proposalId: string; paperId: string; paperTitle: string | null;
    sectionKind: "alias" | "primary-direction" | "secondary-direction"; predicateClass: string | null;
    normalizedTarget: string; kind: string; state: string; errorCode: string | null; after: unknown;
    createdAt: string; completedAt: string | null }>;
};

export type Workspace = {
  paper: Paper & { versionId: string };
  pdf: { pageCount: number; url: string } | null;
  summary: null | {
    status: string;
    sections: Array<{ key: string; title: string; body: string }>;
    claims: Array<{ claim: string; evidence: { id?: string; page: number; verified: boolean } }>;
  };
  processing: null | { jobId: string; state: ImportJobState; progress: number; attempt: number; error: ImportJobError | null };
  repositories: RepositoryAssociation[];
  versions: Array<{ id: string; sourceType: string; sourceVersion: string; sourceUrl: string;
    processingStatus: string; current: boolean; acceptedAt: string | null;
    metadata: { title?: string; authors?: string[]; year?: number } | null;
    summary: { id: string; status: string } | null; conversationCount: number;
    proposalId: string | null; preparation: ReviewProposal["preparation"] | null }>;
};

export type Proposal = ConversationProposal & { oneClickEligible: boolean };

export type ReviewProposal = {
  id: string;
  proposalType: string;
  paperId: string | null;
  reviewStatus: string;
  oneClickEligible: boolean;
  legacySource?: boolean;
  createdAt: string;
  archivedAt: string | null;
  liveDuplicateIds?: string[];
  duplicateAcknowledgementRequired?: boolean;
  sourceConversationHref?: string | null;
  distillationState?: string | null;
  preparation?: { status: string; materialDiff: null | { beforeVersionId: string; afterVersionId: string;
    beforePageCount: number; afterPageCount: number; changedRegions: number;
    changes: Array<{ beforePage: number | null; afterPage: number | null; beforeExcerpt: string | null; afterExcerpt: string | null }> };
    semanticDiff: null | { significance: "minor" | "moderate" | "major" | "unknown"; changes: Array<{
      category: string; summary: string; beforeEvidence: string[]; afterEvidence: string[] }> };
    semanticError: string | null };
  payload: ConversationProposal & { sourceType?: string; currentVersion?: number | string; latestVersion?: number | string;
    candidateVersion?: number | string; candidateVersionId?: string; sourceUrl?: string;
    error?: string; targetKind?: string; targetPath?: string; validationError?: string };
};

export type OpenedPdfSource = { href: string; anchor: string; page: number };

export type ConversationSummary = { id: string; paperId: string; title: string; status: "active" | "archived";
  snapshotIntegrity: "frozen" | "legacy"; continuedFromConversationId: string | null; updatedAt: string };

export type ConversationDetail = {
  conversation: ConversationSummary & { contextSnapshotId: string };
  capabilities?: { takeawayDistillation: boolean };
  contextSnapshot: { id: string; paperVersionId: string; summaryRevisionId: string; extractionRunId: string;
    pageCount: number; repositorySnapshots: Array<{ id: string; commitSha: string }> } | null;
  messages: Array<{ id: string; role: "user" | "assistant"; content: string; inReplyToMessageId: string | null;
    groundingStatus?: string | null;
    citations: Array<{ id?: string; evidenceKind?: string; quote?: string | null; visualObservation?: string | null;
      page?: number | null; kind?: string; sourceHandle?: string;
      verificationStatus: string; locator: Record<string, unknown> }>;
    attempts: Array<{ id: string; attemptNo: number; state: string; runnerKind?: string | null; error: { code?: string } | null;
      receiptCounts?: Record<string, number> & { total: number };
      activities?: Array<{ type: string; text: string; createdAt: string }>; usage?: { status: string; inputTokens: number | null;
        cachedInputTokens: number | null; outputTokens: number | null; totalTokens: number | null; elapsedMs: number | null } | null }>;
    distillations: Array<{ id: string; state: string; trigger: string; outcome: string | null; reasonCode: string | null;
      proposalId: string | null; focus: string | null; error: { code?: string } | null }> }>;
};

export type KnowledgeModel = { pendingProposals: Array<Proposal & { reviewStatus: string; legacySource: boolean;
  title?: string; kind?: string; epistemicStatus?: string; evidenceRationale?: string; caveat?: string | null;
  receiptIds?: string[]; selectionRationale?: string; duplicateHints?: string[]; liveDuplicateIds?: string[];
  duplicateAcknowledgementRequired?: boolean; contractVersion?: string;
  sourceConversationHref?: string | null; distillationState?: string | null;
  source: { conversationId: string; messageId: string } }>;
  confirmedTakeaways: Array<{ id: string; claim: string; revision: number; source: { conversationId: string; messageId: string } }> };

export type KnowledgeConversationSummary = {
  id: string;
  title: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
  messageCount: number;
};

export type KnowledgeConversationDetail = {
  id: string;
  title: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    id: string;
    role: "user" | "assistant";
    ordinal: number;
    content: string;
    answerBasis: "model-knowledge" | "conversation-context" | "curated-evidence" | null;
    coverage: "supported" | "partial" | "none" | "conflicting" | null;
    answer: null | { claims: Array<{ text: string; status: string; citationOrdinals: number[] }>;
      disagreements: string[]; unknowns: string[];
      retrievalSummary: { searched: boolean; queryCount: number; candidateCount: number; openedSourceCount: number;
        usedSourceCount: number; budgetExhausted: boolean; projectionStale?: boolean; lastSuccessfulAt?: string | null } };
    evidenceReceipts: Array<{ id: string; ordinal: number; sourceType: "summary" | "takeaway" | "topic-knowledge";
      sourceId: string; revisionId: string; contentHash: string; title: string;
      trustLabel: "generated-from-primary-source" | "user-confirmed";
      locator: { lineStart: number; lineEnd: number }; quote: string; whySelected: string;
      available: boolean; unavailableReason: "missing" | "ineligible" | "integrity-withheld" | null; href: string | null }>;
    createdAt: string;
  }>;
};

export type KnowledgeAttempt = {
  id: string;
  state: "running" | "succeeded" | "failed" | "canceled" | "interrupted";
  conversationId: string | null;
  error: { code: string; detail: string | null } | null;
};
