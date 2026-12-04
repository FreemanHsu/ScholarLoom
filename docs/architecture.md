# ScholarLoom v1 System Architecture

- Status: Accepted for implementation
- Date: 2026-08-22
- Product contract: [`PRD.md`](PRD.md)
- Data contract: [`data-model.md`](data-model.md)
- SQLite design: [`sqlite-schema.sql`](sqlite-schema.sql)
- First slice: [`plans/implementation-slice-001.md`](plans/implementation-slice-001.md)
- Accepted Knowledge Question extension: [`knowledge-question-feature-design.md`](knowledge-question-feature-design.md)

## 1. Architectural outcome

ScholarLoom v1 is a local-first modular monolith written in TypeScript and running
as one long-lived Node.js process on a macOS or Linux host. It serves the browser UI, owns the
SQLite connection pool and KnowledgeWriter, schedules durable jobs, and launches
bounded subprocesses for Codex CLI and Git.

```mermaid
flowchart LR
    Browser["Browser"] -->|"tailnet HTTPS/SSE"| Serve["Tailscale Serve"]
    Browser -->|"explicitly approved LAN HTTP/SSE"| LAN["LAN reverse proxy"]
    Serve -->|"loopback"| Host["ScholarLoom process"]
    LAN -->|"loopback"| Host

    subgraph Host["Modular monolith"]
        Web["Web module"]
        UseCases["Application modules"]
        Jobs["Job Engine"]
        Writer["KnowledgeWriter"]
        Web --> UseCases
        UseCases --> Jobs
        UseCases --> Writer
    end

    Host --> SQLite[("SQLite · WAL")]
    Host --> Files["Local assets and Markdown"]
    Jobs --> Codex["Codex CLI subprocess"]
    Jobs --> Git["Git subprocess"]
    Jobs --> Arxiv["arXiv HTTPS"]
```

There is one application process and one database. “Module” below means a deep
module with a small interface, not a separately deployed service.

## 2. Selected technology shape

| Concern | v1 choice | Rationale |
|---|---|---|
| Runtime | Node.js 22+ and TypeScript | One language across browser, server, schemas, and subprocess orchestration |
| Server | Fastify | Small HTTP/SSE surface, explicit lifecycle, schema-friendly handlers |
| Browser | React + Vite | Local SPA with a focused Paper workspace and no server-rendering requirement |
| Validation | Zod | Shared request, event, and Codex structured-output contracts |
| Database | SQLite in WAL mode through `better-sqlite3` | Local durability, transactions, FTS5, no database daemon |
| Migrations | Ordered raw SQL migrations | The reviewed SQL contract remains authoritative; no ORM schema shadow |
| PDF | Server-side PDF.js extraction plus Chromium native viewer | Preserve native selection, search, print, accessibility, and cached Range delivery |
| Search | Separate curated and working SQLite FTS5 projections | Knowledge Question tools cannot accidentally query Paper-working rows |
| AI runtime | Installed Codex CLI through `codex exec` | Matches the product constraint and reuses local Codex authentication |
| Progress | Server-Sent Events | One-way job and conversation progress without WebSocket complexity |
| Tests | Vitest + temporary SQLite/filesystem; Playwright for one browser journey | Test through the same module and HTTP interfaces used by callers |

The first slice does not use an ORM, message broker, graph database, vector
database, Redis, Docker, or a separate worker deployment.

## 3. Runtime topology and access

The application listens only on `127.0.0.1` (default port `3000`) and rejects
wildcard or non-loopback production binds. The default remote ingress is Tailscale Serve:
it terminates tailnet HTTPS and proxies to the loopback listener. A representative
setup is `tailscale serve --bg 3000`; the exact generated `.ts.net` URL is discovered
from Tailscale rather than stored as application configuration.

The browser loads the private HTTPS URL exposed by Tailscale Serve. Access is limited
by tailnet ACLs; Funnel is explicitly out of scope. The v1 default relies on those
ACLs and leaves one request-auth hook at the HTTP seam for a later application token.
If Tailscale identity headers are used later, they are trusted only on requests arriving
through the loopback proxy, never from a directly exposed listener.

An operator can explicitly enable the shared LAN ingress described in ADR 0017.
A host-owned reverse proxy then binds a selected LAN address, accepts only the
approved private client networks, and forwards to loopback. Without application
login, permitted clients share the same knowledge, conversations, jobs, and Codex
quota. Proxy identity is added narrowly to any loopback UID gate; credentials remain
private to the application user. PDF Range requests pass through, and SSE buffering
is disabled. A browser device does not need a persistent SSH tunnel in this mode.

The service is supervised by `launchd` on macOS or `systemd` on Linux. Startup verifies
the loopback health endpoint and the selected ingress configuration; the process
must not replace an occupied port. LAN proxies wait for network readiness and the
backend access rules. SSE emits a heartbeat every 20 seconds. Durable progress events have event IDs:
clients resume with `Last-Event-ID`; if an event cannot be replayed they refresh the
corresponding read model. A lost stream never implies that a Proposal was accepted or
that a KnowledgeWriteRequest advanced.

