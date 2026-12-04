import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { PlusIcon } from "@phosphor-icons/react/dist/icons/Plus";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import { isTerminalImportJobState, type ImportActivity, type ImportJobState } from "../domain/import-job.js";
import { directionHref, isCurrentKnowledgeRequest, knowledgePollingDisposition, paperHref,
  readBrowserRoute, reviewsHref, type BrowserRoute } from "./browser-navigation.js";
import { importMonitor } from "./import-monitor.js";
import { createBrowserRequestId } from "./browser-request-id.js";
import { AppSidebar, AppTopbar, CommandPalette, ImportDialog, SideSheet, type Crumb } from "./app-shell.js";
import { DirectionPage } from "./direction-page.js";
import { DirectionManagerPanel, TopicKnowledgeEditor } from "./direction-forms.js";
import { ResearchHome, type HomeReviewItem } from "./home-page.js";
import { PaperLibrary, paperDisplayName, primaryDirection } from "./library-page.js";
import type { ConversationDetail, ConversationSummary, DirectionHierarchyModel, KnowledgeAttempt,
  KnowledgeConversationDetail, KnowledgeConversationSummary, KnowledgeModel, OpenedPdfSource, Paper, Proposal,
  ResearchDirection, ReviewProposal, Workspace } from "./models.js";
import { DirectionAdmin, isLightweightOrganizationProposal } from "./organization.js";
import { PaperWorkspace, requestPaperVersionCheck } from "./paper-page.js";
import { KnowledgeQuestionPage } from "./question-page.js";
import { ReviewCenter } from "./review-page.js";
import { type TakeawayDecisionInput } from "./conversation-message.js";
import { conversationActionRequest, type ConversationLineage } from "./conversation-controls.js";
import { type EvidenceInspectorModel } from "./evidence-inspector.js";
import { SettingsPage } from "./settings-page.js";
import type { SettingsSnapshot } from "../settings/settings-snapshot.js";
import "./styles.css";
import "./theme.css";

