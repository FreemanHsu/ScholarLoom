# ScholarLoom Frontend Information Architecture

- Status: Accepted baseline, updated by the 2026-11-22 workspace shell redesign
- Date: 2026-08-22 (shell: 2026-11-22)
- Scope: Browser information architecture including the accepted Knowledge Question extension
- Product contract: [`PRD.md`](PRD.md)
- Data contract: [`data-model.md`](data-model.md)
- System architecture: [`architecture.md`](architecture.md)
- Accepted extension: [`paper-organization-feature-design.md`](paper-organization-feature-design.md)
- Accepted Knowledge Question extension: [`knowledge-question-feature-design.md`](knowledge-question-feature-design.md)

## 1. Purpose

This document defines the accepted browser page model before further UI work. It
separates currently implemented v1 capabilities from later product concepts and
fixes the navigation, URL, page-state, review, recovery, and responsive rules for
the next frontend slices.

It does not change storage authority, domain lifecycle, review boundaries, or Agent
retrieval scope. Canonical domain terms remain defined by [`CONTEXT.md`](../CONTEXT.md).

## 2. Product entry and top-level navigation

ScholarLoom opens on a **Research Home**, not directly in the Paper Library or a
full-screen chat. Global knowledge questions occupy the most prominent position.
The Home also helps the user resume work by surfacing recent reading, background
processing, and pending reviews.

The v1 top-level destinations are:

| Destination | Canonical URL | Responsibility |
|---|---|---|
| Research Home | `/` | Start a Knowledge Question, continue reading, background work, and pending-review entry points |
| Knowledge Question | `/questions` | New and saved global Knowledge Conversations, adaptive curated retrieval, sources, and follow-up |
| Paper Library | `/papers` | Search, filter, sort, group, and open all Papers |
| Review Center | `/reviews` | One inbox for organization suggestions, Direction candidates, Takeaway, Version, and other Proposals |
| Research Direction | `/directions/:topicId` | One Direction's Papers, Topic knowledge, Scope, and management |

Settings belongs in secondary navigation at `/settings`; detailed Diagnostics remains
an operator/API concern. Knowledge/Wiki is not shown as an empty top-level destination
before its product flow exists. Import is a global command available from any top-level
destination; it is not a separate page.

### 2.1 Workspace shell

Every page renders inside one document-workspace shell:

- a persistent left sidebar with the brand, a search entry (`⌘K`/`Ctrl+K`), the Import
  command, the four primary destinations, the Research Direction list, the unclassified
  entry, starred Papers, background-work status, and Settings;
- a top bar with a breadcrumb for the current object and page-level actions;
- one scrolling content area. Pages do not add their own global navigation.

The flat Direction list shows the seven Directions with the most Primary Papers and
expands to all of them; the current Direction always stays visible. When the owner
enables the Domain hierarchy, the list groups Directions under their Domains. Counts are
Primary-only. The starred section shows up to ten Papers and links to the starred
Library view. The footer reports Papers that need recovery before reporting running
background processing; it is a navigation aid, not durable Job state.

`[` collapses and expands the sidebar on wide screens, and the choice persists in local
storage. Below 760 px the sidebar becomes a drawer opened from the top bar and closed by
navigation, the scrim, or its close button; the breadcrumb then shows only the current
object.

The command palette searches local Paper titles, Aliases, authors, and arXiv IDs plus
Direction titles and Aliases. With an empty query it lists recent Papers and common
commands. Its first option for a non-empty query asks the Knowledge Question Agent, which
`⌘↵`/`Ctrl+↵` selects directly. Import is a modal dialog; a known source opens the
existing Paper rather than creating another one.

Top-level navigation may show counts for processing work and pending reviews. These
counts are navigation aids, not substitutes for durable Job Run or Proposal state.

### 2.2 Visual system

The interface uses a neutral light palette with one green accent (`#2F6B4F`). Warning,
info, Agent, and danger colors carry meaning only: pending confirmation, references and
versions, Agent judgement, and failures. Type is DM Sans with the platform CJK sans-serif
fallback; interface text is 14 px, page titles 22–24 px, and the reading column 16 px.
Page titles are Chinese and there are no decorative English eyebrows. Tokens and page styles
live in `src/web/theme.css`; `src/web/styles.css` keeps only the older component styles
that are still referenced.