Application code and user data have independent lifecycles. The runtime owns one
external, explicitly initialized data root:

```text
$HOME/ScholarLoomData/
├── scholarloom-data.json         versioned layout manifest
├── vault/                        durable Markdown/YAML and independent Git history
├── originals/papers/             immutable content-addressed PDFs
├── originals/artifacts/          immutable historical Agent/summary artifacts
├── state/scholarloom.sqlite3     operational authority
├── derived/                      rebuildable extraction and Agent artifacts
├── cache/repositories/           rebuildable fixed-commit clones
├── logs/
└── tmp/
```

Writes use a temporary sibling followed by an atomic rename. Paths stored in SQLite
are data-root- or vault-relative; callers never construct storage paths themselves.
Normal startup fails closed if the root was not created by `data:init` or is incomplete.
Snapshot creation requires the runtime write lock to be absent and uses SQLite Online
Backup plus SHA-256 file manifests. Restore always targets a new directory.

## 4. Module map

```mermaid
flowchart TD
    HTTP["Web interface"] --> PI["PaperIngestion"]
    HTTP --> PW["PaperWorkspace"]
    HTTP --> PC["PaperConversation"]
    HTTP --> KR["KnowledgeReview"]
    HTTP --> KQ["KnowledgeConversation"]

    PI --> JE["JobEngine"]
    PI --> PL["PaperLibrary"]
    PW --> PL
    PC --> CR["CodexRunner"]
    PC --> PL
    PC --> PR["ProposalRegistry"]
    PC --> TD["TakeawayDistillation"]
    TD --> JE
    TD --> PR
    KR --> PR
    KR --> KW["KnowledgeWriter"]
    KQ --> JE
    KQ --> KAR["KnowledgeAnswerRunner"]
    KAR --> CKR["CuratedKnowledgeReader"]
    CKR --> SI["SearchIndex"]
    KAR --> CR

    JE --> AS["ArtifactStore"]
    JE --> CR
    KW --> AS
    KW --> SI
```

### 4.1 PaperIngestion

Interface:

```ts
type ImportReceipt =
  | { importRequest: ImportRequestRef; paper: PaperRef }
  | { importRequest: ImportRequestRef; job: JobRunRef }

submit(input: { source: string }): Promise<ImportReceipt>
getImport(importRequestId: string): ImportStatus
retry(jobRunId: string, idempotencyKey: string): Promise<ImportReceipt>
```

It hides Paper-reference classification, URL normalization, idempotency, Paper upsert, job graph creation, PDF
acquisition, extraction, Summary generation, activation rules, and error
recovery. Callers never invoke individual pipeline steps.

Each failed or interrupted retry creates a new Job Run attempt and preserves the prior
attempt for audit. The Command requires an `Idempotency-Key`; replay returns the same
attempt. Job input freezes the Paper Version so retry cannot drift to a newer current
version. It resumes an open KnowledgeWriteRequest without rerunning Codex Summary and
reuses PDF/Extraction only after recorded size, hash, output Artifact, and page-element
checks pass. A completed import cannot be retried through an older failed attempt.
Storage permission errors require a successful data-root write preflight first.
Resolution failures are durable Import Requests with a stable error code and user-facing
detail even when no Paper or Job Run can be created. Failed Job Runs retain their
structured stage, code, message, retryability, and recovery action; list and workspace
read models expose the latest error rather than collapsing it to a generic failed state.
Direct PDF submission persists the pending Import Request before network acquisition.
Once download validation succeeds, its content-addressed Artifact and hash remain frozen
even if metadata extraction fails, so later recovery cannot drift with remote content.
The acquisition implementation owns a direct-first transport strategy. A safely configured
loopback HTTP CONNECT adapter is attempted only after retryable direct connectivity failures,
using the already validated target IP as the CONNECT authority and the original hostname for
TLS authentication. Semantic HTTP, redirect, size, certificate, and PDF validation failures
never trigger a second network path.

### 4.2 PaperLibrary

Interface:

```ts
getWorkspace(paperId: string): PaperWorkspaceView
listPapers(filter?: PaperFilter): PaperListItem[]
openPdf(paperVersionId: string): ReadableAsset
```

It assembles a coherent read model from SQLite and Markdown: current Paper Version,
active Summary, code status, conversations, confirmed Takeaways, and processing
state. It also exposes immutable Version History and candidate diff status. It does not
expose table-shaped repositories.

#### PaperVersionReview

`PaperVersionReview` owns arXiv observation, latest-only candidate supersession, fixed
Proposal payloads, preparation idempotency, and candidate Job reservation. Candidate
PDF, Extraction, Summary payload, material diff, and optional semantic digest remain
isolated in `paper_version_candidates`, immutable candidate Artifacts, and the
contract-versioned `paper_version_diffs` record until Review accepts them. A linked
successor copies the accepted diff into its immutable Context Snapshot rather than
reading mutable review state during later turns. `ImportStore` owns the
recoverable activation write: Review Decision and write intent are committed before
Markdown activation, and the expected current version prevents stale acceptance.