function formatDownloadBytes(bytes: number): string {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MiB`;
  if (bytes >= 1_024) return `${(bytes / 1_024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function describeDirectImport(activity: ImportActivity): string {
  switch (activity.stage) {
    case "pdf-download":
      if (activity.totalBytes !== null) return `正在下载 PDF · ${formatDownloadBytes(activity.receivedBytes)} / ${formatDownloadBytes(activity.totalBytes)}`;
      return activity.receivedBytes > 0 ? `正在下载 PDF · 已接收 ${formatDownloadBytes(activity.receivedBytes)}` : "正在下载 PDF";
    case "pdf-extraction": return "正在解析 PDF";
    case "pdf-storage": return "正在保存 PDF";
    case "paper-summary": return "正在生成摘要";
    case "knowledge-write": return "正在保存摘要";
  }
}

function App() {
  const [route, setRoute] = useState<BrowserRoute>(() => readBrowserRoute(window.location));
  const routeRef = useRef(route);
  const knowledgeRequestGeneration = useRef(0);
  const knowledgePollingGeneration = useRef(0);
  const knowledgeCancelKeys = useRef(new Map<string, string>());
  const [papers, setPapers] = useState<Paper[]>([]);
  const [papersLoading, setPapersLoading] = useState(true);
  const [papersError, setPapersError] = useState<string | null>(null);
  const [directions, setDirections] = useState<ResearchDirection[]>([]);
  const [hierarchy, setHierarchy] = useState<DirectionHierarchyModel>({ enabled: false, everEnabled: false,
    threshold: 15, directionCount: 0, canEnable: false, ungroupedPrimaryCount: 0, domains: [] });
  const [reviewProposals, setReviewProposals] = useState<ReviewProposal[]>([]);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const importDialogVisible = useRef(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ImportJobState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedSourceJobId, setFailedSourceJobId] = useState<string | null>(null);
  const [directImportActivity, setDirectImportActivity] = useState<ImportActivity | null>(null);
  const [directImportPaperId, setDirectImportPaperId] = useState<string | null>(null);
  const [openedPdfSource, setOpenedPdfSource] = useState<OpenedPdfSource | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [entryQuestion, setEntryQuestion] = useState("");
  const [knowledgeConversations, setKnowledgeConversations] = useState<KnowledgeConversationSummary[]>([]);
  const [knowledgeConversation, setKnowledgeConversation] = useState<KnowledgeConversationDetail | null>(null);
  const [knowledgeAttempt, setKnowledgeAttempt] = useState<KnowledgeAttempt | null>(null);
  const [knowledgeQuestionError, setKnowledgeQuestionError] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversation, setConversation] = useState<ConversationDetail | null>(null);
  const [conversationLineage, setConversationLineage] = useState<ConversationLineage | null>(null);
  const [knowledge, setKnowledge] = useState<KnowledgeModel>({ pendingProposals: [], confirmedTakeaways: [] });
  const [discussionError, setDiscussionError] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<EvidenceInspectorModel | null>(null);
  const [repositoryBusy, setRepositoryBusy] = useState(false);
  const [repositoryError, setRepositoryError] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsSnapshot | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [directionsLoaded, setDirectionsLoaded] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    window.localStorage.getItem("scholarloom:sidebar:collapsed") === "1");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [directionAdminOpen, setDirectionAdminOpen] = useState(false);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);

  function navigate(href: string, replace = false) {
    window.history[replace ? "replaceState" : "pushState"](null, "", href);
    const nextRoute = readBrowserRoute(window.location);
    routeRef.current = nextRoute;
    setRoute(nextRoute);
    setDrawerOpen(false);
  }

  const refreshPapers = async () => {
    try {
      const response = await fetch("/api/papers");
      if (!response.ok) throw new Error("论文库暂时不可用");
      setPapers((await response.json() as { papers: Paper[] }).papers);
      setPapersError(null);
    } catch (cause) {
      setPapersError(cause instanceof Error ? cause.message : "论文库暂时不可用");
    } finally {
      setPapersLoading(false);
    }
  };

  const togglePaperStar = async (paperId: string, starred: boolean) => {
    setPapers((current) => current.map((paper) => paper.id === paperId ? { ...paper, starred } : paper));
    try {
      const response = await fetch(`/api/papers/${encodeURIComponent(paperId)}/star`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ starred }),
      });
      if (!response.ok) throw new Error("星标状态保存失败");
      setPapersError(null);
    } catch (cause) {
      setPapers((current) => current.map((paper) => paper.id === paperId ? { ...paper, starred: !starred } : paper));
      setPapersError(cause instanceof Error ? cause.message : "星标状态保存失败");
      throw cause;
    }
  };

  const refreshDirections = async () => {
    try {
      const [response, hierarchyResponse] = await Promise.all([fetch("/api/directions"), fetch("/api/domains")]);
      if (!response.ok || !hierarchyResponse.ok) throw new Error("方向目录暂时不可用");
      setDirections((await response.json() as { directions: ResearchDirection[] }).directions);
      setHierarchy(await hierarchyResponse.json() as DirectionHierarchyModel);
      setDirectionsLoaded(true);
    } catch {
      // Paper reading remains available if the organization projection is unavailable.
    }
  };

  const refreshReviews = async () => {
    try {
      const response = await fetch("/api/proposals");
      if (!response.ok) throw new Error("审核队列暂时不可用");
      setReviewProposals((await response.json() as { proposals: ReviewProposal[] }).proposals);
      setReviewsError(null);
    } catch (cause) {
      setReviewsError(cause instanceof Error ? cause.message : "审核队列暂时不可用");
    }
  };

  const refreshKnowledgeQuestions = async (selectedId: string | null) => {
    const generation = ++knowledgeRequestGeneration.current;
    const isCurrent = () => isCurrentKnowledgeRequest(generation, knowledgeRequestGeneration.current,
      routeRef.current, selectedId);
    if (isCurrent()) setKnowledgeConversation((current) => current?.id === selectedId ? current : null);
    try {
      const listResponse = await fetch("/api/knowledge-conversations?view=active");
      if (!listResponse.ok) throw new Error("知识问答暂时不可用");
      const listBody = await listResponse.json() as { conversations: KnowledgeConversationSummary[] };
      if (!isCurrent()) return;
      setKnowledgeConversations(listBody.conversations);
      if (!selectedId) {
        setKnowledgeConversation(null);
      } else {
        const detailResponse = await fetch(`/api/knowledge-conversations/${encodeURIComponent(selectedId)}`);
        if (!detailResponse.ok) throw new Error(detailResponse.status === 404 ? "找不到这个问答会话" : "问答会话暂时不可用");
        const detail = await detailResponse.json() as KnowledgeConversationDetail;
        if (!isCurrent()) return;
        setKnowledgeConversation(detail);
      }
      if (isCurrent()) setKnowledgeQuestionError(null);
    } catch (cause) {
      if (!isCurrent()) return;
      setKnowledgeConversation(null);
      setKnowledgeQuestionError(cause instanceof Error ? cause.message : "知识问答暂时不可用");
    }
  };

  const refreshWorkspace = async (paperId: string, initial = false) => {
    if (initial) setWorkspaceLoading(true);
    try {
      const response = await fetch(`/api/papers/${encodeURIComponent(paperId)}`);
      if (!response.ok) throw new Error(response.status === 404 ? "找不到这个 Paper" : "Paper Workspace 暂时不可用");
      const nextWorkspace = await response.json() as Workspace;
      const currentRoute = readBrowserRoute(window.location);
      if (currentRoute.name === "paper" && currentRoute.paperId === paperId) {
        setWorkspace(nextWorkspace);
        setWorkspaceError(null);
      }
    } catch (cause) {
      const currentRoute = readBrowserRoute(window.location);
      if (currentRoute.name === "paper" && currentRoute.paperId === paperId) {
        setWorkspaceError(cause instanceof Error ? cause.message : "Paper Workspace 暂时不可用");
      }
    } finally {
      const currentRoute = readBrowserRoute(window.location);
      if (initial && currentRoute.name === "paper" && currentRoute.paperId === paperId) setWorkspaceLoading(false);
    }
  };

  const refreshConversationWorkspace = async (paperId: string, selectedId: string | null) => {
    try {
      const [listResponse, knowledgeResponse] = await Promise.all([
        fetch(`/api/papers/${encodeURIComponent(paperId)}/conversations`),
        fetch(`/api/papers/${encodeURIComponent(paperId)}/knowledge`),
      ]);
      if (!listResponse.ok || !knowledgeResponse.ok) throw new Error("Discussion / Knowledge 暂时不可用");
      setConversations((await listResponse.json() as { conversations: ConversationSummary[] }).conversations);
      setKnowledge(await knowledgeResponse.json() as KnowledgeModel);
      let lineageWarning: string | null = null;
      if (selectedId) {
        const detailResponse = await fetch(`/api/conversations/${encodeURIComponent(selectedId)}`);
        if (!detailResponse.ok) {
          throw new Error(detailResponse.status === 404 ? "找不到这个 Conversation" : "Conversation 暂时不可用");
        }
        const detail = await detailResponse.json() as ConversationDetail;
        if (detail.conversation.paperId !== paperId) throw new Error("Conversation 不属于 URL 中的 Paper");
        setConversation(detail);
        try {
          const lineageResponse = await fetch(`/api/conversations/${encodeURIComponent(selectedId)}/lineage`);
          if (!lineageResponse.ok) throw new Error("lineage-unavailable");
          setConversationLineage(await lineageResponse.json() as ConversationLineage);
        } catch {
          setConversationLineage(null);
          lineageWarning = "Conversation 消息仍可阅读，但关系与 Context Diff 暂时不可用。";
        }
      } else {
        setConversation(null);
        setConversationLineage(null);
      }
      setDiscussionError(lineageWarning);
    } catch (cause) {
      setConversation(null);
      setConversationLineage(null);
      setDiscussionError(cause instanceof Error ? cause.message : "Discussion / Knowledge 暂时不可用");
    }
  };

  const refreshEvidence = async (receiptId: string) => {
    try {
      const response = await fetch(`/api/evidence/${encodeURIComponent(receiptId)}`);
      if (!response.ok) throw new Error("引用证据不可用");
      setEvidence(await response.json() as EvidenceInspectorModel);
    } catch (cause) {
      setDiscussionError(cause instanceof Error ? cause.message : "引用证据不可用");
    }
  };

  useEffect(() => {
    const onPopState = () => {
      const nextRoute = readBrowserRoute(window.location);
      routeRef.current = nextRoute;
      setRoute(nextRoute);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    // The organization workspace moved into the review inbox, Direction pages and the Library.
    if (route.name === "paper-organization") navigate(reviewsHref({ kind: "organization", item: null }), true);
  }, [route.name]);

  useEffect(() => {
    window.localStorage.setItem("scholarloom:sidebar:collapsed", sidebarCollapsed ? "1" : "0");
  }, [sidebarCollapsed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing = target?.closest("input,textarea,select,[contenteditable=true]");
      if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key === "[") {
        setSidebarCollapsed((collapsed) => !collapsed);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    void refreshPapers();
    void refreshDirections();
    void refreshReviews();
    const timer = window.setInterval(() => { void refreshPapers(); void refreshDirections(); void refreshReviews(); }, 5_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (route.name !== "paper") return;
    if (workspace?.paper.id !== route.paperId) setWorkspace(null);
    setOpenedPdfSource(null);
    setConversationId(null);
    setAnswer(null);
    setProposals([]);
    void refreshWorkspace(route.paperId, true);
  }, [route.name === "paper" ? route.paperId : null]);

  const arxivPaperId = route.name === "paper" && workspace?.paper.id === route.paperId &&
    workspace.paper.sourceType === "arxiv" ? route.paperId : null;
  useEffect(() => {
    if (!arxivPaperId) return;
    let active = true;
    void requestPaperVersionCheck(arxivPaperId).then((hasProposal) => {
      if (active && hasProposal) void Promise.all([refreshWorkspace(arxivPaperId), refreshReviews()]);
    }).catch(() => { /* An automatic check should never interrupt reading. */ });
    return () => { active = false; };
  }, [arxivPaperId]);

  useEffect(() => {
    if (route.name !== "paper") return;
    void refreshConversationWorkspace(route.paperId, route.conversationId);
  }, [route.name === "paper" ? `${route.paperId}:${route.mode}:${route.conversationId ?? ""}` : null]);

  useEffect(() => {
    if (route.name !== "paper" || !route.evidenceReceiptId) { setEvidence(null); return; }
    void refreshEvidence(route.evidenceReceiptId);
  }, [route.name === "paper" ? route.evidenceReceiptId : null]);

  useEffect(() => {
    if (route.name !== "paper" || !route.conversationId) return;
    const running = conversation?.messages.some((message) => message.attempts.some((attempt) => ["queued", "running", "canceling"].includes(attempt.state)));
    if (!running) return;
    const timer = window.setInterval(() => void refreshConversationWorkspace(route.paperId, route.conversationId), 500);
    return () => window.clearInterval(timer);
  }, [route.name === "paper" ? route.conversationId : null, conversation?.messages.map((message) => message.attempts.map((attempt) => attempt.state).join(",")).join("|")]);

  useEffect(() => {
    if (route.name !== "paper") return;
    const key = `scholarloom:draft:${route.conversationId ?? `paper:${route.paperId}`}`;
    setQuestion(window.localStorage.getItem(key) ?? "");
  }, [route.name === "paper" ? `${route.paperId}:${route.conversationId ?? "new"}` : null]);

  useEffect(() => {
    if (route.name !== "paper") return;
    const importRunning = Boolean(workspace?.processing && !isTerminalImportJobState(workspace.processing.state));
    const repositoryRunning = workspace?.repositories.some((repository) =>
      ["queued", "running"].includes(repository.materializationStatus)) ?? false;
    if (!importRunning && !repositoryRunning) return;
    const timer = window.setInterval(() => void refreshWorkspace(route.paperId), repositoryRunning ? 750 : 3_000);
    return () => window.clearInterval(timer);
  }, [route.name === "paper" ? route.paperId : null, workspace?.processing?.state,
    workspace?.repositories.map((repository) => repository.materializationStatus).join("|")]);

  useEffect(() => {
    if (route.name !== "settings") return;
    setSettingsError(null);
    void fetch("/api/settings").then(async (response) => {
      if (!response.ok) throw new Error("系统配置暂时不可用");
      setSettings(await response.json() as SettingsSnapshot);
    }).catch((cause: unknown) => {
      setSettingsError(cause instanceof Error ? cause.message : "系统配置暂时不可用");
    });
  }, [route.name]);

  useEffect(() => {
    if (route.name !== "questions") return;
    void refreshKnowledgeQuestions(route.conversationId);
  }, [route.name, route.name === "questions" ? route.conversationId : null]);

  async function repositoryCommand(path: string, method: "POST", body?: object) {
    if (route.name !== "paper") return;
    setRepositoryBusy(true);
    setRepositoryError(null);
    try {
      const response = await fetch(path, {
        method,
        headers: {
          "idempotency-key": createBrowserRequestId(),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const result = await response.json() as { code?: string };
      if (!response.ok) {
        const messages: Record<string, string> = {
          "invalid-github-repository-url": "请输入明确的 GitHub repository root URL。",
          "repository-job-not-retryable": "当前状态不能重试，可能已有物化正在进行。",
          "paper-not-active": "此 Paper 当前为只读状态。",
        };
        throw new Error(messages[result.code ?? ""] ?? "代码仓库操作失败。");
      }
      await refreshWorkspace(route.paperId);
    } catch (cause) {
      setRepositoryError(cause instanceof Error ? cause.message : "代码仓库操作失败。");
    } finally {
      setRepositoryBusy(false);
    }
  }

  async function askPaper(event: React.FormEvent) {
    event.preventDefault();
    if (!workspace || !question.trim()) return;
    let id = route.name === "paper" ? route.conversationId : null;
    const initialDraftKey = route.name === "paper" ? `scholarloom:draft:${route.conversationId ?? `paper:${route.paperId}`}` : null;
    if (!id) {
      const response = await fetch(`/api/papers/${encodeURIComponent(workspace.paper.id)}/conversations`, { method: "POST" });
      const created = await response.json();
      if (!response.ok) {
        setDiscussionError(created.code === "conversation-context-unavailable"
          ? "当前固定材料尚不可用；请先在代码仓库面板恢复缺失的 Repository Snapshot。"
          : "无法创建 Conversation。");
        return;
      }
      id = created.conversation.id;
      setConversationId(id);
      navigate(paperHref(workspace.paper.id, { mode: "discussion", conversationId: id, pdfOpen: false, page: 1, anchor: null }));
    }
    const draftKey = `scholarloom:draft:${id}`;
    const response = await fetch(`/api/conversations/${encodeURIComponent(id!)}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: question, idempotencyKey: createBrowserRequestId() }),
    });
    if (!response.ok) { setDiscussionError("消息未能持久化，请重试。"); return; }
    window.localStorage.removeItem(draftKey);
    if (initialDraftKey) window.localStorage.removeItem(initialDraftKey);
    setQuestion("");
    await refreshConversationWorkspace(workspace.paper.id, id);
    void refreshReviews();
  }

  function updateQuestion(value: string) {
    setQuestion(value);
    if (route.name === "paper") window.localStorage.setItem(`scholarloom:draft:${route.conversationId ?? `paper:${route.paperId}`}`, value);
  }

  async function retryMessage(messageId: string) {
    if (route.name !== "paper" || !route.conversationId) return;
    const response = await fetch(`/api/messages/${encodeURIComponent(messageId)}/retry`, { method: "POST",
      headers: { "idempotency-key": createBrowserRequestId() } });
    if (!response.ok) { setDiscussionError("这条消息当前无法重试。"); return; }
    await refreshConversationWorkspace(route.paperId, route.conversationId);
  }

  async function distillMessage(messageId: string, focus?: string) {
    if (route.name !== "paper" || !route.conversationId) return;
    const response = await fetch(`/api/messages/${encodeURIComponent(messageId)}/distill`, { method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
      body: JSON.stringify({ ...(focus?.trim() ? { focus: focus.trim() } : {}) }) });
    if (!response.ok) { setDiscussionError("这条回答当前不满足 Takeaway Selection 条件。"); return; }
    await refreshConversationWorkspace(route.paperId, route.conversationId);
  }

  async function retryDistillation(distillationId: string) {
    if (route.name !== "paper" || !route.conversationId) return;
    const response = await fetch(`/api/distillations/${encodeURIComponent(distillationId)}/retry`, { method: "POST",
      headers: { "idempotency-key": createBrowserRequestId() } });
    if (!response.ok) { setDiscussionError("这次 Takeaway Selection 当前无法重试。"); return; }
    await refreshConversationWorkspace(route.paperId, route.conversationId);
  }

  async function cancelAttempt(attemptId: string) {
    const response = await fetch(`/api/agent-runs/${encodeURIComponent(attemptId)}/cancel`, { method: "POST" });
    if (!response.ok) { setDiscussionError("该 Attempt 已结束，无法取消。"); return; }
    if (route.name === "paper") await refreshConversationWorkspace(route.paperId, route.conversationId);
  }

  async function manageConversation(action: "rename" | "archive" | "restore", title?: string) {
    if (route.name !== "paper" || !route.conversationId) return;
    const response = await fetch(`/api/conversations/${encodeURIComponent(route.conversationId)}/${action}`,
      conversationActionRequest(action, title));
    if (!response.ok) { setDiscussionError("Conversation 状态更新失败。"); return; }
    await refreshConversationWorkspace(route.paperId, route.conversationId);
  }

  async function continueConversation() {
    if (route.name !== "paper" || !route.conversationId) return;
    const previewResponse = await fetch(`/api/conversations/${encodeURIComponent(route.conversationId)}/continuation-preview`);
    if (!previewResponse.ok) { setDiscussionError("无法检查最新材料，请稍后重试。"); return; }
    const preview = await previewResponse.json() as {
      status: string;
      parentStatus: string;
      comparison?: { status: string; diff?: {
        paperVersion?: { status: string }; summaryRevision?: { status: string };
        extractionRun?: { status: string };
        repositories?: { added?: unknown[]; removed?: unknown[]; changed?: unknown[] };
        knowledgeCorpus?: { status: string };
      } };
    };
    if (preview.status === "no-change") {
      setDiscussionError(preview.parentStatus === "archived"
        ? "当前冻结材料没有变化。可先恢复此 Conversation 继续，或开启独立新对话。"
        : "当前冻结材料没有变化，请直接在此 Conversation 继续，或开启独立新对话。");
      return;
    }
    if (preview.status === "unavailable") {
      setDiscussionError("当前材料不足，无法创建新的冻结 Conversation。");
      return;
    }
    const diff = preview.comparison?.diff;
    const changes = [
      diff?.paperVersion?.status === "changed" ? "Paper" : null,
      diff?.summaryRevision?.status === "changed" ? "Summary" : null,
      ((diff?.repositories?.added?.length ?? 0) + (diff?.repositories?.removed?.length ?? 0) +
        (diff?.repositories?.changed?.length ?? 0)) > 0 ? "Code" : null,
      diff?.knowledgeCorpus?.status === "changed" ? "Knowledge" : null,
      diff?.extractionRun?.status === "changed" ? "Extraction（技术上下文）" : null,
    ].filter((item): item is string => item !== null);
    if (!window.confirm(`将基于最新材料创建关联后继。\n变化：${changes.join("、") || "Legacy Context Diff 不可用"}\n旧 Conversation 与旧 Context Snapshot 不会改变。`)) return;
    const response = await fetch(`/api/papers/${encodeURIComponent(route.paperId)}/conversations`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ continuedFromConversationId: route.conversationId }) });
    if (!response.ok) {
      const failure = await response.json() as { code?: string; existingConversationId?: string };
      if (failure.code === "conversation-context-unchanged") {
        setDiscussionError("确认期间材料状态发生变化，目前已没有 Context 差异。");
      } else if (failure.code === "conversation-successor-already-exists" && failure.existingConversationId) {
        setDiscussionError("相同材料的关联后继已经存在，正在打开它。");
        navigate(paperHref(route.paperId, { mode: "discussion", conversationId: failure.existingConversationId,
          pdfOpen: false, page: 1, anchor: null }));
      } else setDiscussionError("当前材料不足，无法创建新的冻结 Conversation。");
      return;
    }
    const created = await response.json();
    navigate(paperHref(route.paperId, { mode: "discussion", conversationId: created.conversation.id,
      pdfOpen: false, page: 1, anchor: null }));
  }

  async function reviewProposal(proposal: Proposal, action: "accept" | "edit-and-accept" | "reject",
    input: TakeawayDecisionInput = {}) {
    const response = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/decisions`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
      body: JSON.stringify({ action, ...input }),
    });
    if (!response.ok) {
      const failure = await response.json() as { code?: string };
      setDiscussionError(failure.code === "full-evidence-review-required" ? "修改结论、证据、Receipt 或认识状态后，需要重新检查完整证据。"
        : failure.code === "duplicate-acknowledgement-required" ? "请先比较并确认可能重复的已确认 Takeaway。"
          : "Proposal 状态已变化或来源不可确认。");
      return;
    }
    if (route.name === "paper") await refreshConversationWorkspace(route.paperId, route.conversationId);
    void refreshReviews();
    void refreshPapers();
  }

  async function askEntry(event: React.FormEvent) {
    event.preventDefault();
    if (!entryQuestion.trim()) return;
    const pendingQuestion = entryQuestion.trim();
    navigate("/questions");
    await submitKnowledgeTurn(pendingQuestion, null);
  }

  async function submitKnowledgeTurn(questionText: string, selectedConversationId: string | null) {
    const pollingGeneration = ++knowledgePollingGeneration.current;
    const pollDisposition = () => knowledgePollingDisposition(pollingGeneration,
      knowledgePollingGeneration.current, routeRef.current, selectedConversationId);
    setKnowledgeQuestionError(null);
    const path = selectedConversationId
      ? `/api/knowledge-conversations/${encodeURIComponent(selectedConversationId)}/turns`
      : "/api/knowledge-conversations/turns";
    const response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
      body: JSON.stringify({ question: questionText }),
    });
    const body = await response.json() as { attempt?: KnowledgeAttempt; code?: string };
    if (!response.ok || !body.attempt) {
      if (pollDisposition() === "present") {
        setKnowledgeQuestionError(body.code === "knowledge-question-unavailable"
          ? "Knowledge Question Agent 当前不可用。" : "问题未能提交，请重试。");
      }
      return;
    }
    if (pollDisposition() === "stale") return;
    if (pollDisposition() === "present") setEntryQuestion("");
    setKnowledgeAttempt(body.attempt);
    for (let count = 0; count < 900; count += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (pollDisposition() === "stale") return;
      const attemptResponse = await fetch(`/api/knowledge-question-attempts/${encodeURIComponent(body.attempt.id)}`);
      if (!attemptResponse.ok) {
        if (pollDisposition() === "stale") return;
        setKnowledgeAttempt(null);
        if (pollDisposition() === "present") setKnowledgeQuestionError("无法读取回答进度，请刷新页面。");
        return;
      }
      const attempt = await attemptResponse.json() as KnowledgeAttempt;
      if (pollDisposition() === "stale") return;
      setKnowledgeAttempt(attempt);
      if (attempt.state === "running") continue;
      if (attempt.state === "succeeded" && attempt.conversationId) {
        if (pollDisposition() === "present") {
          navigate(`/questions/${encodeURIComponent(attempt.conversationId)}`, true);
          await refreshKnowledgeQuestions(attempt.conversationId);
        }
      } else if (attempt.state === "canceled") {
        if (pollDisposition() === "present") setKnowledgeQuestionError(null);
      } else {
        if (pollDisposition() === "present") {
          setKnowledgeQuestionError(attempt.state === "interrupted"
            ? "应用重启中断了这次回答，请重新提交。" : "回答生成失败，请重新提交。");
        }
      }
      return;
    }
    if (pollDisposition() !== "stale") setKnowledgeAttempt(null);
    if (pollDisposition() === "present") setKnowledgeQuestionError("回答等待超时，请稍后重新提交。");
  }

  async function cancelKnowledgeAttempt() {
    if (!knowledgeAttempt || knowledgeAttempt.state !== "running") return;
    const key = knowledgeCancelKeys.current.get(knowledgeAttempt.id) ?? createBrowserRequestId();
    knowledgeCancelKeys.current.set(knowledgeAttempt.id, key);
    const response = await fetch(`/api/knowledge-question-attempts/${encodeURIComponent(knowledgeAttempt.id)}/cancel`,
      { method: "POST", headers: { "idempotency-key": key } });
    if (!response.ok) setKnowledgeQuestionError("这次回答已经结束，无法取消。");
  }

  function showImportDialog(open: boolean) {
    importDialogVisible.current = open;
    setImportOpen(open);
  }

  async function monitorDirectImport(importId: string, jobId: string) {
    let paperId: string | null = null;
    setDirectImportActivity({ stage: "pdf-download", receivedBytes: 0, totalBytes: null });
    setDirectImportPaperId(null);
    setFailedSourceJobId(null);
    setProgress(null);
    try {
      await importMonitor.wait(importId, (update) => {
        if (update.activity) setDirectImportActivity(update.activity);
        if (update.paperId && !paperId) {
          paperId = update.paperId;
          setDirectImportPaperId(paperId);
          void refreshPapers();
          if (importDialogVisible.current) {
            showImportDialog(false);
            navigate(paperHref(paperId));
          }
        }
      });
    } catch (cause) {
      if (!paperId) setFailedSourceJobId(jobId);
      setError(cause instanceof Error ? cause.message : "导入失败");
    } finally {
      setDirectImportActivity(null);
      setDirectImportPaperId(null);
      await refreshPapers();
      if (paperId && routeRef.current.name === "paper" && routeRef.current.paperId === paperId) await refreshWorkspace(paperId);
    }
  }

  async function importPaper(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProgress("queued");
    setError(null);
    try {
      const response = await fetch("/api/imports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reference: url }),
      });
      const body = await response.json();
      if (!response.ok) { setFailedSourceJobId(body.job?.id ?? null); throw new Error(body.detail ?? body.code ?? "导入失败"); }
      if (!body.paper) {
        void monitorDirectImport(body.importRequest.id, body.job.id);
        return;
      }
      setFailedSourceJobId(null);
      showImportDialog(false);
      navigate(paperHref(body.paper.id));
      await refreshPapers();
      void importMonitor.wait(body.importRequest.id, ({ state }) => setProgress(state))
        .then(async () => { await refreshPapers(); await refreshWorkspace(body.paper.id); })
        .catch(async (cause: unknown) => {
          await refreshPapers();
          await refreshWorkspace(body.paper.id);
          setError(cause instanceof Error ? cause.message : "导入失败");
        })
        .finally(() => setProgress(null));
    } catch (cause) {
      setProgress(null);
      setError(cause instanceof Error ? cause.message : "导入失败");
    } finally {
      setBusy(false);
    }
  }

  async function retrySourceImport() {
    if (!failedSourceJobId) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/jobs/${encodeURIComponent(failedSourceJobId)}/retry`, { method: "POST",
        headers: { "idempotency-key": `web-source-retry-${failedSourceJobId}-${Date.now()}` } });
      const body = await response.json();
      if (!response.ok) { setFailedSourceJobId(body.job?.id ?? failedSourceJobId); throw new Error(body.detail ?? body.code ?? "重试失败"); }
      void monitorDirectImport(body.importRequest.id, body.job.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "重试失败"); }
    finally { setBusy(false); }
  }

  async function retryImport() {
    if (!workspace?.processing) return;
    setBusy(true);
    setError(null);
    setProgress("queued");
    try {
      const response = await fetch(`/api/jobs/${encodeURIComponent(workspace.processing.jobId)}/retry`, {
        method: "POST",
        headers: { "idempotency-key": `web-retry-${workspace.processing.jobId}` },
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail ?? body.code ?? "重试失败");
      await refreshWorkspace(workspace.paper.id);
      void importMonitor.wait(body.importRequest.id, ({ state }) => setProgress(state))
        .then(async () => { await refreshPapers(); await refreshWorkspace(workspace.paper.id); })
        .catch(async (cause: unknown) => {
          await refreshPapers();
          await refreshWorkspace(workspace.paper.id);
          setError(cause instanceof Error ? cause.message : "重试失败");
        })
        .finally(() => setProgress(null));
    } catch (cause) {
      setProgress(null);
      setError(cause instanceof Error ? cause.message : "重试失败");
    } finally {
      setBusy(false);
    }
  }

  const pendingReviews = reviewProposals.filter((proposal) => proposal.reviewStatus === "pending" &&
    !proposal.archivedAt && !isLightweightOrganizationProposal(proposal));
  const organizationPending = papers.filter((paper) => paper.pendingOrganizationCount > 0);
  const reviewBadgeCount = pendingReviews.length + organizationPending.length;
  const processingPapers = papers.filter((paper) => paper.processing && !isTerminalImportJobState(paper.processing.state));
  const attentionPapers = papers.filter((paper) => paper.processing?.needsAttention);

  const reviewKindLabels: Record<string, string> = {
    takeaway: "Takeaway 提议", "paper-version-update": "论文新版本", reconciliation: "外部修改待确认",
    "direction-taxonomy": "研究方向建议", "paper-organization": "别名与方向建议",
  };
  const paperNames = new Map(papers.map((paper) => [paper.id, paperDisplayName(paper)]));
  const reviewItems: HomeReviewItem[] = [
    ...pendingReviews.map((proposal) => ({
      id: proposal.id,
      kind: proposal.proposalType === "takeaway" ? "takeaway" as const
        : proposal.proposalType === "paper-version-update" ? "version" as const : "other" as const,
      title: (proposal.paperId && paperNames.get(proposal.paperId)) || reviewKindLabels[proposal.proposalType] || "待审核",
      detail: reviewKindLabels[proposal.proposalType] ?? proposal.proposalType,
      href: reviewsHref({ kind: "all", item: proposal.id }),
    })),
    ...organizationPending.map((paper) => ({
      id: `organization:${paper.id}`, kind: "organization" as const, title: paperDisplayName(paper),
      detail: `${paper.pendingOrganizationCount} 条别名与方向建议`, href: reviewsHref({ kind: "organization", item: paper.id }),
    })),
  ];
  const routePaper = route.name === "paper"
    ? papers.find((paper) => paper.id === route.paperId) ?? (workspace?.paper.id === route.paperId ? workspace.paper : null) : null;
  const routePaperPrimary = routePaper ? primaryDirection(routePaper) : null;
  const routeDirection = route.name === "direction" ? directions.find((direction) => direction.id === route.topicId) ?? null
    : route.name === "papers" && route.direction ? directions.find((direction) => direction.id === route.direction) ?? null : null;
  const crumbs: Crumb[] = route.name === "home" ? [{ label: "首页" }]
    : route.name === "questions" ? [{ label: "知识问答", href: "/questions" },
      ...(route.conversationId && knowledgeConversation?.id === route.conversationId ? [{ label: knowledgeConversation.title }] : [])]
    : route.name === "papers" ? [{ label: "论文库", href: "/papers" },
      ...(route.view === "starred" ? [{ label: "星标论文" }] : route.view === "unclassified" ? [{ label: "未归入方向" }]
        : route.pending ? [{ label: "需要处理" }] : []),
      ...(routeDirection ? [{ label: routeDirection.title }] : [])]
    : route.name === "paper-organization" ? [{ label: "审核" }]
    : route.name === "paper" ? [route.returnTo ? { label: "审核", href: route.returnTo } : { label: "论文库", href: "/papers" },
      ...(routePaperPrimary ? [{ label: routePaperPrimary.title, href: directionHref(routePaperPrimary.topicId) }] : []),
      { label: routePaper ? paperDisplayName(routePaper) : "论文" }]
    : route.name === "direction" ? [{ label: "研究方向", href: "/papers?layout=grouped" }, { label: routeDirection?.title ?? "研究方向" }]
    : route.name === "reviews" ? [{ label: "审核" }]
    : route.name === "settings" ? [{ label: "设置" }]
    : [{ label: "找不到页面" }];
  const directImportStatus = directImportActivity ? describeDirectImport(directImportActivity) : null;
  const topbarActions = directImportStatus || failedSourceJobId
    ? <button type="button" className="button" onClick={() => {
      if (directImportPaperId) navigate(paperHref(directImportPaperId));
      else showImportDialog(true);
    }}>{directImportStatus ?? "查看导入失败原因"}</button>
    : route.name === "papers" ? <button type="button" className="button primary"
      onClick={() => showImportDialog(true)}><PlusIcon size={15} />导入论文</button> : null;

  return <div className={`app-shell${sidebarCollapsed ? " sidebar-collapsed" : ""}${drawerOpen ? " drawer-open" : ""}`}>
    <AppSidebar route={route} papers={papers} directions={directions} domains={hierarchy.domains}
      hierarchyEnabled={hierarchy.enabled} pendingReviewCount={reviewBadgeCount}
      onCreateDirection={() => { setDrawerOpen(false); setDirectionAdminOpen(true); }}
      processingCount={Math.max(processingPapers.length, progress || directImportActivity ? 1 : 0)} attentionCount={attentionPapers.length}
      onNavigate={navigate} onOpenPalette={() => { setDrawerOpen(false); setPaletteOpen(true); }}
      onImport={() => { setDrawerOpen(false); showImportDialog(true); }}
      onCollapse={() => setSidebarCollapsed(true)} onCloseDrawer={() => setDrawerOpen(false)} />
    {drawerOpen && <button type="button" className="drawer-scrim" aria-label="关闭导航" onClick={() => setDrawerOpen(false)} />}
    <div className="app-main">
    <AppTopbar crumbs={crumbs} actions={topbarActions} actionsRef={setActionsSlot} sidebarCollapsed={sidebarCollapsed}
      onExpandSidebar={() => setSidebarCollapsed(false)} onOpenDrawer={() => setDrawerOpen(true)} onNavigate={navigate} />
    <div className="app-content">

    {route.name === "home" && <ResearchHome papers={papers} papersLoading={papersLoading} papersError={papersError}
      directions={directions} processingPapers={processingPapers} attentionPapers={attentionPapers}
      reviewItems={reviewItems} pendingReviewCount={reviewBadgeCount} entryQuestion={entryQuestion}
      onEntryQuestion={setEntryQuestion} onAskEntry={askEntry}
      onNavigate={navigate} onImport={() => showImportDialog(true)} />}
    {route.name === "direction" && <DirectionPage topicId={route.topicId} tab={route.tab} directions={directions}
      directionsLoaded={directionsLoaded} hierarchy={hierarchy} papers={papers} onNavigate={navigate}
      onToggleStar={togglePaperStar}
      renderManager={(direction) => <DirectionManagerPanel direction={direction} directions={directions}
        hierarchy={hierarchy} onChanged={async () => { await refreshDirections(); await refreshPapers(); }} />}
      renderKnowledgeEditor={(direction, close) => <TopicKnowledgeEditor direction={direction}
        domains={hierarchy.domains} onChanged={async () => { await refreshDirections(); await refreshPapers(); }}
        onClose={close} />} />}
    {route.name === "questions" && <KnowledgeQuestionPage
      conversations={knowledgeConversations}
      conversation={knowledgeConversation}
      selectedConversationId={route.conversationId}
      question={entryQuestion}
      attempt={knowledgeAttempt}
      error={knowledgeQuestionError}
      actionsSlot={actionsSlot}
      onQuestion={setEntryQuestion}
      onSubmit={(event) => {
        event.preventDefault();
        if (entryQuestion.trim()) void submitKnowledgeTurn(entryQuestion.trim(), route.conversationId);
      }}
      onCancel={() => void cancelKnowledgeAttempt()}
      onNavigate={navigate}
      onNew={() => { setEntryQuestion(""); setKnowledgeAttempt(null); setKnowledgeQuestionError(null); navigate("/questions"); }} />}
    {route.name === "papers" && <PaperLibrary papers={papers} directions={directions} hierarchy={hierarchy} route={route}
      loading={papersLoading} error={papersError} onNavigate={navigate}
      onToggleStar={togglePaperStar}
      onChanged={async () => { await Promise.all([refreshPapers(), refreshDirections(), refreshReviews()]); }} />}
    {route.name === "reviews" && <ReviewCenter proposals={reviewProposals} error={reviewsError} route={route}
      papers={papers} directions={directions} actionsSlot={actionsSlot} onNavigate={navigate}
      onRefresh={async () => {
        await Promise.all([refreshReviews(), refreshPapers(), refreshDirections()]);
      }} />}
    {route.name === "settings" && <SettingsPage snapshot={settings} error={settingsError} />}
    {route.name === "not-found" && <main className="page-state"><h1>找不到这个页面</h1>
      <p className="muted">链接可能已失效，或对象已被合并、归档。</p>
      <button className="button" onClick={() => navigate("/", true)}>返回首页</button></main>}
    {route.name === "paper" && (workspaceLoading && !workspace
      ? <main className="page-state loading-state"><h1>正在载入 Paper…</h1></main>
      : workspaceError && !workspace
        ? <main className="page-state"><h1>{workspaceError}</h1><button className="button" onClick={() => navigate("/papers")}>返回论文库</button></main>
        : workspace && workspace.paper.id === route.paperId && <PaperWorkspace key={workspace.paper.id} workspace={workspace}
          directions={directions} route={route} busy={busy} progress={progress} actionsSlot={actionsSlot}
          starred={routePaper?.starred ?? workspace.paper.starred}
          onToggleStar={(starred) => void togglePaperStar(route.paperId, starred).catch(() => undefined)}
          error={workspaceError ?? discussionError} openedPdfSource={openedPdfSource} conversations={conversations}
          conversation={conversation} lineage={conversationLineage} knowledge={knowledge} question={question} onQuestion={updateQuestion}
          onAskPaper={askPaper} onRetryMessage={retryMessage} onDistillMessage={distillMessage}
          onRetryDistillation={retryDistillation}
          onCancelAttempt={cancelAttempt} evidence={evidence}
          onEvidenceIntegrityFailure={() => route.evidenceReceiptId && void refreshEvidence(route.evidenceReceiptId)}
          onReviewProposal={reviewProposal}
          onManageConversation={manageConversation} onContinueConversation={continueConversation}
          repositoryBusy={repositoryBusy} repositoryError={repositoryError}
          onAddRepository={(repositoryUrl) => repositoryCommand(`/api/papers/${encodeURIComponent(route.paperId)}/repositories`,
            "POST", { url: repositoryUrl })}
          onConfirmRepository={(associationId) => repositoryCommand(
            `/api/papers/${encodeURIComponent(route.paperId)}/repositories/${encodeURIComponent(associationId)}/confirm`, "POST")}
          onRetryRepository={(associationId) => repositoryCommand(
            `/api/papers/${encodeURIComponent(route.paperId)}/repositories/${encodeURIComponent(associationId)}/retry`, "POST")}
          onRemoveRepository={(associationId) => repositoryCommand(
            `/api/papers/${encodeURIComponent(route.paperId)}/repositories/${encodeURIComponent(associationId)}/remove`, "POST")}
          onSaveOrganization={async (organization, idempotencyKey) => {
            const response = await fetch(`/api/papers/${encodeURIComponent(route.paperId)}/organization`, {
              method: "PUT",
              headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
              body: JSON.stringify(organization),
            });
            if (!response.ok) {
              const failure = await response.json() as { code?: string };
              if (failure.code === "paper-organization-stale") {
                await Promise.all([refreshPapers(), refreshWorkspace(route.paperId)]);
                throw new Error("别名与方向已被其他人修改，已载入最新内容；请确认后重新保存。");
              }
              throw new Error(failure.code === "paper-organization-conflicted"
                ? "Paper 已在外部修改；请先到审核中心处理 reconciliation。"
                : failure.code === "paper-organization-retry-review-required"
                  ? "外部修改包含别名或方向；请先确认 reconciliation，再重新打开编辑器。"
                  : "别名与方向保存失败。");
            }
            await refreshPapers();
            await refreshWorkspace(route.paperId);
          }}
          onOrganizationChanged={async () => {
            await Promise.all([refreshPapers(), refreshWorkspace(route.paperId), refreshReviews()]);
          }}
          onRetry={retryImport} onNavigate={navigate} />)}
    </div>
    </div>
    {paletteOpen && <CommandPalette papers={papers} directions={directions} onClose={() => setPaletteOpen(false)}
      onNavigate={navigate} onImport={() => showImportDialog(true)}
      onAsk={(text) => { navigate("/questions"); void submitKnowledgeTurn(text, null); }} />}
    {directionAdminOpen && <SideSheet label="新建研究方向" title="研究方向" onClose={() => setDirectionAdminOpen(false)}>
      <DirectionAdmin hierarchy={hierarchy}
        onCreated={async () => { await Promise.all([refreshDirections(), refreshPapers()]); }}
        onOpenDirection={(topicId) => { setDirectionAdminOpen(false); navigate(directionHref(topicId)); }} />
    </SideSheet>}
    {importOpen && <ImportDialog reference={url} busy={busy} status={directImportStatus} error={error} canRetrySource={Boolean(failedSourceJobId)}
      onReference={(value) => { setUrl(value); if (failedSourceJobId) { setFailedSourceJobId(null); setError(null); } }}
      onSubmit={importPaper} onRetrySource={() => void retrySourceImport()}
      onClose={() => { showImportDialog(false); if (!failedSourceJobId) setError(null); }} />}
  </div>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