## 3. URL and browser-history model

URLs combine stable domain-object paths with recoverable view state:

| Purpose | URL shape |
|---|---|
| Knowledge Question landing/new draft | `/questions` |
| Saved Knowledge Conversation | `/questions/:knowledgeConversationId` |
| Paper Workspace | `/papers/:paperId` |
| Paper Conversation | `/papers/:paperId/conversations/:conversationId` |
| Review inbox item | `/reviews?kind=organization&item=:id` (`kind` is `organization`, `knowledge`, `version`, or `other`) |
| Paper tab and side panel | `/papers/:paperId?tab=knowledge` (`discussions`, `versions`), `?mode=discussion`, `?pdf=closed` |
| Former organization workspace | `/papers/organize` redirects (replace) to `/reviews?kind=organization` |
| Read-only Settings | `/settings` |
| Paper Library Domain filter | `/papers?domain=:topicId` |
| Paper Library grouped by Primary Direction | `/papers?layout=grouped` |
| Research Direction | `/directions/:topicId` (`?tab=knowledge` or `?tab=scope`) |

Reading is the default Paper mode. View-only state such as the selected Paper tab,
whether the PDF or Discussion side panel is open, selected page, and Evidence Anchor is
represented with query parameters. The pre-shell `mode=knowledge` still opens the
Knowledge tab. A representative evidence URL is:

```text
/papers/:paperId?pdf=open&page=7&anchor=:evidenceAnchorId
```

The exact parameter encoding may evolve, but these behaviors are required:

- direct links open the same Paper and meaningful view state;
- refresh restores the current Paper, mode, PDF state, page, and anchor;
- browser back and forward navigate between meaningful user-visible states;
- temporary request state, draft input, and transient animation state do not need to
  pollute the URL;
- a stale or invalid object reference produces an explicit not-found or unavailable
  state rather than silently returning Home.

### 3.1 Read-only Settings

Settings explains the configuration ScholarLoom actually executes; it is not a second,
display-only configuration store. Its three sections are:

1. Overview: application/configuration version, startup time, Codex compatibility,
   data root, listener, feature flags, and latest Agent activity.
2. Agents: the configured model and thinking budget, execution/security policy,
   application-owned prompt template, Skill, JSON Schema, and latest recorded run.
3. System: bounded storage, ingestion, execution, Visual Evidence, and rendering
   limits, with a pointer to detailed diagnostics.

The page is read-only in v1 and has no save, reset, or mutation action. It may show
application-owned templates and contracts, but never a materialized user question,
Paper text, Context Manifest, Vault content, secret, credential, or environment
enumeration. Historical run values that were not recorded remain explicitly unknown.

## 4. Research Home

The Home is an action-oriented research overview. Its priority order is:

1. Knowledge Question input that enters the dedicated Conversation flow.
2. Continue reading recent Papers.
3. Background imports and processing that are running or need attention.
4. Pending review summary and entry to Review Center.

The Home does not duplicate the complete Paper Library or Review Center. Empty
sections should collapse or show one concise action rather than leave dashboard
chrome with no content.

### 4.1 Knowledge Question entry behavior

Research Home contains a concise input, not an embedded result workspace. Submit
navigates to `/questions`, starts a transient first turn, and replaces the route with
`/questions/:knowledgeConversationId` only after a successful answer commit. The other
accepted new-Conversation entry is the `新建对话` action on `/questions`. Paper, Topic,
Summary, and Review pages do not start Knowledge Conversations in this release.

The Knowledge Question page carries visible successful context from one turn to the
next. Codex decides per turn whether to:

- clarify or transform existing Conversation content without search;
- search the current `global-curated` corpus iteratively;
- answer from model knowledge when the knowledge base has no useful evidence.