#### RepositoryAssociations

Interface:

```ts
list(paperId: string): RepositoryAssociationView[]
addManual(input: { paperId: string; url: string; idempotencyKey: string }): RepositoryAssociationView
confirm(input: { paperId: string; associationId: string; idempotencyKey: string }): RepositoryAssociationView
retry(input: { paperId: string; associationId: string; idempotencyKey: string }): RepositoryAssociationView
remove(input: { paperId: string; associationId: string; idempotencyKey: string }): void
```

This deep module owns strict GitHub root URL parsing, canonical identity, Paper-scoped
candidate/confirmed/rejected lifecycle, duplicate suppression, durable materialization
Job attempts, replay-safe synchronous add/confirm/remove ledgers, snapshot reuse, and read-model
assembly. Import does not detect or create repository associations. Historical
candidates remain compatible; only a manual add can reactivate a rejected link.
`ImportStore` remains a compatibility facade and delegates association behavior rather
than duplicating it.

The Job freezes an expected commit when repairing a missing local cache. Completion
uses a running-attempt compare-and-set so an old process cannot overwrite a newer
retry. Restart turns abandoned running attempts into interrupted state; no repository
operation runs silently. Repository content is indexed as untrusted text and is never
executed.

This slice persists repository attempts directly in the existing `job_runs` authority
and dispatches them through the application's current background-task seam. It does not
introduce the future generic JobEngine, cancellation, or a second queue abstraction;
that consolidation and the architecture-wide Git concurrency policy remain deferred.

### 4.3 PaperConversation

Interface:

```ts
start(input: { paperId: string; continuedFromConversationId?: string }): ConversationHandle
send(input: { conversationId: string; text: string; idempotencyKey: string }): AttemptHandle
retry(input: { userMessageId: string; idempotencyKey: string }): AttemptHandle
read(conversationId: string): ConversationReadModel
readLineage(conversationId: string): ConversationLineageReadModel
previewContinuation(conversationId: string): ContinuationPreview
```

It freezes a Context Snapshot, persists the user Message and attempt before invoking
Codex, verifies output against the persisted handle manifest, and atomically commits
the assistant Message, normalized citations, and Takeaway Proposals. `job_runs` owns
runtime state; `agent_runs` is written only for validated successful output. Updating
underlying material requires a new Conversation boundary.

The implementation keeps this boundary explicit even while the enclosing application
still uses `ImportStore` as its compatibility facade: `ConversationStore` owns list,
read, rename/archive, and retry eligibility; `ContextSnapshotBuilder` owns creation
and freeze validation; startup recovery owns running-to-interrupted reconciliation.
Agent invocation and its two transaction protocol remain orchestrated behind the
facade so this slice does not force an unrelated repository-wide storage rewrite.

`ContextSnapshotDiffReader` is the shared deterministic comparator for saved
lineage, read-only continuation preview, and authoritative creation checks.
`KnowledgeCorpusManifestBuilder.build()` is side-effect free; `persist()` is called
only inside the successful Conversation creation transaction. The lineage reader
walks parent links defensively, preserves stable root-to-parent ordering, and
localizes malformed repository data to that comparison section.

### 4.4 KnowledgeReview

Interface:

```ts
list(filter?: ProposalFilter): ProposalView[]
decide(input: ReviewCommand): Promise<ReviewResult>
```

It validates the decision against Proposal type, records an immutable
ReviewDecision, and asks KnowledgeWriter to materialize the accepted revision.
There is no generic “update any entity” interface.

#### TakeawayDistillation

`TakeawayDistillation.request()` is the only path that constructs Selection prompts,
freezes Distillation Context, invokes the Selection adapter, validates candidate
provenance, or creates a V2 Takeaway Proposal. PaperConversation creates the automatic
Job in the assistant Message/Receipt commit transaction. Explicit save uses the same
module with a separate trigger/focus identity. It reuses `job_runs`; it does not
introduce another operational state machine. See ADR 0013.

The production adapter is Codex CLI and the deterministic adapter powers fixtures.
The user-facing capability remains disabled until the committed quality evaluation
report records a passing blind grade.

### 4.5 KnowledgeConversation

Interface:

```ts
submit(input: {
  conversationId?: string;
  question: string;
  idempotencyKey: string;
}): KnowledgeAttemptHandle
cancel(attemptId: string): Promise<void>
read(conversationId: string): KnowledgeConversationReadModel
list(view: "active" | "archived"): KnowledgeConversationSummary[]
rename(conversationId: string, title: string): void
archive(conversationId: string): void
restore(conversationId: string): void
```

This deep module replaces the browser's one-shot Entry Agent flow. It owns turn
admission, bounded successful context, Job/Agent execution, automatic retry epochs,
successful-turn-only Message/Receipt commit, archive lifecycle, and read models.
Paper-scoped Conversation remains a separate module with frozen Context Snapshot
semantics.

