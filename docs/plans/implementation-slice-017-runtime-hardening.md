# Implementation Slice 017: Runtime Hardening

- Status: implemented
- Date: 2026-11-22
- Architecture: [`../architecture.md`](../architecture.md) §6, §8, §9
- Data model: [`../data-model.md`](../data-model.md) §5.1
- ADR: [`../adr/0005-recoverable-writes-and-curated-entry-retrieval.md`](../adr/0005-recoverable-writes-and-curated-entry-retrieval.md)

## Goal

Close the defects found in review that can crash a shared
instance, silently lose or merge data, or burn idle CPU. The slice adds no product
features.

## What this slice includes

- Crash containment:
  - Codex stdout parsing, Activity recording, and stdin EPIPE no longer throw from
    stream listeners.
  - Coordinator ticks, heartbeats, background task promises, and alias auto-accept
    contain and rate-limit their failures.
  - Process-level `uncaughtException`/`unhandledRejection` handlers log, close
    gracefully, and exit non-zero so systemd restarts into recovery.
- Codex processes run in their own process group. Cancellation and timeout escalate to
  SIGKILL, and a cancellation before launch never starts Codex.
- Startup recovery isolates each KnowledgeWriteRequest:
  - A lost staged file fails only that intent.
  - An intent that throws is marked `recovery-error` and reported by diagnostics.
  - A deterministic Takeaway intent resumes instead of restaging.
  - Failed Summary and manifest intents can be retried.
- Paper identity and storage:
  - The arXiv identity decides deduplication.
  - Colliding readable IDs get an arXiv suffix.
  - Every Paper owns one vault directory, and new directories never reuse another
    Paper's directory or produce an empty slug for non-Latin titles.
  - A conflicted or incomplete Summary write fails the import instead of reporting
    success.
  - Paper titles are serialized safely into YAML frontmatter.
- Shared editing: browser organization saves carry the `expected` organization, and a
  stale save returns `409 paper-organization-stale` instead of overwriting.
- Unexpected HTTP errors return `internal-error` without paths or stacks. Detail goes
  to the server log, which was previously empty because the Fastify logger is off.
- Alias auto-accept re-evaluates only when its change token moves.

## Deferred

These are tracked separately; the review report lists them:
- citation degradation instead of whole-turn failure;
- recoverable direct-PDF metadata entry;
- per-code import retryability;
- frozen evidence copied from content-addressed storage instead of the live vault;
- CSRF/Origin checks;
- backup automation;
- frontend request-helper consolidation.

## Acceptance

- [x] Regression tests cover:
  - non-JSON stdout, Activity failure, EPIPE, SIGTERM-ignoring Codex, and pre-launch
    cancel;
  - lost staged Takeaway recovery and re-acceptance;
  - recovery-blocked diagnostics;
  - arXiv ID and directory collisions;
  - non-Latin titles and YAML-hostile titles;
  - stale organization saves;
  - sanitized 500 responses;
  - auto-accept change gating and failure isolation.
- [x] Each new regression test fails against the previous implementation.
- [x] `npm test`, `npm run typecheck`, `npm run build`, `git diff --check`.
- [x] Snapshot verification and restore into a new temporary data root.
- [x] Real Playwright journey for the stale organization save over a non-localhost
      HTTP origin.
