# Implementation Slice 019: Paper Workspace and Review Inbox

- Status: implemented
- Date: 2026-11-22
- Frontend IA: [`../frontend-information-architecture.md`](../frontend-information-architecture.md) §3, §5, §6, §9
- Organization design: [`../paper-organization-feature-design.md`](../paper-organization-feature-design.md) §4.3, §6.3
- Previous slice: [`implementation-slice-018-workspace-shell.md`](implementation-slice-018-workspace-shell.md)

## Goal

Finish the workspace redesign started in Slice 018: rebuild the Paper page around one
document with a PDF or Discussion side panel, turn the Review Center into an inbox that
also holds organization work, and remove the `/papers/organize` page. No storage,
schema, or API behavior changes.

## What this slice includes

- Paper page:
  - header with source kicker, canonical title, collapsible authors, and property rows
    for Aliases, Directions, pending suggestions, code, and reading availability; the
    rows open the existing organization editor;
  - 精读 / 知识 / 讨论 / 版本 tabs restored from `?tab=` (`mode=knowledge` still works);
  - side panel showing the PDF (open by default on wide screens, `pdf=closed` when
    closed) or the current Discussion (`mode=discussion` or a Conversation URL), with a
    keyboard-resizable divider and a table of contents when no panel is open;
  - star, 原文, and 讨论 toggles in the top bar; `return=/reviews?...` breadcrumb back
    to the review inbox.
- Review inbox at `/reviews?kind=&item=`: kind filters, URL-selected item, `J`/`K`,
  taxonomy candidates, organization queue items with multi-select batch, Takeaway,
  Version, and other Proposals; taxonomy bootstrap/backfill and Alias auto-confirmation
  in side sheets. The sidebar badge includes Papers with pending organization
  suggestions.
- Paper Library row multi-select with a selection bar that previews and applies safe
  organization suggestions in a batch.
- Direction creation and Domain maintenance in a side sheet from the sidebar `+`.
- `/papers/organize` redirects (replace) to `/reviews?kind=organization`.
- Knowledge Question page and Settings restyled; remaining English eyebrows removed.
- `src/web/main.tsx` split into `paper-page.tsx`, `review-page.tsx`,
  `question-page.tsx`, `organization.tsx`, and `direction-forms.tsx`; unused legacy CSS
  removed from `styles.css`; a shared `SideSheet` closes on Escape regardless of focus.
- Browser fixture cleanup restores write access to frozen Evidence Workspaces before
  removing the temporary root.

## Acceptance

- [x] Unit tests for `tab`, `pdf=closed`, `reviews?kind=&item=`, the `/papers/organize`
      route, and the review-only `return` target.
- [x] `npm test`, `npm run typecheck`, `npm run build`, `git diff --check`.
- [x] Real Playwright journey (`npm run test:browser:workspace`): PDF default and close
      with reload, tabs with reload, claim → PDF page, Discussion panel ask/reload/close,
      Discussion history tab, organize redirect, inbox URL selection with `J`/`K` and
      return from the Paper, taxonomy sheet Escape, Library batch apply, and the phone
      layout. Organization, shell, math, and PDF journeys updated and passing.