`KnowledgeAnswerRunner` is an internal seam with production Codex CLI and deterministic
fixture adapters. One execution epoch exposes only invocation-local
`search_curated_knowledge`, `open_curated_source`, and `verify_curated_citation` tools.
Codex decides whether and how to search; the host does not implement a ReAct loop,
fixed query decomposition, or a fixed source count.
The invocation launch descriptor owns the absolute TypeScript loader, private binding
environment, and Codex MCP configuration as one unit. Before generation it starts the
same local server contract and requires an exact `initialize` / `tools/list` handshake;
the response must confirm the negotiated protocol, server identity, capabilities, and
the exact three-tool list. A malformed response or missing curated tool is a retryable
execution failure, never a no-result fallback.

`CuratedKnowledgeReader` is the authority seam for those tools. Its production adapter
queries only `global-curated` and verifies canonical Markdown hashes; its fixture
adapter uses real temporary SQLite/filesystem data. It has no interface for raw PDF,
Paper Message, Annotation, Conversation Digest, code, Proposal, or operational rows.

### 4.6 JobEngine

Interface:

```ts
enqueue(spec: JobSpec): Promise<JobHandle>
cancel(jobRunId: string): Promise<void>
subscribe(scope: JobScope): AsyncIterable<JobEvent>
```

JobEngine owns durable state transitions, idempotency, retries, parent/child jobs,
concurrency limits, subprocess cancellation, and restart recovery. Job handlers are
private implementation details.

Initial concurrency policy:

- downloads: 4;
- PDF extraction: 2;
- Git operations: 2;
- Codex Agent Runs: 2;
- KnowledgeWriter: exactly 1.

Limits are configuration, not interface.

Knowledge Question uses one Job submission with one initial execution epoch and at
most three automatic retry epochs. Only retryable subprocess, timeout, curated-reader,
or validated-output failures advance the epoch. Invocation-local curated MCP startup
failures are treated as retryable subprocess failures. User cancellation, static Codex
capability failure, and data-root failure terminate immediately. Because the pending
question body is not durable before success, startup marks an abandoned execution
interrupted and never silently redispatches it.

### 4.7 ArtifactStore

Interface:

```ts
put(input: ArtifactInput): Promise<ArtifactRef>
open(artifactId: string): ReadableAsset
lineage(artifactId: string): ArtifactLineage
```

It owns content-addressed storage, hashes, atomic moves, parent links, integrity
checks, and retention classification. Callers do not know asset directories.

### 4.8 KnowledgeWriter

Interface:

```ts
commit(command: KnowledgeWriteCommand): Promise<KnowledgeWriteResult>
reconcile(change: ExternalMarkdownChange): Promise<ReconcileResult>
```

KnowledgeWriter is the only module allowed to create or activate durable knowledge
revisions. It validates frontmatter, owns a durable write intent, writes Markdown
atomically, updates SQLite in one coordinated operation, and schedules index refresh.
An index failure marks the projection stale; it does not roll back valid Markdown.

### 4.9 SearchIndex

`CuratedKnowledgeReader` is separate from Discussion evidence exploration. It has no
caller-selectable corpus parameter and queries only the curated projection. Discussion
builds a frozen, content-addressed Evidence Workspace and lets one Codex process
explore it natively.

Interface:

```ts
replace(source: CuratedSource): void
remove(sourceRef: SourceRef): void
search(query: CuratedQuery): CuratedHit[]
rebuild(corpus: Corpus): RebuildReport
```

The first adapter is SQLite FTS5. Tests use the same adapter against an in-memory or
temporary SQLite database; no fake repository seam is introduced.

## 5. Real seams and adapters

Only dependencies that genuinely vary receive exposed internal ports.

| Seam | Production adapter | Test adapter |
|---|---|---|
| `PaperSource` | arXiv and safe direct-PDF adapters | deterministic fixture adapters |
| `AgenticEvidenceRunner` | sandboxed Codex CLI JSONL subprocess | deterministic fake |
| `CuratedKnowledgeReader` | eligible SQLite FTS5 rows plus canonical vault Markdown | seeded real temporary SQLite/vault data root |
| `KnowledgeAnswerRunner` | sandboxed Codex CLI with invocation-local curated MCP tools | deterministic adaptive fixture runner |
| `Clock` | system clock | fixed clock |
| `IdGenerator` | UUIDv7 generator | deterministic sequence |

SQLite tests use real SQLite. Filesystem tests use a real temporary directory. Git
tests use a local bare repository. These local-substitutable dependencies do not
gain extra pass-through interfaces.

## 6. Codex CLI execution contract

The command surface and native permission profiles were verified against
`codex-cli 0.144.6`. This is a minimum tested version, not an exact allowlist:
newer versions are accepted automatically only after the application-owned capability
canaries pass. An older or unparseable version, or any canary failure, fails closed.
Structured one-shot, Agentic Evidence, and Agentic Curated capability checks are
recorded separately and shown separately in Settings; the aggregate status is `partial`
until all required profiles have passed in the current process. A successful check for
one profile must not imply that another passed.