The browser never claims that a no-search general answer is grounded. It displays
`通用回答 · 无知识库证据`, has no source marker, and retains uncertainty. Grounded
answers distinguish source support, multi-source agreement, Agent inference,
disagreement, and uncovered scope. A stale curated projection may serve the last
reliable result, but the UI discloses staleness and the last successful projection
time.

Successful Messages are process history, not confirmed knowledge. Saving a high-value
answer creates a Proposal; the answer itself is not confirmed knowledge.

## 5. Paper Library

The Paper Library includes Ready, Processing, Failed, and Interrupted Papers. Failed
or incomplete work must remain discoverable and actionable.

The Paper Library provides:

- default sort by recent activity, with year and name sorts;
- catalog search by canonical title, Paper Alias, author, external identity, and
  Research Direction title/Alias. The first keystroke of a search creates one history
  entry and refinements replace it;
- filters for Research Direction or Domain (optionally Primary only), starred,
  unclassified, and needs-attention Papers;
- a list layout and a layout grouped once per Paper by Primary Direction;
- table rows showing preferred Alias and canonical title, authors, year, source, the
  Primary Direction with the number of Secondary Directions, code state, processing or
  reading availability, pending organization suggestions, and last activity;
- a notice linking to pending Alias and Direction suggestions in the review inbox;
- row multi-select; the selection bar previews and applies the safe pending Alias and
  Direction suggestions of the selected Papers as one batch;
- no silent promotion of classification metadata into curated knowledge.

Direction navigation lives in the global sidebar rather than inside the Library. Domain
and Direction query parameters remain mutually exclusive; `domain=ungrouped` is the
reserved filter for Papers with any assignment to an ungrouped Direction; stale or
wrong-role values produce an explicit invalid-filter recovery state, and a merged
Direction redirects to its canonical target.

### 5.0 Research Direction page

`/directions/:topicId` is the canonical place for one Direction. Its header shows the
title, Aliases, Domain when the hierarchy is enabled, knowledge-readiness, and the first
paragraph of the Scope. Three tabs are restored from the URL:

- Papers: Primary and Secondary Papers listed separately;
- Topic knowledge: the confirmed curated sections, readiness, index, provenance, and
  drift state, with the existing Topic knowledge editor;
- Scope: the inclusion text and the `Excludes` boundary.

`管理方向` opens a side sheet with the existing rename/Alias/Scope revision, Parent
Domain, Topic knowledge, and forward-only merge forms. A merged Direction's old URL
redirects to the canonical Direction; an unknown Direction shows a not-found state.
Creating Directions and Domain maintenance open from the `+` next to the sidebar
Direction list as a side sheet. Taxonomy bootstrap and the organization queue live in
the review inbox (§9).

### 5.1 Personal reading state

Reading state is user-owned and independent of acquisition, processing, Summary,
repository, and archive state:

| Reading state | Rule |
|---|---|
| `unread` | Paper is in the Library but reading has not started |
| `reading` | Opening an available Summary for the first time may set this automatically |
| `read` | Set explicitly by the user; scrolling never marks completion |
| `paused` | User intends to stop temporarily while retaining the Paper in the normal Library |

All reading states can be changed manually. Archive is a separate Paper lifecycle
operation and removes the Paper from the default Library view. A new Paper Version
does not silently reset `read`; it creates a separate update indication and Proposal.

## 6. Paper Workspace

The Paper page is one document with an optional side panel. The header carries the
source kicker (arXiv ID, Version, year, source link, version check), the canonical title,
authors (long lists collapse after eight), and property rows for Aliases, Directions,
pending organization suggestions, code, and reading availability. Alias and Direction
rows open the organization editor in place. Four tabs are restored from `?tab=`:
精读 (default), 知识, 讨论 (Conversation history), and 版本.

The side panel shows either the PDF or the current Discussion. On wide screens the PDF
opens by default; closing it records `pdf=closed`. Opening Discussion replaces the PDF,
and an Evidence link from Discussion temporarily opens the PDF with a way back. The
divider between document and panel is keyboard-resizable (38–62 %) and persists locally.
Without a panel the Summary shows a section table of contents. Below 760 px the panel
opens on demand as a full-width overlay. The top bar holds the star, 原文, and 讨论
toggles. A Paper opened from the review inbox keeps `return=/reviews?...` so the
breadcrumb leads back to the same item.

