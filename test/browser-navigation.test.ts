import { describe, expect, it } from "vitest";

import { directionHref, isCurrentKnowledgeRequest, knowledgePollingDisposition, paperHref,
  papersHref, readBrowserRoute, reviewsHref } from "../src/web/browser-navigation.js";

describe("browser navigation", () => {
  it("restores a Paper reading view from a direct URL", () => {
    expect(readBrowserRoute({
      pathname: "/papers/paper%3Afixture%3A2024%3Atraceable",
      search: "?pdf=open&page=7&anchor=evidence%3Aclaim%3A1",
    })).toEqual({
      name: "paper",
      paperId: "paper:fixture:2024:traceable",
      tab: "summary",
      mode: "reading",
      conversationId: null,
      pdfOpen: true,
      pdfClosed: false,
      page: 7,
      anchor: "evidence:claim:1",
      evidenceReceiptId: null,
      repositoriesOpen: false,
      returnTo: null,
    });
  });

  it("restores Discussion and Knowledge modes including a stable Conversation path", () => {
    expect(readBrowserRoute({
      pathname: "/papers/paper%3Afixture/conversations/conversation%3Aone",
      search: "?mode=knowledge&pdf=open&page=3&anchor=evidence%3A3",
    })).toEqual({
      name: "paper",
      paperId: "paper:fixture",
      tab: "knowledge",
      mode: "discussion",
      conversationId: "conversation:one",
      pdfOpen: true,
      pdfClosed: false,
      page: 3,
      anchor: "evidence:3",
      evidenceReceiptId: null,
      repositoriesOpen: false,
      returnTo: null,
    });
    // The pre-shell Knowledge mode URL opens the Knowledge tab.
    expect(readBrowserRoute({ pathname: "/papers/paper%3Afixture", search: "?mode=knowledge" })).toMatchObject({
      tab: "knowledge",
      mode: "reading",
      conversationId: null,
    });
    expect(paperHref("paper:fixture", { mode: "discussion", conversationId: "conversation:one",
      pdfOpen: false, page: 1, anchor: null })).toBe("/papers/paper%3Afixture/conversations/conversation%3Aone");
  });

  it("recognizes every top-level destination and rejects unknown paths", () => {
    expect(readBrowserRoute({ pathname: "/", search: "" })).toEqual({ name: "home" });
    expect(readBrowserRoute({ pathname: "/questions", search: "" })).toEqual({
      name: "questions", conversationId: null,
    });
    expect(readBrowserRoute({ pathname: "/questions/knowledge%3Aone", search: "" })).toEqual({
      name: "questions", conversationId: "knowledge:one",
    });
    expect(readBrowserRoute({ pathname: "/papers", search: "" })).toEqual({
      name: "papers",
      view: "all",
      direction: null,
      domain: null,
      relation: "all",
      pending: false,
      query: "",
      sort: "recent",
      layout: "list",
    });
    expect(readBrowserRoute({ pathname: "/reviews", search: "" })).toEqual({ name: "reviews", kind: "all", item: null });
    expect(readBrowserRoute({ pathname: "/settings", search: "" })).toEqual({ name: "settings" });
    expect(readBrowserRoute({ pathname: "/missing", search: "" })).toEqual({ name: "not-found" });
  });

  it("rejects stale Knowledge Question responses after generation or route changes", () => {
    const route = { name: "questions", conversationId: "knowledge:two" } as const;
    expect(isCurrentKnowledgeRequest(2, 2, route, "knowledge:two")).toBe(true);
    expect(isCurrentKnowledgeRequest(1, 2, route, "knowledge:two")).toBe(false);
    expect(isCurrentKnowledgeRequest(2, 2, route, "knowledge:one")).toBe(false);
    expect(isCurrentKnowledgeRequest(2, 2, { name: "home" }, null)).toBe(false);
  });

  it("keeps observing a Knowledge turn off-route until a newer submission replaces it", () => {
    expect(knowledgePollingDisposition(4, 4,
      { name: "questions", conversationId: "knowledge:one" }, "knowledge:one")).toBe("present");
    expect(knowledgePollingDisposition(4, 4,
      { name: "questions", conversationId: "knowledge:two" }, "knowledge:one")).toBe("observe");
    expect(knowledgePollingDisposition(4, 5,
      { name: "questions", conversationId: "knowledge:one" }, "knowledge:one")).toBe("stale");
  });

  it("restores Paper Library organization filters from the URL", () => {
    expect(readBrowserRoute({
      pathname: "/papers",
      search: "?view=unclassified&direction=topic%3Avideo-generation&relation=primary&pending=true&q=GenCeption",
    })).toEqual({
      name: "papers",
      view: "unclassified",
      direction: "topic:video-generation",
      domain: null,
      relation: "primary",
      pending: true,
      query: "GenCeption",
      sort: "recent",
      layout: "list",
    });
    expect(papersHref({
      view: "all",
      direction: "topic:video-generation",
      domain: null,
      relation: "all",
      pending: false,
      query: "",
      sort: "recent",
    })).toBe("/papers?direction=topic%3Avideo-generation");
  });

  it("round trips Domain and Ungrouped library filters", () => {
    expect(papersHref({ view: "all", direction: null, domain: "topic:vision", relation: "all",
      pending: false, query: "", sort: "recent" })).toBe("/papers?domain=topic%3Avision");
    expect(readBrowserRoute({ pathname: "/papers", search: "?domain=ungrouped&relation=primary" }))
      .toMatchObject({ domain: "ungrouped", direction: null, relation: "primary" });
  });

  it("round trips starred papers and catalog sorting", () => {
    const href = papersHref({ view: "starred", direction: null, domain: null, relation: "all",
      pending: false, query: "", sort: "year" });
    expect(href).toBe("/papers?view=starred&sort=year");
    expect(readBrowserRoute(new URL(href, "http://localhost"))).toMatchObject({
      name: "papers", view: "starred", sort: "year",
    });
  });

  it("round trips the grouped library layout", () => {
    const href = papersHref({ view: "all", direction: null, domain: null, relation: "all",
      pending: false, query: "", sort: "recent", layout: "grouped" });
    expect(href).toBe("/papers?layout=grouped");
    expect(readBrowserRoute(new URL(href, "http://localhost"))).toMatchObject({ name: "papers", layout: "grouped" });
  });

  it("opens a Research Direction page with a restorable tab", () => {
    expect(directionHref("topic:world-action-models")).toBe("/directions/topic%3Aworld-action-models");
    expect(directionHref("topic:world-action-models", "scope")).toBe("/directions/topic%3Aworld-action-models?tab=scope");
    expect(readBrowserRoute({ pathname: "/directions/topic%3Aworld-action-models", search: "?tab=knowledge" })).toEqual({
      name: "direction", topicId: "topic:world-action-models", tab: "knowledge",
    });
    expect(readBrowserRoute({ pathname: "/directions/topic%3Aa", search: "?tab=unknown" })).toMatchObject({ tab: "papers" });
    expect(readBrowserRoute({ pathname: "/directions", search: "" })).toEqual({ name: "not-found" });
  });

  it("sends the former organization workspace to the review inbox", () => {
    expect(readBrowserRoute({ pathname: "/papers/organize", search: "?view=attention&section=primary" }))
      .toEqual({ name: "paper-organization" });
  });

  it("round trips the review inbox filter and selected item", () => {
    const href = reviewsHref({ kind: "organization", item: "paper:fixture" });
    expect(href).toBe("/reviews?kind=organization&item=paper%3Afixture");
    expect(readBrowserRoute(new URL(href, "http://localhost"))).toEqual({
      name: "reviews", kind: "organization", item: "paper:fixture",
    });
    expect(reviewsHref({ kind: "all", item: null })).toBe("/reviews");
    expect(readBrowserRoute({ pathname: "/reviews", search: "?kind=unknown" })).toMatchObject({ kind: "all" });
  });

  it("round trips the Paper tab and an explicitly closed PDF panel", () => {
    const href = paperHref("paper:fixture", { tab: "versions", pdfOpen: false, pdfClosed: true, page: 1, anchor: null });
    expect(href).toBe("/papers/paper%3Afixture?tab=versions&pdf=closed");
    expect(readBrowserRoute(new URL(href, "http://localhost"))).toMatchObject({
      tab: "versions", mode: "reading", pdfOpen: false, pdfClosed: true,
    });
    expect(paperHref("paper:fixture", { tab: "discussions", mode: "discussion", conversationId: null,
      pdfOpen: false, page: 1, anchor: null })).toBe("/papers/paper%3Afixture?tab=discussions&mode=discussion");
    expect(readBrowserRoute({ pathname: "/papers/paper%3Afixture", search: "?mode=discussion" }))
      .toMatchObject({ mode: "discussion", conversationId: null, tab: "summary" });
    expect(readBrowserRoute({ pathname: "/papers/paper%3Afixture", search: "?tab=unknown" })).toMatchObject({ tab: "summary" });
  });

  it("creates a stable encoded URL for a selected Evidence Anchor", () => {
    expect(paperHref("paper:fixture:2024:traceable", {
      pdfOpen: true,
      page: 2,
      anchor: "evidence:claim:table 1",
    })).toBe("/papers/paper%3Afixture%3A2024%3Atraceable?pdf=open&page=2&anchor=evidence%3Aclaim%3Atable+1");
    expect(paperHref("paper:fixture:2024:traceable", { pdfOpen: false, page: 1, anchor: null }))
      .toBe("/papers/paper%3Afixture%3A2024%3Atraceable");
  });

  it("restores the verified Evidence Receipt inspector from the Conversation URL", () => {
    expect(readBrowserRoute({
      pathname: "/papers/paper%3Afixture/conversations/conversation%3Aone",
      search: "?evidence=evidence-receipt%3Aone",
    })).toMatchObject({ evidenceReceiptId: "evidence-receipt:one" });
    expect(paperHref("paper:fixture", { mode: "discussion", conversationId: "conversation:one",
      pdfOpen: false, page: 1, anchor: null, evidenceReceiptId: "evidence-receipt:one" }))
      .toBe("/papers/paper%3Afixture/conversations/conversation%3Aone?evidence=evidence-receipt%3Aone");
  });

  it("restores the repository panel from Paper URL state", () => {
    expect(readBrowserRoute({
      pathname: "/papers/paper%3Afixture",
      search: "?repositories=open",
    })).toMatchObject({ repositoriesOpen: true });
    expect(paperHref("paper:fixture", {
      pdfOpen: false,
      page: 1,
      anchor: null,
      repositoriesOpen: true,
    })).toBe("/papers/paper%3Afixture?repositories=open");
  });

  it("preserves only a review-inbox return URL", () => {
    const href = paperHref("paper:fixture", {
      pdfOpen: false,
      page: 1,
      anchor: null,
      returnTo: "/reviews?kind=organization&item=paper%3Afixture",
    });
    expect(href).toBe("/papers/paper%3Afixture?return=%2Freviews%3Fkind%3Dorganization%26item%3Dpaper%253Afixture");
    expect(readBrowserRoute(new URL(href, "http://localhost")))
      .toMatchObject({ returnTo: "/reviews?kind=organization&item=paper%3Afixture" });
    for (const unsafe of ["https%3A%2F%2Fevil.example", "%2Freviews.evil", "%2Fpapers%2Forganize"]) {
      expect(readBrowserRoute({ pathname: "/papers/paper%3Afixture", search: `?return=${unsafe}` }))
        .toMatchObject({ returnTo: null });
    }
  });
});