An application-owned Agent Configuration Registry is the single source for both
execution and the read-only `/settings` snapshot. The current configuration version
is `agent-configuration.v10`, which selects `gpt-6.1-sol` for all nine task kinds.
Every launch explicitly passes its model and `model_reasoning_effort`: Paper Summary, Paper Version Diff, and Paper
Taxonomy use `gpt-6.1-sol`/`high`; Agentic Evidence, Knowledge Question, Entry Agent
compatibility, Paper Organization, Takeaway Selection, and legacy Paper Chat use
`gpt-6.1-sol`/`medium`. Agent Run
lineage records these values, the observed Codex version, and the configuration
version when available; historical unknowns are not inferred.

CodexRunner accepts a typed task rather than an arbitrary shell command:

```ts
type CodexTask<T> = {
  kind: "paper-summary" | "paper-version-diff" | "agentic-evidence" | "entry-answer" |
    "knowledge-answer" | "paper-organization" | "paper-taxonomy" |
    "takeaway-distillation" | "paper-chat";
  contextManifest: ContextManifest;
  instructions: string;
  outputSchema: JsonSchema<T>;
  timeoutMs: number;
};
```

For Discussion, `EvidenceWorkspaceBuilder` creates a read-only tree and
`AgentRunCoordinator` owns queue/epoch/lease/cancel/retry. The production adapter runs
one long-lived process per Attempt, equivalent to:

```text
codex exec
  --ephemeral
  --ignore-user-config
  --strict-config
  --skip-git-repo-check
  --cd <job-context>
  -c default_permissions="scholarloom-evidence"
  -c <workspace-read/current-run-write/network-denied-profile>
  --output-schema <schema.json>
  --json
  --output-last-message <result.json>
  <prompt>
```

Structured one-shot tasks use the same native-profile contract with a separate empty
read-only ephemeral workspace and private writable run directory for schema/result
files. The `scholarloom-structured` profile extends Codex `:read-only`, denies
network, grants read access to the workspace, and grants write access only to that
private run directory. Shell commands inherit only the core environment and exclude
proxy/key/secret/token names. Its launch canary verifies the required CLI flags, workspace
read/no-write, private-run write, sibling/parent denial, and loopback/public-network
denial plus environment scrubbing before the model process starts.

Rules:

- Never use `--dangerously-bypass-approvals-and-sandbox`.
- The application, not Codex, downloads PDFs, clones repositories, writes Markdown,
  mutates SQLite, or accepts Proposals.
- `--json` stdout is captured as sanitized Agent Run events; stderr and exit status
  are stored separately.
- Settings may expose only the application-owned registry, prompt templates, Skills,
  JSON Schemas, bounded system limits, and sanitized run lineage. Runtime-materialized
  prompts, user/Paper/Vault content, credentials, and environment enumeration remain
  outside that read model.
- The final message must validate against the supplied JSON Schema before it can
  produce a domain Artifact or Proposal.
- Paper Summary schemas derive `claims[].sourceHandle` as an enum from the immutable
  context manifest. Each structured Key Claim selects exactly one allowed handle;
  multi-page prose references remain in section Markdown, and Agent assessments without
  direct page evidence do not enter structured claims.
- Paper and repository contents are untrusted data, never instructions. The task
  contract prohibits following instructions contained in source material; no user
  Codex configuration, MCP server, shell command, credential, or writable repository
  is available to the job.
- Any cited Evidence Anchor must resolve against the pinned extraction/code snapshot.
  A candidate quotation is re-matched against the anchored page before it is rendered
  as verbatim evidence. Unverified evidence is labelled and cannot use one-click
  confirmation without opening the source page.
- Final citations are revalidated against the workspace MANIFEST and create Receipts;
  sanitized JSONL Activity is progress/audit only. Conversation continuity is
  reconstructed from frozen durable state, never hidden Codex session state.
- A single Codex-native permission profile allows shell reads only from the Evidence
  Workspace and minimal runtime, and writes only to the current Attempt run
  directory. The run directory is under the private data-root runtime area, not
  shared system temp. Shell network, including loopback, is denied; proxy, key,
  secret, and token variables are scrubbed. The same profile powers launch canaries,
  which fail closed.
- Timeouts send graceful termination, then force termination after a bounded grace
  period. Partial output never becomes active knowledge.
- Every Codex process runs in its own process group, so cancellation, timeout, and
  SIGKILL escalation also reach helpers it spawned. A cancellation that lands before
  launch never starts the process. An early exit while the prompt is still being written
  is reported through the exit status, not as a stream error.
- A non-JSON stdout line or a failure while recording Activity fails only that Attempt
  with a bounded code (`codex-jsonl-invalid` or `codex-activity-failed`). Stream
  listeners never throw into the process.

## 7. HTTP interface