### 6.1 Reading

The continuous Paper Summary is the primary document. Summary Evidence Anchors and the
claim list open and locate the exact PDF page or available source position.

### 6.2 Discussion

Discussion is the side panel, separate from the bottom of the Summary. The panel owns
the current Conversation, Messages, citations, and Paper-scoped Proposal review; the
讨论 tab lists active and archived Conversations.
Assistant Messages render safe Markdown with the same inert-link, no-raw-HTML policy
as Summary content. Pending Takeaway Proposals are grouped under their source Message
in a compact, collapsed review disclosure; Knowledge and Review Center retain the
expanded Paper-level and global review views.
Opening a saved Conversation uses its stable Conversation URL and preserves the
Context Snapshot boundary defined by the data model.

The Conversation header includes a lightweight “关系与上下文” panel. It shows the
parent, direct successors, root-to-parent breadcrumb, and readable Paper/Summary/
Code/Knowledge changes; Extraction IDs, hashes, and other provenance remain in
expandable technical details. On narrow screens the same panel becomes a full-width
overlay rather than introducing a tree sidebar.

Before linked-successor creation the client requests a read-only continuation
preview. No Context change blocks creation with an explanation and keeps independent
new Conversation available. A changed preview is confirmed with a readable list of
materials; the POST repeats the authoritative comparison. Archive status never hides
lineage and an active child remains in the active list even when its parent is
archived.

### 6.3 Knowledge

Knowledge shows confirmed Paper-scoped Takeaways and related pending Proposals. It is
not a graph or Wiki placeholder. Cross-Paper Knowledge Node exploration remains a
later product capability.

Paper metadata, Paper Version, processing state, and repository state apply to the
whole Workspace. They belong in the persistent header, status area, or a detail
drawer rather than becoming separate modes.

## 7. Code repository visibility

Every Paper Workspace exposes repository association status even though v1 has no
standalone Code mode. The UI must distinguish:

- no association;
- historical detected candidate awaiting confirmation;
- confirmed and materializing;
- confirmed and available to future Discussion;
- failed or interrupted with an explicit retry.

“No explicit link found” must not be presented as proof that no open-source code
exists. Ingestion-time detection and search-derived candidates are disabled.

The persistent Paper header shows `代码仓库 · N` plus `待确认`, `处理中`, or `需处理`
when relevant. Its URL-restorable drawer (`repositories=open`) contains the manual
GitHub root URL form and displays owner/repository, canonical URL, manual/detected
origin, association state, pinned commit SHA, failure detail, and independent
materialization progress. On narrow screens it becomes a full-width drawer.

Manual association is semantically confirmed before materialization. Each visible
association can be removed; candidate removal is direct, while confirmed or operational
states require browser confirmation. Removed links disappear from the current list,
retain historical identity and snapshot data, and may be restored only by manually
adding the canonical URL again. When available, the fixed Repository Snapshot is a
source only for Conversations created afterward; the drawer explicitly states that old
frozen Conversations do not change. Code never enters the Knowledge Question curated corpus.

## 8. Import and background processing

After an arXiv submission resolves to a Paper identity, the browser immediately
navigates to that Paper Workspace. The user is not required to remain there:

- processing continues in the background;
- global navigation can display processing counts;
- Research Home displays running and needs-attention work;
- completion, failure, or required action produces an in-product notification;
- refresh or SSE reconnect reconstructs state from durable Job Runs.

Job presentation preserves the domain distinctions:

- queued and running work display stage and progress when known;
- `succeeded`, `failed`, `cancelled`, and `interrupted` are terminal monitoring states;
- `failed` and `interrupted` may offer a new retry attempt;
- `cancelled` is terminal and non-retryable;
- Summary and repository processing remain independent, so code failure cannot block
  Summary reading.

An SSE disconnect is a connectivity condition, not evidence that a Job failed or a
Proposal was accepted.

