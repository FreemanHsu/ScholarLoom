# Implementation Slice 020: Calibrated Auto-Accept, Review Inbox Speed, Wide Screens

- Status: implemented
- Date: 2026-11-22
- Organization design: [`../paper-organization-feature-design.md`](../paper-organization-feature-design.md) §7.3
- Previous slice: [`implementation-slice-019-paper-workspace-and-review-inbox.md`](implementation-slice-019-paper-workspace-and-review-inbox.md)

## Goal

Let the organization Agent's high-confidence Alias and Direction suggestions land without
manual confirmation, calibrated against the owner's own review history; make the review
inbox load in milliseconds instead of seconds; use wide displays properly; and give the
Knowledge Question page a conventional chat layout.

## What this slice includes

- Auto-accept v2 (`organization-auto-accept.v2`, migration 037): every agent Proposal is
  classified into a predicate class (alias single-in-title / single / multiple, primary
  initial / ambiguous / replace, secondary single / multiple). A class auto-accepts when
  the owner's terminal decisions in that class number ≥ 25 and the Wilson 95% lower bound
  of the unchanged-acceptance rate is ≥ 0.85. Changing a confirmed Primary is never
  automatic; only whole-paper runs (post-summary triggers and backfills) qualify; 10%
  deterministic holdout; 40 per day; automated decisions are not calibration evidence and
  undos count against the class. One owner switch (default on) replaces the policy tuple
  lifecycle; undo no longer suspends automation globally.
- Review inbox "自动确认" sheet: per-class calibration table, pause / resume, recent
  automatic events with one-click undo.
- `organizationQueue` resolves Proposal materialization with one `json_each` pass and
  builds each paper's read model once.
- Type scale in rem with root 14 / 15 / 16 px at < 1440 / ≥ 1440 / ≥ 1920 px; wider page,
  reading, inbox, and sheet widths with extra tiers at ≥ 1920 and ≥ 2400 px.
- Knowledge Question: a new conversation centres the prompt and composer; an active
  conversation keeps a floating rounded composer above the thread.
- Paper Organization Skill asks for one Alias candidate unless the Paper has two real names.

## Verification

- [x] `npm test`, `npm run typecheck`, `npm run build`, `git diff --check`.
- [x] Automation test: manual without history, auto-accepts calibrated alias and primary
      classes, undo restores the section and records a reversal, switch pause / resume.
- [x] Playwright shell, organization, and workspace journeys passing.