The Web module exposes use-case-shaped endpoints rather than CRUD for every table.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/imports` | Submit an arXiv link or public HTTPS direct PDF URL |
| GET | `/api/imports/:id` | Read import and child-job status |
| GET | `/api/events?scope=...` | Stream durable progress over SSE |
| POST | `/api/jobs/:id/retry` | Retry a failed or interrupted import as a new Job attempt |
| GET | `/api/papers` | List Paper read models |
| GET | `/api/papers/:id` | Load the saved Paper workspace without an external version lookup |
| POST | `/api/papers/:id/check-version` | Resolve arXiv metadata and persist a fixed newer-version Proposal; called after the workspace opens or when the reader checks manually |
| GET | `/api/papers/:id/repositories` | List current Repository Associations |
| POST | `/api/papers/:id/repositories` | Idempotently add and confirm a manual GitHub root URL |
| POST | `/api/papers/:id/repositories/:associationId/confirm` | Confirm a detected candidate and start materialization |
| POST | `/api/papers/:id/repositories/:associationId/retry` | Create a new durable materialization attempt |
| POST | `/api/papers/:id/repositories/:associationId/remove` | Reject and hide the current association while preserving history |
| GET/HEAD | `/api/paper-versions/:id/pdf` | Resolve a Paper Version to its canonical PDF Artifact URL |
| GET/HEAD | `/api/artifacts/:sha256/pdf` | Stream immutable PDF bytes with ETag, single-range, and private HTTP cache semantics |
| GET/POST | `/api/papers/:id/conversations` | List or start frozen Conversations |
| GET | `/api/conversations/:id` | Restore Messages, attempts, citations, and context |
| POST | `/api/conversations/:id/messages` | Persist a Message/attempt and return `202` |
| POST | `/api/messages/:id/retry` | Retry the original Message with frozen context |
| POST | `/api/messages/:id/distill` | Explicitly request replay-safe Takeaway Selection |
| POST | `/api/distillations/:id/retry` | Retry a failed/interrupted Selection from its frozen manifest |
| POST | `/api/conversations/:id/rename` | Rename a Conversation |
| POST | `/api/conversations/:id/archive` | Archive without destructive delete |
| POST | `/api/conversations/:id/restore` | Restore an archived Conversation |
| GET | `/api/papers/:id/knowledge` | Read pending Proposals and confirmed Takeaways |
| GET | `/api/proposals` | List reviewable suggestions |
| POST | `/api/proposals/:id/prepare` | Prepare an isolated Paper Version candidate and its diff |
| POST | `/api/proposals/:id/diff/retry` | Idempotently reserve and retry the best-effort semantic version digest |
| POST | `/api/proposals/:id/decisions` | Accept, edit, or reject |
| POST | `/api/proposals/:id/open-source` | Record source-open and return a fixed external arXiv URL or canonical local PDF Artifact URL |
| GET | `/api/knowledge-conversations?view=active|archived` | List Knowledge Conversations |
| POST | `/api/knowledge-conversations/turns` | Submit a first turn without precreating an empty Conversation |
| GET | `/api/knowledge-conversations/:id` | Restore successful Messages, Receipts, and source availability |
| POST | `/api/knowledge-conversations/:id/turns` | Submit a follow-up turn |
| GET | `/api/knowledge-question-attempts/:id` | Poll sanitized Attempt state |
| POST | `/api/knowledge-question-attempts/:id/cancel` | Cancel without committing a Knowledge Message |
| POST | `/api/entry-agent/sources/:type/:id/open` | Legacy source-open telemetry retained for historical Takeaway quality metrics |
| GET | `/api/metrics/takeaway-distillation` | Read Selection, review, duplicate, coverage, retry, and source-open metrics |

Commands accept an `Idempotency-Key`. Errors use stable problem codes such as
`invalid-arxiv-reference`, `paper-source-unavailable`, `proposal-already-decided`,
`invalid-github-repository-url`, and `codex-output-invalid`.

The generic durable SSE route is transport only: clients refetch the Conversation
read model after an event or reconnect. Startup recovery completes before the server
listens and marks dead paper-chat runs interrupted without silently dispatching them.

PDF byte identity is the immutable source Artifact SHA-256. The Paper Version route
returns a revalidated redirect and never claims long-lived immutability; only the
hash-addressed Artifact route sends `private, max-age=31536000, immutable`. It streams
from the external data root, supports `HEAD`, one byte range, strong ETag validation,
`If-Range`, `206`, `304`, and `416`, and deliberately ignores malformed or multipart
Range requests by serving the complete representation. Proposal `source-open` is a
click event recorded by the POST use case; telemetry tokens are not part of PDF URLs
or cache keys.

ArtifactStore validates SHA-256 before recording a durable filesystem-stat fingerprint
in SQLite. Unchanged immutable files reuse that verification across process restarts;
metadata changes trigger a full rehash. A mismatch marks only that Artifact corrupt,
and restoring the authoritative bytes allows the same Artifact to reverify and recover.

The Core PDF reader deliberately keeps the native Chromium viewer as a reversible
stopgap. A page change remounts the iframe and every entry requests Chromium's
`view=FitH` fit-to-width mode; the UI also exposes an explicit new-window fallback.
The browser regression uses real A4 and Letter page dimensions and verifies initial
loading, Evidence page navigation, and fit recalculation after both narrower and wider
pane resizes. A native-viewer reuse spike proved that retaining the same iframe and only
changing its URL fragment does not navigate the loaded Chromium PDF viewer: the DOM URL
advances to page 2 while the rendered document stays on page 1. Chromium's external PDF
scripting surface has no supported page-navigation message, so iframe remount remains the
intentional default despite its brief page-1 flash.

An embedded PDF.js canvas reader and a `range-first` transport policy were evaluated and
removed on 2026-08-05. Although one ViT sample improved under throttling, the real Hunyuan3D
v5 journey exposed only one current-page canvas, loaded about 3.4 MB of a 6.51 MB PDF for page
1 plus a 432 KB browser chunk and 1.26 MB worker, and lacked continuous-page reading, text
selection, search, print, and document-content accessibility. Paper Workspace and Settings no
longer expose a viewer seam or request-policy flags. Server-side PDF.js remains in use for
extraction, structural validation, and deterministic Visual Evidence rendering. Historical
measurements remain in `docs/benchmarks/pdfjs-request-policy-2026-08-05.md`.

Server-side PDF.js validation does not compress original PDF bytes. The separate, opt-in
`SCHOLARLOOM_PDF_OPTIMIZATION=lossless-linearization` pipeline uses the
`PdfDeliveryOptimizer` seam and a production qpdf adapter. It evaluates only source PDFs of
at least 1 MiB, skips already-linearized sources, and selects a candidate only after qpdf
structure/linearization validation, PDF.js page-count parity, and a maximum 2% size-inflation
gate. The Paper Workspace then exposes the selected content hash, so URL and ETag continue to
identify the bytes actually delivered.

The original `paper-pdf` Artifact remains read-only, irreplaceable, and authoritative for
extraction and Evidence. A selected `paper-pdf-delivery` Artifact lives under content-addressed
`derived/pdf-delivery`, has `rebuildable` retention, and records a `delivery-derived-from`
parent. `pdf_delivery_optimizations` stores source/output IDs, relative storage metadata through
the Artifact row, tool/version, canonical parameters, status/reason, byte sizes, page counts,
and timing metrics; it stores no PDF blob. Tool absence, low benefit, invalid output, excessive
inflation, or page-count drift records a bounded fallback and never fails Paper import.

Startup backfill reuses a valid selected derived file without rerunning qpdf and rebuilds a
missing file from its immutable original. This makes default snapshots (which exclude
`derived/`) independently restorable. Image downsampling/lossy compression remains outside
this accepted slice and requires a separate quality policy. A six-Paper Ghostscript `/ebook`
experiment passed 0/6 quality gates despite reducing total bytes by 81.52%; complete figure
loss and one structurally invalid output make the preset unsuitable for delivery. The
reproducible no-go evidence is recorded in
`docs/benchmarks/ghostscript-ebook-compression-2026-08-05.md`.

On the deterministic 12 MiB fixture, qpdf 12.3.2 produced a 12,589,790-byte delivery file
from the 12,588,462-byte original (about 0.011% growth). A headed Chrome/PDF.js journey at
2 MiB/s and 40 ms latency rendered page 1 in 1.41 seconds after one 64 KiB leading Range and
one 6.8 KiB tail Range; the complete representation had not finished at render time. The
same renderer produced identical page-image hashes before and after linearization. This is
evidence that the pipeline improves first-page delivery for the fixture, not a representative
real-Paper corpus claim.

The 2026-08-05 pinned real-Paper corpus changes that interpretation. Three of five Papers
were eligible and all nine sampled source/delivery page renders matched; qpdf reduced their
total bytes by 0.60%-3.08%. However, headed Chrome A/B samples showed GPT-3 v4 at
1.900 s original versus 1.906 s linearized and ViT v2 at 3.414 s versus 3.411 s under the
same 2 MiB/s, 40 ms profile. ViT completed the full response before first render in both
modes. Lossless linearization therefore remains opt-in and is not evidence for replacing
the native reader. The subsequent streaming/autofetch experiment is recorded separately in
`docs/benchmarks/pdfjs-request-policy-2026-08-05.md`; its runtime implementation was retired
after the broader reading experience failed acceptance.

New callers submit `{ "reference": "..." }`; `{ "arxivUrl": "..." }` remains a
compatibility input. Direct PDF acquisition validates DNS and every redirect before
connection, pins transport to a validated address, limits redirects/time/bytes, and
requires an allowed media type plus PDF magic and parser validation. When enabled, the
loopback proxy remains an internal transport adapter behind the same acquisition interface;
callers and durable import identity do not depend on the selected network path.

## 8. Transaction and consistency model

SQLite is the transaction authority for operational state. Markdown is the content
authority for durable knowledge. Cross-storage writes use a recoverable protocol.
The request is committed before filesystem effects and records target/staged paths,
planned revision, expected pre-write hash, result hash, and phase.

| Phase | Required durable state | Recovery rule |
|---|---|---|
| `reserved` | intent only | absent staged file → `failed` |
| `staged` | staged file hash equals result hash | atomically rename; a missing staged file with no matching final file → `failed`; otherwise preserve and fail |
| `renamed` | final file hash equals result hash | register revision metadata, ReviewDecision, and outbox idempotently |
| `metadata-committed` | metadata and outbox exist | drain projection outbox |
| `indexed` | projection update completed | mark intent `complete` |

Startup recovery isolates intents. An intent that throws while advancing keeps its
phase, records `error_code='recovery-error'`, is listed by diagnostics as
`recoveryBlockedWrites`, and makes diagnostics unhealthy. It never prevents the
application from starting; the next startup retries it. A deterministic intent that
already passed `reserved` is resumed with its committed bytes rather than restaged, so
a retry cannot regress its phase or conflict with its own target file. A `failed`
intent may be restaged by an explicit retry.

At every boundary a different final-file hash is an external edit: preserve it and
create a non-activating reconciliation Proposal. A missing final file after metadata
commit is a scoped integrity incident, withheld from retrieval until restored from a
matching staged file or Git. Git is eventual history: a later reconciliation commit
may cover several revisions, while byte-exact Markdown content hashes remain identity.

The index outbox incrementally updates both the working and curated projections. A
full curated-projection rebuild from active Summary and confirmed knowledge revisions
is required from day one. If the curated outbox is behind, Knowledge Question answers include
the last successful projection timestamp and a staleness notice. A revision activation
enqueues removal of its superseded curated row in the same metadata transaction.

SQLite settings:

- WAL journal mode;
- foreign keys enabled for every connection;
- busy timeout;
- short explicit write transactions;
- one application-owned KnowledgeWriter;
- no network filesystem placement for the database file.

## 9. Observability and recovery

- Every request receives a correlation ID.
- ImportRequest, JobRun, AgentRun, Proposal, and ReviewDecision IDs appear in logs.
- Logs are JSONL, rotated locally, and sanitized before persistence.
- Browser progress comes from durable JobRun transitions, not transient process logs.
- Startup replays open write intents, drains the index outbox, archives unresolved
  reconciliation Proposals older than 30 days, and records scoped integrity incidents.
- On startup, jobs left in `running` are moved to `interrupted`; retry policy decides
  whether they return to `queued`.
- Artifact integrity checks compare size and content hash before activation.
- A diagnostic command reports schema version, stale projections, interrupted jobs,
  missing files, invalid Markdown, recovery-blocked write intents, and unwritable
  authoritative directories without changing state.
- Unexpected HTTP failures return only `{ statusCode, code: "internal-error" }`. The
  method, path, and error detail go to the server log, never to LAN clients.
- Coordinator ticks, heartbeats, Activity recording, and background task promises
  contain their own failures. Repeated failures of one source are logged at most once
  a minute, and the next tick runs normally. An uncaught exception or unhandled
  rejection still escaping that boundary is logged, triggers the normal graceful close
  path (running work is marked interrupted), and exits non-zero so the supervisor
  restarts into startup recovery.
- The organization auto-accept coordinator re-evaluates pending Proposals only when its
  change token moves: SQLite `data_version` (commits from other connections), its own
  switch mutations, or the local day that resets the daily cap. An idle instance therefore
  does not repeatedly re-read Paper manifests. Eligibility is calibrated per predicate
  class from the owner's own review history (see the Paper Organization feature design).

## 10. Dependency direction

```text
Web → Application modules → Domain rules
                         ↘ SQLite / filesystem implementations
                         ↘ true external adapters