## 9. Review Center and inline review

`/reviews` is one two-pane inbox. The list merges Direction taxonomy candidates, Papers
with pending or attention-needing organization suggestions, and pending Takeaway,
Version, and other Proposals, filtered by kind chips. The selected item is in the URL
(`item=`), `J`/`K` move through the list, and the detail pane holds the full review
actions plus a link to the Paper. Organization items can be multi-selected for a batch
preview and apply. Taxonomy bootstrap/backfill and Alias auto-confirmation open from the
top bar as side sheets. The sidebar badge counts pending Proposals plus Papers with
pending organization suggestions. `/papers/organize` no longer exists as a page and
redirects to the organization filter.

Takeaway review uses two entry points backed by the same Proposal:

- a non-blocking card appears next to the relevant Paper Conversation answer;
- the same Proposal appears in Review Center for later handling.

Verified evidence may allow inline one-click acceptance. If a quotation or Evidence
Anchor is not verified, the user must open the fixed source page before acceptance.
Proposal detail supports full source inspection, edit-and-accept, and reject.

Every action creates an immutable Review Decision, and repeated commands remain
idempotent. Later Paper Version updates, inferred repository links, Summary
replacements, semantic relations, and Markdown reconciliation reuse the Review
Center while remaining visibly distinct Proposal types.

## 10. Loading, empty, failure, and recovery rules

All pages follow one recovery principle: **preserve the last reliable content and
localize errors**.

- Initial load with no usable data uses a page-level loading state or Skeleton.
- Background refresh preserves visible content and marks it as updating.
- A component request failure affects that component rather than replacing the whole
  Paper Workspace with an error page.
- Summary failure preserves Paper metadata, PDF access, and completed artifacts.
- Import and Summary failures display the durable stage, code, and message in the
  immediate notification and recovery surfaces; cards include the latest reason instead
  of showing only a generic failed label.
- Repository failure preserves Summary reading and discussion that does not require
  code.
- SSE loss shows reconnecting state while durable reads remain available.
- Curated-index staleness preserves last-good Knowledge Question search results with disclosure.
- A blocking error page is reserved for first load without usable content, missing
  objects, authorization/access failure, or a scoped integrity incident.

Empty states identify why the collection is empty and provide one relevant action:

- no Papers: invoke Import;
- no pending reviews: return to reading or Discussion;
- no Knowledge Conversations: ask the first global question;
- no confirmed Takeaways: start or continue a Paper Conversation;
- no explicit repository link: explain the limitation without claiming code does not
  exist.

## 11. Responsive and private-deployment scope

The complete experience is laptop-first, targeting approximately 1280 px and wider.
Narrower windows retain Home, Knowledge Question, Library, Review, and single-column Summary behavior.
PDF verification switches between Summary and PDF rather than forcing an unreadable
split view.

Mobile browser support is limited to checking task state, reading a single-column
Summary, simple questions, and simple review actions. Precise PDF comparison and the
complete Workspace are not mobile commitments. Native mobile applications, offline
reading, public access, and multi-user behavior remain out of scope. Tailscale Serve
latency and reconnects must not erase local drafts or misrepresent durable state.

## 12. Implemented Research Navigation baseline

The implemented baseline is **Recoverable Research Navigation**. The next accepted
Knowledge Question work is defined by Slices 014–016.

### Included

- real routes and global navigation for `/`, `/papers`, `/papers/:paperId`, and
  `/reviews`;
- a Research Home with prominent Knowledge Question access and concise continue-reading,
  processing, and pending-review entry points;
- a global Import command that navigates to the resolved Paper while work continues
  in the background;
- migration of the existing Paper reading experience to a stable object URL;
- URL persistence for PDF visibility, selected page, and Evidence Anchor;
- correct direct-link, refresh, browser-back, and browser-forward behavior.

### Implemented by the recoverable Discussion/Knowledge slice

