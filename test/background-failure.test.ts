import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { reportBackgroundFailure, runGuarded, setBackgroundFailureSink } from "../src/background-failure.js";
import { ImportStore } from "../src/storage/import-store.js";
import { initializeDataRoot } from "../src/storage/layout.js";
import {
  PaperOrganizationAutoAcceptCoordinator,
  PaperOrganizationAutomation,
} from "../src/storage/paper-organization-automation.js";

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

describe("background failure isolation", () => {
  afterEach(() => setBackgroundFailureSink(null));

  it("contains a throwing tick and summarizes repeated failures of the same label", () => {
    const lines: string[] = [];
    setBackgroundFailureSink((line) => lines.push(line));
    for (let index = 0; index < 5; index += 1) {
      runGuarded("fixture.pump", () => { throw new Error("SQLITE_BUSY: database is locked"); });
    }
    reportBackgroundFailure("fixture.other", new Error("other failure"));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("background-failure fixture.pump");
    expect(lines[0]).toContain("SQLITE_BUSY");
    expect(lines[1]).toContain("fixture.other");
  });

  it("re-evaluates pending alias proposals only when the database change token moves", async () => {
    let token = "1:0:2026-11-22";
    let passes = 0;
    const automation = {
      changeToken: () => token,
      processPending: () => { passes += 1; return { observed: 0, automatic: 0 }; },
      close() {},
    } as unknown as PaperOrganizationAutomation;
    const coordinator = new PaperOrganizationAutoAcceptCoordinator(automation);
    try {
      await wait(900);
      expect(passes).toBe(1);
      token = "2:0:2026-11-22";
      await wait(400);
      expect(passes).toBe(2);
      coordinator.wake();
      expect(passes).toBe(3);
    } finally { coordinator.close(); }
  });

  it("keeps the auto-accept timer alive after processPending throws", async () => {
    const lines: string[] = [];
    setBackgroundFailureSink((line) => lines.push(line));
    let passes = 0;
    const automation = {
      changeToken: () => "1:0:2026-11-22",
      processPending: () => { passes += 1; throw new Error("unexpected"); },
      close() {},
    } as unknown as PaperOrganizationAutomation;
    const coordinator = new PaperOrganizationAutoAcceptCoordinator(automation);
    try {
      await wait(700);
      expect(passes).toBeGreaterThan(1);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("paper-organization-auto-accept");
    } finally { coordinator.close(); }
  });

  it("moves the change token when another connection commits, but not on idle reads", async () => {
    const layout = initializeDataRoot(join(await mkdtemp(join(tmpdir(), "scholarloom-change-token-")), "data"));
    ImportStore.open(layout).close();
    const automation = new PaperOrganizationAutomation(layout, {} as never);
    const writer = new Database(layout.databasePath);
    try {
      const idle = automation.changeToken();
      automation.processPending();
      expect(automation.changeToken()).toBe(idle);
      writer.prepare("INSERT INTO durable_events(scope,event_type,data_json,created_at) VALUES ('fixture','tick','{}',?)")
        .run(new Date().toISOString());
      expect(automation.changeToken()).not.toBe(idle);
    } finally { writer.close(); automation.close(); }
  });
});
