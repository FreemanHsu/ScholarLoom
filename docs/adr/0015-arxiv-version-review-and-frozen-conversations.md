# ADR 0015: arXiv Version Review and Frozen Conversations

## Status

Accepted — 2026-08-14

## Decision

Opening a Paper first loads the saved workspace from local storage. Once it is
visible, the browser calls the same version check endpoint as the manual button.
A slow or unavailable arXiv connection does not block reading. Concurrent checks
for the same Paper share one lookup. A check persists a fixed candidate only when
its numeric version is newer than `papers.current_version_id`.
There is no scheduled polling in this slice. A higher observation supersedes older
pending arXiv candidates; rejected or accepted versions do not reappear.

Candidate preparation is isolated from active knowledge. It downloads the fixed PDF,
runs extraction and Summary generation, persists a bounded page-level material diff,
and optionally records a structured Agent semantic digest. Digest failure is visible
but non-blocking. Preparation and retry Job input includes the Proposal and candidate
version IDs so a retry cannot accidentally activate the candidate.

Acceptance is the only activation boundary. Candidate preparation stores an immutable
Summary Artifact; acceptance preflight may additionally materialize that Summary at
its canonical vault path and register it as `superseded`, but it remains excluded from
active retrieval. The Paper manifest is only staged and validated at this point. A
single SQLite transaction then records the Review Decision and candidate state; only
after that durable boundary may recovery advance the manifest and activate the new
Paper Version and Summary. A manifest conflict or stale current-version guard records
no accept decision. An in-flight semantic-diff retry temporarily blocks acceptance so
a linked successor cannot freeze an incomplete Version Diff. Activation supersedes the
former active Summary, updates current metadata, and retains the prior title as an Alias. Historical PDFs, extractions,
Summaries, Version Diff Artifacts, Proposals, and Review Decisions remain addressable
and are included by the default snapshot through `originals/artifacts/`.
Reproducible extraction and active-Summary copies remain `rebuildable` under
`derived/`; their authoritative PDF and vault Markdown are already snapshotted.

Conversation Context Snapshots remain immutable. An old Conversation stays writable
against its old Paper Version. A linked successor freezes the new current material and
adds the accepted Version Diff as a source; no Message or snapshot is silently rebased.

### 旧版 manifest 的兼容与目录恢复（2026-10-29）

Paper manifest 的研究方向统一写为 `directions[].topic_id`。
读取兼容旧升版流程误写的 `topicId`；两种字段同时出现且值不一致时拒绝解析。
目录重建仅在当前文件 hash 精确匹配已完成的 `paper-manifest` KnowledgeWriteRequest、
其 `expectedHash` 匹配旧投影、Paper 身份及写入版本匹配当前版本时，识别为应用内部写入。
尚未进入投影的新 Paper 要求写入的 `expectedHash` 为 `null`，避免一个受阻目录使后续导入也被误报。
仍需通过完整目录校验，才能在同一投影事务内将该路径及 hash 对应的
`invalid-markdown-rebuild`、`external-markdown-rebuild` 两类 pending reconciliation
误报标为 `superseded`。不重写 Markdown，不补造 Review Decision；
外部编辑、未完成写入、版本或 hash 不匹配均保留审核边界。

## Consequences

- Reviewing a candidate can consume compute without changing active knowledge.
- The latest-only pending rule reduces review noise while preserving superseded audit.
- Version-scoped metadata is required; Paper-level metadata follows the accepted current
  version rather than rewriting historical records.
- Automatic polling, redline-quality document layout diff, automatic Takeaway
  revalidation, and synthesized conversation handoff remain later work.