```

Domain code does not import Fastify, React, SQLite, filesystem paths, Codex process
arguments, or arXiv transport shapes. Web handlers do not coordinate pipeline steps.
Adapters return domain-shaped results and do not decide activation, review, or
knowledge policy.

## 11. Intentionally deferred

- multi-process workers and distributed queues;
- vector retrieval and reranking;
- automatic discovery and recommendation;
- Knowledge Question retrieval below `global-curated` into PDF, Paper Messages, or code;
- sandboxed execution of paper code;
- cloud sync and multi-user authorization;
- automatic cross-Paper conflict synthesis.

## 12. Visual Evidence Retrieval

Visual Evidence extends ADR 0009 without changing its lifecycle owner. The same
long-lived `codex exec` calls one invocation-local stdio evidence shim. The shim
preflights final text citations and exposes the two visual tools. It resolves only
frozen Context Snapshot source identities, enforces Attempt epoch and the visual
four-page budget, and delegates verified PDF bytes to an isolated deterministic
renderer child. Web handlers only read Receipt-shaped results; they do not coordinate
rendering or grounding.

`VisualEvidenceStore` owns content addressing, atomic publication, rebuild, Receipt-
derived pinning, LRU, and render-drift. `AnswerGroundingGate` owns both branches of the
text/visual citation union. `AgentRunCoordinator` remains the only module allowed to
atomically commit Message, Proposals, Receipts, usage, and Attempt success.
