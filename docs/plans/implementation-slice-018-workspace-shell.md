# Implementation Slice 018: Workspace Shell and Direct-PDF Metadata Repair

- Status: implemented
- Date: 2026-11-22
- Frontend IA: [`../frontend-information-architecture.md`](../frontend-information-architecture.md) §2, §3, §5
- Data model: [`../data-model.md`](../data-model.md) §5
- ADR: [`../adr/0007-direct-pdf-source-identity-and-safe-acquisition.md`](../adr/0007-direct-pdf-source-identity-and-safe-acquisition.md)

## Goal

Replace the top navigation with a document-workspace shell, and redesign the pages that
are used to find things: Research Home, Paper Library, and a new Research Direction
page. This is the first of two redesign slices. The same slice repairs direct-PDF
bibliographic metadata that was misidentified during import.

## What this slice includes

- Workspace shell:
  - left sidebar with search, Import, primary destinations, Directions (top seven,
    expandable, grouped by Domain when enabled), unclassified, starred Papers,
    background status, and Settings;
  - top bar breadcrumb with page actions;
  - `[` collapse on wide screens and a drawer below 760 px.
- Command palette (`⌘K`/`Ctrl+K`) over Papers, Directions, recent Papers, and commands;
  a query can go straight to the Knowledge Question Agent.
- Import is a modal dialog opened from the sidebar, palette, home, or Library.
- Research Home: greeting and counts, question box with recent conversations,
  background processing, recent Papers, items that need judgement, and Direction bars.
- Paper Library: table layout, debounced catalog search with one history entry per
  search, Direction/Domain filter with Primary-only, starred/unclassified/attention
  chips, sort, and a `layout=grouped` view by Primary Direction.
- Research Direction page at `/directions/:topicId` with Papers, Topic knowledge, and
  Scope tabs, a side sheet for rename/Alias/Scope/Domain/merge, and redirection of
  merged Directions.
- Visual system in `src/web/theme.css`: neutral palette, one green accent, DM Sans
  with CJK fallback, no Newsreader font, no decorative English eyebrows. Unused legacy
  CSS rules were removed.
- Direct-PDF metadata:
  - the extractor joins spaced columns, attaches subtitles, ignores URLs, emails, and
    section headings, skips affiliation rows, uses `<Org> Technical Report` as the
    author, and prefers inferred names over an `Anonymous` placeholder;
  - `npm run data:paper-metadata` re-extracts current direct-PDF versions from
    verified originals and reports differences. With `--apply` it writes each change
    through a recoverable `paper-metadata` KnowledgeWriteRequest that updates
    `paper.md` and the SQLite copies together. It refuses while the service holds the
    runtime lock and reports, rather than overwrites, externally edited `paper.md`.
- `SCHOLARLOOM_API_PROXY` lets the Vite dev server proxy to another instance.

## Deferred to Slice 019

- Paper page: PDF split view, Discussion as a side panel, property rows for Aliases and
  Directions.
- Review Center as an inbox, including organization suggestions and batch actions.
- Knowledge Question and Settings restyle.
- Dissolving `/papers/organize`: Direction creation, Domain maintenance, taxonomy
  bootstrap, alias automation, and the queue move into Direction pages, the Library,
  and the Review Center; the old URL redirects.

## Acceptance

- [x] Unit tests for the new routes, `layout=grouped`, and `/directions/:id?tab=`.
- [x] Extractor regression tests for subtitles, spaced columns, URL and TOC headings,
      organization reports, anonymous placeholders, and per-row affiliations; each
      fails against the previous extractor.
- [x] Metadata repair tests with real SQLite and filesystem fixtures: plan and apply,
      idempotency, title restore and catalog rebuild, refusal while the runtime lock
      is held, and drift reporting for an externally edited `paper.md`.
- [x] `npm test`, `npm run typecheck`, `npm run build`, `git diff --check`.
- [x] Snapshot verification and restore into a new temporary data root.
- [x] Real Playwright journey (`npm run test:browser:shell`) covering sidebar,
      Direction tabs and reload, manager sheet, grouped Library and history, palette,
      Import dialog, sidebar collapse, and the mobile drawer. Existing organization,
      math, and PDF journeys still pass.
