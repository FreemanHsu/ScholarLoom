export type PaperLibraryViewState = {
  view: "all" | "unclassified" | "starred";
  direction: string | null;
  domain?: string | null;
  relation: "all" | "primary";
  pending: boolean;
  query: string;
  sort: "recent" | "year" | "title";
  layout?: "list" | "grouped";
};
export type ReviewKind = "all" | "organization" | "knowledge" | "version" | "other";
export type ReviewViewState = { kind: ReviewKind; item: string | null };
export type PaperTab = "summary" | "knowledge" | "discussions" | "versions";

export type DirectionTab = "papers" | "knowledge" | "scope";

export type BrowserRoute = { name: "home" | "settings" | "not-found" } | ({
  name: "reviews";
} & ReviewViewState) | {
  name: "direction";
  topicId: string;
  tab: DirectionTab;
} | {
  name: "questions";
  conversationId: string | null;
} | ({
  name: "papers";
} & PaperLibraryViewState) | {
  // The former organization workspace; the application redirects it to the review inbox.
  name: "paper-organization";
} | {
  name: "paper";
  paperId: string;
  tab: PaperTab;
  mode: "reading" | "discussion";
  conversationId: string | null;
  pdfOpen: boolean;
  pdfClosed: boolean;
  page: number;
  anchor: string | null;
  evidenceReceiptId: string | null;
  repositoriesOpen: boolean;
  returnTo: string | null;
};

type BrowserLocation = Pick<Location, "pathname" | "search">;
export type PaperViewState = Pick<Extract<BrowserRoute, { name: "paper" }>, "pdfOpen" | "page" | "anchor"> & {
  tab?: PaperTab;
  mode?: "reading" | "discussion";
  pdfClosed?: boolean;
  conversationId?: string | null;
  evidenceReceiptId?: string | null;
  repositoriesOpen?: boolean;
  returnTo?: string | null;
};

export function isCurrentKnowledgeRequest(requestGeneration: number, currentGeneration: number,
  route: BrowserRoute, selectedConversationId: string | null): boolean {
  return requestGeneration === currentGeneration && route.name === "questions"
    && route.conversationId === selectedConversationId;
}

export function knowledgePollingDisposition(pollGeneration: number, currentGeneration: number,
  route: BrowserRoute, submittedConversationId: string | null): "stale" | "observe" | "present" {
  if (pollGeneration !== currentGeneration) return "stale";
  return route.name === "questions" && route.conversationId === submittedConversationId ? "present" : "observe";
}

export function paperHref(paperId: string, view: PaperViewState = { pdfOpen: false, page: 1, anchor: null }): string {
  const query = new URLSearchParams();
  if (view.tab && view.tab !== "summary") query.set("tab", view.tab);
  if (!view.conversationId && view.mode === "discussion") query.set("mode", "discussion");
  if (view.pdfOpen) query.set("pdf", "open");
  else if (view.pdfClosed) query.set("pdf", "closed");
  if (view.pdfOpen && view.page > 1) query.set("page", String(view.page));
  if (view.pdfOpen && view.anchor) query.set("anchor", view.anchor);
  if (view.evidenceReceiptId) query.set("evidence", view.evidenceReceiptId);
  if (view.repositoriesOpen) query.set("repositories", "open");
  if (isReturnTarget(view.returnTo)) query.set("return", view.returnTo!);
  const search = query.toString();
  const path = view.conversationId
    ? `/papers/${encodeURIComponent(paperId)}/conversations/${encodeURIComponent(view.conversationId)}`
    : `/papers/${encodeURIComponent(paperId)}`;
  return `${path}${search ? `?${search}` : ""}`;
}

export function papersHref(view: PaperLibraryViewState): string {
  const query = new URLSearchParams();
  if (view.view !== "all") query.set("view", view.view);
  if (view.direction) query.set("direction", view.direction);
  if (view.domain) query.set("domain", view.domain);
  if (view.relation === "primary") query.set("relation", "primary");
  if (view.pending) query.set("pending", "true");
  if (view.query.trim()) query.set("q", view.query.trim());
  if (view.sort !== "recent") query.set("sort", view.sort);
  if (view.layout === "grouped") query.set("layout", "grouped");
  const search = query.toString();
  return `/papers${search ? `?${search}` : ""}`;
}