- Reading, Discussion, and Knowledge workspace modes;
- stable Conversation identity URLs and URL-restored source state;
- multiple active/archived Conversations with frozen context;
- persistent Message/attempt states, explicit retry, and local per-Conversation draft;
- pending Proposal and confirmed Takeaway Paper Knowledge views;
- single-column narrow-screen mode switching and full-screen source view (since Slice 019
  the Discussion is a side panel and the modes are tabs; see §6).
- Agentic Evidence activity timeline, queue/cancel/retry/failure states, reported or
  unavailable usage, and verified PDF/Summary/Code/Library citation types;
- citation inspector state at `?evidence=:receiptId`, restored by refresh/back/forward;
- frozen Knowledge Corpus information and linked successor Conversation creation.

### Not included

- persisted personal reading state;
- a notification center;
- a standalone Code mode;
- inferred repository discovery;
- Conversation Digest and cross-Conversation automatic memory;
- Summary regeneration and Paper Version comparison.

### Browser acceptance journey

1. Open Research Home.
2. Submit an arXiv reference and enter the processing Paper Workspace.
3. Navigate to Paper Library while the durable import continues.
4. Reopen the same Paper without creating another Paper or losing job state.
5. Open a Summary Evidence Anchor and reveal the expected PDF page.
6. Refresh and retain the same Paper, PDF visibility, page, and anchor.
7. Use browser back and forward and observe the expected meaningful states.

Later slices can add reading-state persistence, notification history, Conversation
Digest, and richer knowledge-node types without changing this route and recovery
foundation.

## 13. Visual Evidence Retrieval extension

Visual Evidence is an incremental extension of the existing Discussion receipt flow,
not a new workspace mode. While an Attempt is running, sanitized Activity may report
that a PDF page is being inspected; Activity remains progress/audit and never becomes
evidence by itself.

A grounded visual citation is rendered inline as `Visual · p. N`. Selecting it uses
the existing `?evidence=:receiptId` URL contract. The Evidence Inspector shows the
frozen rendered page, bounded visual observation, page number, renderer/settings,
and image-hash verification state. On narrow screens the same URL opens a full-screen
Evidence View, and refresh/back/forward restore it like text evidence.

Missing derived images are rebuilt from the frozen PDF. A renderer/settings mismatch
is shown as `renderer-unavailable`; a rebuilt hash mismatch is shown as `render-drift`.
Both states fail closed and must not display the image as verified. Visual Activity
and verified Visual Evidence use distinct labels and styling.

## 14. Knowledge Question extension

The primary navigation order is `首页 / 知识问答 / 论文库 / 审核`; Settings remains
secondary in the sidebar footer. `/questions` uses a two-column laptop layout:

- left: new Conversation, recent active list, and archived-list entry;
- right: Conversation title/actions, Message timeline, structured answer, retrieval
  disclosure, and persistent composer.

The answer surface leads with a direct answer and may include route comparison,
disagreement, and unknown sections. Claim rows use explicit labels for source support,
source consensus, Agent inference, or insufficient evidence. Source markers open a
right-side drawer containing the exact verified Receipt and a canonical-source action.
The retrieval summary stays collapsed by default and shows query/candidate/open/used
counts rather than a fixed source target.

New Conversation is initially browser-local. A successful first turn creates its
stable route; cancel/final failure leaves the user on the unsaved new state. Follow-up
success appends both Messages. While a turn runs, the composer offers cancel and
sanitized progress. After the initial execution, up to three automatic retries occur
without creating duplicate visible Messages; exhaustion shows one error and a manual
resubmit action.

Rename, archive, archived-list, and restore remain planned for Slice 016. Hard delete is absent.
After that lifecycle lands, archived Conversations are read-only until restored. Missing/purged/integrity-withheld
sources remain visible as gray non-buttons. Superseded but retained historical sources
remain openable. The page never shows an evidence-update banner or rewrites an old
answer after knowledge changes.

At narrow widths the Conversation sidebar becomes a drawer, title actions collapse to
icons with accessible labels, claim rows stack, the source drawer becomes full-screen,
and the composer remains reachable. The primary mobile commitment is reading,
follow-up, source inspection, cancel, archive, and restore; dense side-by-side source
comparison is laptop-first.