export function directionHref(topicId: string, tab: DirectionTab = "papers"): string {
  return `/directions/${encodeURIComponent(topicId)}${tab === "papers" ? "" : `?tab=${tab}`}`;
}

export function reviewsHref(view: ReviewViewState): string {
  const query = new URLSearchParams();
  if (view.kind !== "all") query.set("kind", view.kind);
  if (view.item) query.set("item", view.item);
  const search = query.toString();
  return `/reviews${search ? `?${search}` : ""}`;
}

// A Paper opened from the review inbox keeps a way back to the same inbox item.
function isReturnTarget(value: string | null | undefined): boolean {
  return Boolean(value && (value === "/reviews" || value.startsWith("/reviews?")));
}

export function readBrowserRoute(location: BrowserLocation): BrowserRoute {
  if (location.pathname === "/") return { name: "home" };
  const questionMatch = /^\/questions(?:\/([^/]+))?$/.exec(location.pathname);
  if (questionMatch) return {
    name: "questions",
    conversationId: questionMatch[1] ? decodeURIComponent(questionMatch[1]) : null,
  };
  if (location.pathname === "/papers") {
    const query = new URLSearchParams(location.search);
    const view = query.get("view");
    const sort = query.get("sort");
    return {
      name: "papers",
      view: view === "unclassified" || view === "starred" ? view : "all",
      direction: query.get("direction") || null,
      domain: query.get("domain") || null,
      relation: query.get("relation") === "primary" ? "primary" : "all",
      pending: query.get("pending") === "true",
      query: query.get("q") ?? "",
      sort: sort === "year" || sort === "title" ? sort : "recent",
      layout: query.get("layout") === "grouped" ? "grouped" : "list",
    };
  }
  const directionMatch = /^\/directions\/([^/]+)$/.exec(location.pathname);
  if (directionMatch) {
    const tab = new URLSearchParams(location.search).get("tab");
    return {
      name: "direction",
      topicId: decodeURIComponent(directionMatch[1]!),
      tab: tab === "knowledge" || tab === "scope" ? tab : "papers",
    };
  }
  if (location.pathname === "/papers/organize") return { name: "paper-organization" };
  if (location.pathname === "/reviews") {
    const query = new URLSearchParams(location.search);
    const kind = query.get("kind");
    return {
      name: "reviews",
      kind: kind === "organization" || kind === "knowledge" || kind === "version" || kind === "other" ? kind : "all",
      item: query.get("item") || null,
    };
  }
  if (location.pathname === "/settings") return { name: "settings" };
  const match = /^\/papers\/([^/]+)(?:\/conversations\/([^/]+))?$/.exec(location.pathname);
  if (!match) return { name: "not-found" };
  const query = new URLSearchParams(location.search);
  const requestedPage = Number.parseInt(query.get("page") ?? "1", 10);
  const tab = query.get("tab");
  return {
    name: "paper",
    paperId: decodeURIComponent(match[1]!),
    // `mode=knowledge` is the pre-shell URL for the Knowledge tab.
    tab: tab === "knowledge" || tab === "discussions" || tab === "versions" ? tab
      : query.get("mode") === "knowledge" ? "knowledge" : "summary",
    mode: match[2] || query.get("mode") === "discussion" ? "discussion" : "reading",
    conversationId: match[2] ? decodeURIComponent(match[2]) : null,
    pdfOpen: query.get("pdf") === "open",
    pdfClosed: query.get("pdf") === "closed",
    page: Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1,
    anchor: query.get("anchor") || null,
    evidenceReceiptId: query.get("evidence") || null,
    repositoriesOpen: query.get("repositories") === "open",
    returnTo: isReturnTarget(query.get("return")) ? query.get("return") : null,
  };
}
