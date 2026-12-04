import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/icons/ArrowLeft";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/icons/ArrowSquareOut";
import { ArrowUpIcon } from "@phosphor-icons/react/dist/icons/ArrowUp";
import { ChatCircleTextIcon } from "@phosphor-icons/react/dist/icons/ChatCircleText";
import { CodeIcon } from "@phosphor-icons/react/dist/icons/Code";
import { DotsSixVerticalIcon } from "@phosphor-icons/react/dist/icons/DotsSixVertical";
import { FilePdfIcon } from "@phosphor-icons/react/dist/icons/FilePdf";
import { HashIcon } from "@phosphor-icons/react/dist/icons/Hash";
import { LightbulbIcon } from "@phosphor-icons/react/dist/icons/Lightbulb";
import { PlusIcon } from "@phosphor-icons/react/dist/icons/Plus";
import { SparkleIcon } from "@phosphor-icons/react/dist/icons/Sparkle";
import { StarIcon } from "@phosphor-icons/react/dist/icons/Star";
import { TagIcon } from "@phosphor-icons/react/dist/icons/Tag";
import { BookOpenIcon } from "@phosphor-icons/react/dist/icons/BookOpen";
import { XIcon } from "@phosphor-icons/react/dist/icons/X";

import { isRetryableImportJobState, type ImportJobState } from "../domain/import-job.js";
import { isPlainClick } from "./app-shell.js";
import { directionHref, paperHref, type BrowserRoute, type PaperTab, type PaperViewState } from "./browser-navigation.js";
import { canContinueConversation, conversationListStatus, ConversationHeaderActions, filterConversationsByArchive,
  type ConversationLineage } from "./conversation-controls.js";
import { ConversationMessageBody, ConversationProposalGroup, TakeawayReviewCard,
  type TakeawayDecisionInput } from "./conversation-message.js";
import { EvidenceInspector, type EvidenceInspectorModel } from "./evidence-inspector.js";
import { relativeTime } from "./library-page.js";
import type { ConversationDetail, ConversationSummary, KnowledgeModel, OpenedPdfSource, Proposal, ResearchDirection,
  Workspace } from "./models.js";
import { PaperOrganizationEditor, type PaperOrganizationSave } from "./organization.js";
import { pdfViewerUrl } from "./pdf-viewer-url.js";
import { RepositoryPanel } from "./repository-panel.js";
import { SummaryMarkdown } from "./summary-markdown.js";

export async function requestPaperVersionCheck(paperId: string): Promise<boolean> {
  const response = await fetch(`/api/papers/${encodeURIComponent(paperId)}/check-version`, { method: "POST" });
  if (!response.ok) throw new Error("版本检查暂时不可用。");
  return Boolean((await response.json() as { proposal: unknown }).proposal);
}

const authorPreviewCount = 8;
const splitStorageKey = "scholarloom:paper:split";

function useNarrowViewport(): boolean {
  const query = "(max-width: 760px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return narrow;
}

function Link({ href, onNavigate, className, children, ...rest }: { href: string; onNavigate(href: string): void;
  className?: string; children: React.ReactNode } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick">) {
  return <a {...rest} href={href} className={className}
    onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); onNavigate(href); }}>{children}</a>;
}

export function PaperWorkspace(props: {
  workspace: Workspace;
  directions: ResearchDirection[];
  route: Extract<BrowserRoute, { name: "paper" }>;
  starred: boolean;
  actionsSlot: HTMLElement | null;
  busy: boolean;
  progress: ImportJobState | null;
  error: string | null;
  openedPdfSource: OpenedPdfSource | null;
  conversations: ConversationSummary[];
  conversation: ConversationDetail | null;
  lineage: ConversationLineage | null;
  knowledge: KnowledgeModel;
  question: string;
  onQuestion(value: string): void;
  onAskPaper(event: React.FormEvent): void;
  onRetryMessage(messageId: string): void;
  onDistillMessage(messageId: string, focus?: string): void;
  onRetryDistillation(distillationId: string): void;
  onCancelAttempt(attemptId: string): void;
  onReviewProposal(proposal: Proposal, action: "accept" | "edit-and-accept" | "reject",
    input?: TakeawayDecisionInput): void;
  onManageConversation(action: "rename" | "archive" | "restore", title?: string): void;
  onContinueConversation(): void;
  onRetry(): void;
  onNavigate(href: string, replace?: boolean): void;
  onToggleStar(starred: boolean): void;
  evidence: EvidenceInspectorModel | null;
  onEvidenceIntegrityFailure(): void;
  repositoryBusy: boolean;
  repositoryError: string | null;
  onAddRepository(url: string): void;
  onConfirmRepository(associationId: string): void;
  onRetryRepository(associationId: string): void;
  onRemoveRepository(associationId: string): void;
  onSaveOrganization(input: PaperOrganizationSave, idempotencyKey: string): Promise<void>;
  onOrganizationChanged(): Promise<void>;
}) {
  const { workspace, route } = props;
  const paper = workspace.paper;
  const narrow = useNarrowViewport();
  const [organizationOpen, setOrganizationOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [versionCheckBusy, setVersionCheckBusy] = useState(false);
  const [authorsExpanded, setAuthorsExpanded] = useState(false);
  const [activeSection, setActiveSection] = useState(0);
  const [docWidth, setDocWidth] = useState(() => {
    const stored = Number(window.localStorage.getItem(splitStorageKey));
    return Number.isFinite(stored) && stored >= 38 && stored <= 62 ? stored : 50;
  });
  const layoutRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<HTMLDivElement>(null);
  useEffect(() => { window.localStorage.setItem(splitStorageKey, String(docWidth)); }, [docWidth]);

  // Every link keeps the current tab and return target; panel state is reset unless the patch sets it.
  const view = (patch: Partial<PaperViewState>): string => paperHref(paper.id, {
    tab: route.tab, mode: route.mode, conversationId: route.conversationId, pdfOpen: false, pdfClosed: route.pdfClosed,
    page: 1, anchor: null, evidenceReceiptId: null, repositoriesOpen: false, returnTo: route.returnTo, ...patch,
  });
  const go = (patch: Partial<PaperViewState>) => props.onNavigate(view(patch));
  const discussionOpen = route.mode === "discussion";
  const pdfVisible = route.pdfOpen || (!discussionOpen && !route.pdfClosed && !narrow);
  const panel: "pdf" | "discussion" | null = pdfVisible ? "pdf" : discussionOpen ? "discussion" : null;

  const openEvidence = (page: number, anchor: string) => go({ pdfOpen: true, page, anchor });
  const togglePdf = () => {
    if (panel === "pdf") go(discussionOpen ? {} : { pdfClosed: true });
    else go({ pdfOpen: true, page: route.page, anchor: route.anchor });
  };
  const latestConversation = filterConversationsByArchive(props.conversations, false)[0] ?? null;
  const toggleDiscussion = () => {
    if (panel === "discussion") go({ mode: "reading", conversationId: null });
    else go({ mode: "discussion", conversationId: route.conversationId ?? latestConversation?.id ?? null });
  };

  const checkVersion = async () => {
    setVersionCheckBusy(true);
    try {
      const hasProposal = await requestPaperVersionCheck(paper.id);
      setNotice(hasProposal ? "检测到新的 arXiv 版本，已加入审核。" : "当前已经是最新 arXiv 版本。");
      if (hasProposal) await props.onOrganizationChanged();
    } catch {
      setNotice("版本检查暂时不可用。");
    } finally {
      setVersionCheckBusy(false);
    }
  };

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const layout = layoutRef.current;
    if (!layout) return;
    event.preventDefault();
    const bounds = layout.getBoundingClientRect();
    const move = (pointerEvent: PointerEvent) =>
      setDocWidth(Math.min(62, Math.max(38, ((pointerEvent.clientX - bounds.left) / bounds.width) * 100)));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const sections = workspace.summary?.sections ?? [];
  const scrollToSection = (index: number) => {
    const container = docRef.current;
    const target = container?.querySelector<HTMLElement>(`#summary-section-${index + 1}`);
    if (!container || !target) return;
    setActiveSection(index);
    container.scrollTo({ top: Math.max(0, target.offsetTop - 16), behavior: "smooth" });
  };
  const trackSection = () => {
    const container = docRef.current;
    if (!container || route.tab !== "summary") return;
    const threshold = container.scrollTop + 120;
    const nodes = Array.from(container.querySelectorAll<HTMLElement>("[data-summary-section]"));
    setActiveSection(nodes.reduce((selected, node, index) => node.offsetTop <= threshold ? index : selected, 0));
  };

  const primary = paper.directions.find((direction) => direction.role === "primary") ?? null;
  const secondary = paper.directions.filter((direction) => direction.role === "secondary");
  const activeConversations = props.conversations.filter((item) => item.status === "active").length;
  const repositoryLabel = workspace.repositories.length === 0 ? "未关联"
    : workspace.repositories.some((repository) => repository.associationStatus === "candidate") ? `${workspace.repositories.length} 个 · 待确认`
      : workspace.repositories.some((repository) => ["failed", "interrupted"].includes(repository.materializationStatus))
        ? `${workspace.repositories.length} 个 · 需处理`
        : workspace.repositories.every((repository) => repository.materializationStatus === "ready")
          ? `${workspace.repositories.length} 个 · 已就绪` : `${workspace.repositories.length} 个 · 处理中`;
  const readingState = workspace.summary ? { tone: "ok", label: `已完成 · ${sections.length} 节` }
    : workspace.processing?.state === "cancelled" ? { tone: "", label: "已取消" }
      : isRetryableImportJobState(workspace.processing?.state) ? { tone: "danger", label: "未完成，需要重试" }
        : { tone: "info", label: `生成中 · ${Math.round((workspace.processing?.progress ?? 0) * 100)}%` };
  const authors = authorsExpanded ? paper.authors : paper.authors.slice(0, authorPreviewCount);
  const tabLink = (tab: PaperTab, label: string, count?: number) =>
    <Link key={tab} href={view({ tab })} onNavigate={(href) => props.onNavigate(href, true)}
      aria-current={route.tab === tab ? "page" : undefined}>
      {label}{count !== undefined && count > 0 && <span className="count">{count}</span>}</Link>;

  const actions = <>
    <button type="button" className={`star-toggle${props.starred ? " on" : ""}`} aria-pressed={props.starred}
      aria-label={props.starred ? "取消星标" : "加星标"} title={props.starred ? "取消星标" : "加星标"}
      onClick={() => props.onToggleStar(!props.starred)}>
      <StarIcon size={17} weight={props.starred ? "fill" : "regular"} /></button>
    <button type="button" className={`button ghost toggle${panel === "pdf" ? " on" : ""}`} aria-pressed={panel === "pdf"}
      aria-label="原文" title="原文" onClick={togglePdf}><FilePdfIcon size={16} /><span className="desktop-label">原文</span></button>
    <button type="button" className={`button ghost toggle${panel === "discussion" ? " on" : ""}`}
      aria-pressed={panel === "discussion"} aria-label="讨论" title="讨论" onClick={toggleDiscussion}>
      <ChatCircleTextIcon size={16} /><span className="desktop-label">讨论</span></button>
  </>;

  return <div className={`paper-page${panel ? ` with-panel panel-${panel}` : ""}`} ref={layoutRef}
    style={panel && !narrow ? { gridTemplateColumns: `${docWidth}% 8px minmax(0, 1fr)` } : undefined}>
    {props.actionsSlot && createPortal(actions, props.actionsSlot)}
    <div className="paper-doc-scroll" ref={docRef} onScroll={trackSection}>
      <div className={`paper-doc${!panel && route.tab === "summary" && sections.length > 0 ? " has-toc" : ""}`}>
        <article className="paper-article">
          <header className="paper-head">
            <div className="paper-kicker">
              {paper.sourceType === "arxiv"
                ? <span className="tag mono">arXiv {paper.arxivId ?? ""}</span> : <span className="tag">公开 PDF</span>}
              {paper.sourceType === "arxiv" && <span>v{paper.version}</span>}
              <span>{paper.year}</span>
              <span className="grow" />
              <a className="text-link" href={paper.sourceUrl} target="_blank" rel="noopener noreferrer">
                打开来源<ArrowSquareOutIcon size={13} /></a>
              {paper.sourceType === "arxiv" && <button type="button" className="text-link" disabled={versionCheckBusy}
                onClick={() => void checkVersion()}>{versionCheckBusy ? "检查中…" : "检查新版本"}</button>}
            </div>
            <h1>{paper.title}</h1>
            <p className="paper-authors">{authors.join(", ")}
              {paper.authors.length > authorPreviewCount && <button type="button" className="text-link"
                onClick={() => setAuthorsExpanded((value) => !value)}>
                {authorsExpanded ? "收起" : `等 ${paper.authors.length} 人`}</button>}</p>
            <dl className="paper-props">
              <div><dt><TagIcon size={15} />别名</dt><dd>
                {paper.aliases.length === 0 ? <span className="faint">无</span>
                  : paper.aliases.map((alias) => <span key={alias.name} className={`tag${alias.preferred ? " strong" : ""}`}>{alias.name}</span>)}
                <button type="button" className="text-link" aria-label="编辑别名与方向"
                  onClick={() => setOrganizationOpen(true)}>编辑</button></dd></div>
              <div><dt><HashIcon size={15} />方向</dt><dd>
                {primary ? <Link className="tag direction" href={directionHref(primary.topicId)} onNavigate={props.onNavigate}
                  title="Primary">{primary.title}</Link> : <span className="faint">未归入方向</span>}
                {secondary.map((direction) => <Link key={direction.topicId} className="tag outline"
                  href={directionHref(direction.topicId)} onNavigate={props.onNavigate}>{direction.title}</Link>)}
                <button type="button" className="text-link" onClick={() => setOrganizationOpen(true)}>编辑</button></dd></div>
              {paper.pendingOrganizationCount > 0 && <div><dt><SparkleIcon size={15} />建议</dt><dd>
                <button type="button" className="tag warn as-button" onClick={() => setOrganizationOpen(true)}>
                  {paper.pendingOrganizationCount} 条别名与方向建议待确认</button></dd></div>}
              <div><dt><CodeIcon size={15} />代码</dt><dd>
                <span className={workspace.repositories.length ? "" : "faint"}>{repositoryLabel}</span>
                <Link className="text-link" href={view({ repositoriesOpen: true, mode: route.mode,
                  pdfOpen: route.pdfOpen, page: route.page, anchor: route.anchor })} onNavigate={props.onNavigate}>
                  {workspace.repositories.length ? "管理" : "关联仓库…"}</Link></dd></div>
              <div><dt><BookOpenIcon size={15} />精读</dt><dd>
                <span className={`state-dot ${readingState.tone}`}>{readingState.label}</span></dd></div>
            </dl>
          </header>
          {notice && <p className="notice" role="status">{notice}
            <button type="button" className="icon-button small" aria-label="关闭提示" onClick={() => setNotice(null)}><XIcon size={13} /></button></p>}
          {props.error && <p className="notice warn" role="alert">{props.error}</p>}
          <nav className="tabs" aria-label="论文内容">
            {tabLink("summary", "精读")}
            {tabLink("knowledge", "知识", props.knowledge.confirmedTakeaways.length + props.knowledge.pendingProposals.length)}
            {tabLink("discussions", "讨论", activeConversations)}
            {tabLink("versions", "版本", workspace.versions.length)}
          </nav>
          {route.tab === "summary" && <SummaryTab {...props} onOpenEvidence={openEvidence} />}
          {route.tab === "knowledge" && <KnowledgeTab {...props} conversationHref={(conversationId) =>
            view({ mode: "discussion", conversationId })} />}
          {route.tab === "discussions" && <DiscussionsTab conversations={props.conversations}
            currentId={discussionOpen ? route.conversationId : null}
            conversationHref={(conversationId) => view({ mode: "discussion", conversationId })}
            newHref={view({ mode: "discussion", conversationId: null })} onNavigate={props.onNavigate} />}
          {route.tab === "versions" && <VersionsTab versions={workspace.versions} />}
        </article>
        {!panel && route.tab === "summary" && sections.length > 0 && <aside className="paper-toc" aria-label="本页目录">
          <div className="paper-toc-title">本页目录</div>
          {sections.map((section, index) => <a key={section.key} href={`#summary-section-${index + 1}`}
            className={activeSection === index ? "active" : undefined}
            aria-current={activeSection === index ? "location" : undefined}
            onClick={(event) => { event.preventDefault(); scrollToSection(index); }}>{section.title}</a>)}
          {workspace.summary && workspace.summary.claims.length > 0 && <a href="#summary-claims"
            onClick={(event) => { event.preventDefault(); docRef.current?.querySelector("#summary-claims")?.scrollIntoView({ behavior: "smooth" }); }}>
            关键结论与证据</a>}
        </aside>}
      </div>
    </div>
    {panel && !narrow && <div className="paper-divider" role="separator" aria-label="调整正文与侧栏宽度"
      aria-orientation="vertical" aria-valuemin={38} aria-valuemax={62} aria-valuenow={Math.round(docWidth)} tabIndex={0}
      onPointerDown={startResize} onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          setDocWidth((current) => Math.min(62, Math.max(38, current + (event.key === "ArrowLeft" ? -2 : 2))));
        }
      }}><DotsSixVerticalIcon aria-hidden="true" size={15} weight="bold" /></div>}
    {panel === "pdf" && <PdfPanel {...props} discussionOpen={discussionOpen}
      onBackToDiscussion={() => go({})} onClose={() => go(discussionOpen ? { mode: "reading", conversationId: null, pdfClosed: true }
        : { pdfClosed: true })} />}
    {panel === "discussion" && <DiscussionPanel {...props} view={view} onOpenEvidence={openEvidence}
      onClose={() => go({ mode: "reading", conversationId: null })} />}
    {organizationOpen && <PaperOrganizationEditor paper={paper} directions={props.directions}
      initialMode={paper.pendingOrganizationCount > 0 ? "suggestions" : "current"}
      onClose={() => setOrganizationOpen(false)} onChanged={props.onOrganizationChanged}
      onSave={async (input, idempotencyKey) => {
        await props.onSaveOrganization(input, idempotencyKey);
        setNotice("别名与方向已保存。");
        setOrganizationOpen(false);
      }} />}
    {route.repositoriesOpen && <RepositoryPanel repositories={workspace.repositories} busy={props.repositoryBusy}
      error={props.repositoryError} onClose={() => go({ mode: route.mode, pdfOpen: route.pdfOpen, page: route.page, anchor: route.anchor })}
      onAdd={props.onAddRepository} onConfirm={props.onConfirmRepository} onRetry={props.onRetryRepository}
      onRemove={props.onRemoveRepository} />}
  </div>;
}

function SummaryTab(props: Parameters<typeof PaperWorkspace>[0] & { onOpenEvidence(page: number, anchor: string): void }) {
  const { workspace, route } = props;
  if (!workspace.summary) {
    const processing = workspace.processing;
    const retryable = isRetryableImportJobState(processing?.state);
    return <section className="card padded import-status">
      <h2>{processing?.state === "cancelled" ? "论文处理已取消" : retryable ? "论文处理未完成" : "正在生成精读"}</h2>
      {processing && <p className="muted">{processing.state} · {Math.round(processing.progress * 100)}% · 第 {processing.attempt} 次尝试</p>}
      {processing?.error && <p className="form-error">{processing.error.stage} · {processing.error.code}：{processing.error.message}</p>}
      {retryable && <button type="button" className="button primary" disabled={props.busy} onClick={() => void props.onRetry()}>
        {props.busy ? `重试中 · ${props.progress ?? "queued"}` : processing?.error?.action === "repair-data-root-permissions"
          ? "修复存储权限后重试" : "重新生成精读"}</button>}
    </section>;
  }
  const pageCount = workspace.pdf?.pageCount ?? 0;
  return <div className="paper-summary">
    {workspace.summary.sections.map((section, index) => <section key={section.key} id={`summary-section-${index + 1}`}
      data-summary-section className="summary-section">
      <h2>{section.title}</h2>
      <SummaryMarkdown markdown={section.body} pageCount={pageCount}
        onOpenEvidence={(page) => props.onOpenEvidence(page, `page:${page}`)} />
    </section>)}
    {workspace.summary.claims.length > 0 && <section id="summary-claims" className="summary-section">
      <h2>关键结论与证据</h2>
      <div className="claim-list">{workspace.summary.claims.map((claim) => <button type="button" key={claim.claim}
        className={`claim-row${route.anchor === claim.evidence.id ? " selected" : ""}`}
        onClick={() => props.onOpenEvidence(claim.evidence.page, claim.evidence.id ?? `page:${claim.evidence.page}`)}>
        <span>{claim.claim}</span>
        <small><span className="page-ref">p.{claim.evidence.page}</span>{claim.evidence.verified ? "原文已核验" : "仅定位"}</small>
      </button>)}</div>
    </section>}
  </div>;
}

function KnowledgeTab(props: Parameters<typeof PaperWorkspace>[0] & { conversationHref(conversationId: string): string }) {
  const { knowledge } = props;
  if (knowledge.pendingProposals.length === 0 && knowledge.confirmedTakeaways.length === 0) {
    return <div className="card empty-state"><p>还没有沉淀的知识。在讨论中得到有证据的回答后，可以把它保存为 Takeaway，确认后出现在这里，并进入知识问答检索。</p></div>;
  }
  return <div className="paper-knowledge">
    {knowledge.pendingProposals.length > 0 && <section>
      <div className="section-title"><h2>待确认 · {knowledge.pendingProposals.length}</h2></div>
      {knowledge.pendingProposals.map((proposal) => <TakeawayReviewCard key={proposal.id} proposal={proposal}
        onDecide={(_candidate, action, input) => void props.onReviewProposal(proposal, action, input)} />)}
    </section>}
    {knowledge.confirmedTakeaways.length > 0 && <section>
      <div className="section-title"><h2>已确认 · {knowledge.confirmedTakeaways.length}</h2></div>
      {knowledge.confirmedTakeaways.map((takeaway) => <article key={takeaway.id} className="card padded takeaway-card">
        <div className="takeaway-meta"><span className="tag ok"><LightbulbIcon size={12} />已确认</span>
          <span className="faint">修订 {takeaway.revision}</span></div>
        <p>{takeaway.claim}</p>
        <Link className="text-link" href={props.conversationHref(takeaway.source.conversationId)}
          onNavigate={props.onNavigate}>查看来源讨论 →</Link>
      </article>)}
    </section>}
  </div>;
}

function DiscussionsTab(props: { conversations: ConversationSummary[]; currentId: string | null;
  conversationHref(conversationId: string): string; newHref: string; onNavigate(href: string): void }) {
  const [showArchived, setShowArchived] = useState(false);
  const visible = filterConversationsByArchive(props.conversations, showArchived);
  const archivedCount = props.conversations.filter((item) => item.status === "archived").length;
  return <section className="paper-discussions">
    <div className="list-toolbar">
      <div className="segmented" role="group" aria-label="讨论状态">
        <button type="button" aria-pressed={!showArchived} onClick={() => setShowArchived(false)}>
          进行中 · {props.conversations.length - archivedCount}</button>
        <button type="button" aria-pressed={showArchived} onClick={() => setShowArchived(true)}>已归档 · {archivedCount}</button>
      </div>
      <span className="grow" />
      <Link className="button" href={props.newHref} onNavigate={props.onNavigate}><PlusIcon size={14} />新建讨论</Link>
    </div>
    {visible.length === 0 ? <div className="card empty-state"><p>{showArchived ? "还没有已归档的讨论。"
      : "还没有讨论。新建讨论后，第一条消息会冻结当前论文、精读与代码快照作为上下文。"}</p></div>
      : <div className="card list">{visible.map((item) =>
        <Link key={item.id} href={props.conversationHref(item.id)} onNavigate={props.onNavigate}
          className={`list-row${props.currentId === item.id ? " selected" : ""}`}>
          <span className="row-icon"><ChatCircleTextIcon size={16} /></span>
          <span className="row-main"><span className="row-title">{item.title}</span>
            <span className="row-sub">{conversationListStatus({ archived: item.status === "archived",
              legacy: item.snapshotIntegrity === "legacy", successor: item.continuedFromConversationId !== null })}</span></span>
          <span className="row-meta">{relativeTime(item.updatedAt, new Date())}</span>
        </Link>)}</div>}
  </section>;
}

const processingLabels: Record<string, string> = { ready: "已就绪", processing: "处理中", failed: "失败", pending: "等待中" };

function VersionsTab({ versions }: { versions: Workspace["versions"] }) {
  return <div className="card list">{versions.map((version) => <div key={version.id} className="list-row version-row">
    <span className={`row-icon${version.current ? " tone-info" : ""}`}><FilePdfIcon size={16} /></span>
    <span className="row-main"><span className="row-title">{version.sourceVersion}
      {version.current && <span className="tag info">当前版本</span>}</span>
      <span className="row-sub">{processingLabels[version.processingStatus] ?? version.processingStatus} ·
        {version.summary ? " 精读已生成" : " 无精读"} · {version.conversationCount} 个讨论
        {version.preparation?.materialDiff ? ` · ${version.preparation.materialDiff.changedRegions} 个变更区域` : ""}</span></span>
    <a className="text-link" href={version.sourceUrl} target="_blank" rel="noopener noreferrer">打开固定来源</a>
  </div>)}</div>;
}

function PdfPanel(props: Parameters<typeof PaperWorkspace>[0] & { discussionOpen: boolean;
  onBackToDiscussion(): void; onClose(): void }) {
  const { workspace, route } = props;
  const pdfVersionId = props.conversation?.contextSnapshot?.paperVersionId ?? workspace.paper.versionId;
  const defaultPdfUrl = pdfVersionId === workspace.paper.versionId && workspace.pdf
    ? workspace.pdf.url : `/api/paper-versions/${encodeURIComponent(pdfVersionId)}/pdf`;
  const openedPdfUrl = props.openedPdfSource?.anchor === route.anchor && props.openedPdfSource?.page === route.page
    ? props.openedPdfSource.href : defaultPdfUrl;
  const pdfSrc = pdfViewerUrl(openedPdfUrl, route.page);
  return <aside className="paper-panel pdf-panel" aria-label="原文 PDF">
    <header className="panel-head">
      {props.discussionOpen && <button type="button" className="button ghost small" onClick={props.onBackToDiscussion}>
        <ArrowLeftIcon size={14} />返回讨论</button>}
      <FilePdfIcon size={16} /><strong>原文</strong><span className="faint">p. {route.page}</span>
      <span className="grow" />
      <a className="icon-button" href={pdfSrc} target="_blank" rel="noreferrer" aria-label="新窗口打开原文" title="新窗口打开原文">
        <ArrowSquareOutIcon size={16} /></a>
      <button type="button" className="icon-button" aria-label="关闭原文" onClick={props.onClose}><XIcon size={16} /></button>
    </header>
    <iframe key={pdfSrc} title="原始 PDF" src={pdfSrc} data-viewer-engine="native" />
  </aside>;
}

function DiscussionPanel(props: Parameters<typeof PaperWorkspace>[0] & {
  view(patch: Partial<PaperViewState>): string;
  onOpenEvidence(page: number, anchor: string): void;
  onClose(): void;
}) {
  const { workspace, route, conversation } = props;
  const timelineRef = useRef<HTMLDivElement>(null);
  const messageCount = conversation?.messages.length ?? 0;
  useEffect(() => {
    const timeline = timelineRef.current;
    if (timeline) timeline.scrollTop = timeline.scrollHeight;
  }, [conversation?.conversation.id, messageCount]);
  const running = conversation?.messages.some((message) => message.attempts.some((attempt) => attempt.state === "running")) ?? false;
  const proposals = props.knowledge.pendingProposals.filter((proposal) =>
    proposal.source.conversationId === conversation?.conversation.id);
  const pdfPageCount = conversation?.contextSnapshot?.pageCount ?? workspace.pdf?.pageCount ?? 0;
  const legacy = conversation?.conversation.snapshotIntegrity === "legacy";
  const archived = conversation?.conversation.status === "archived";
  const canCompose = !conversation || (!archived && !legacy);
  const loading = Boolean(route.conversationId) && conversation?.conversation.id !== route.conversationId;
  return <aside className="paper-panel discussion-panel" aria-label="论文讨论">
    <header className="panel-head">
      <ChatCircleTextIcon size={16} />
      <strong className="panel-title">{route.conversationId ? conversation?.conversation.title ?? "讨论" : "新讨论"}</strong>
      {legacy && <span className="tag">只读</span>}{archived && <span className="tag">已归档</span>}
      <span className="grow" />
      <Link className="icon-button" href={props.view({ mode: "discussion", conversationId: null })} onNavigate={props.onNavigate}
        aria-label="新建讨论" title="新建讨论"><PlusIcon size={16} /></Link>
      <Link className="icon-button" href={props.view({ tab: "discussions" })} onNavigate={props.onNavigate}
        aria-label="全部讨论" title="全部讨论"><ChatCircleTextIcon size={16} /></Link>
      <button type="button" className="icon-button" aria-label="关闭讨论" onClick={props.onClose}><XIcon size={16} /></button>
    </header>
    {conversation && !loading && <div className="discussion-context">
      <ConversationHeaderActions repositorySnapshotCount={conversation.contextSnapshot?.repositorySnapshots.length ?? 0}
        isSuccessor={conversation.conversation.continuedFromConversationId !== null} archived={archived} legacy={legacy}
        canContinue={canContinueConversation({ archived, legacy, messageCount })} lineage={props.lineage}
        conversationHref={(conversationId) => props.view({ mode: "discussion", conversationId })}
        onNavigate={props.onNavigate} onContinue={() => void props.onContinueConversation()}
        onRename={() => { const title = window.prompt("讨论标题", conversation.conversation.title);
          if (title) void props.onManageConversation("rename", title); }}
        onToggleArchive={() => void props.onManageConversation(archived ? "restore" : "archive")} />
      {conversation.contextSnapshot && conversation.contextSnapshot.paperVersionId !== workspace.paper.versionId &&
        <p className="notice warn" role="status">此讨论基于旧版本；当前论文已更新到 v{workspace.paper.version}。
          <button type="button" className="text-link" onClick={() => void props.onContinueConversation()}>基于当前版本继续</button></p>}
    </div>}
    <div className="discussion-timeline" ref={timelineRef}>
      {!route.conversationId && <div className="discussion-intro">
        <p>就这篇论文提问。第一条消息发送时，会冻结当前论文版本、精读、提取结果与代码快照，之后论文更新也不会改变这次讨论的证据。</p></div>}
      {loading && <p className="faint">正在载入讨论…</p>}
      {!loading && conversation?.messages.map((message) => <DiscussionMessage key={message.id} {...props}
        message={message} proposals={proposals.filter((proposal) => proposal.source.messageId === message.id)}
        pageCount={pdfPageCount} />)}
    </div>
    {canCompose && <form className="discussion-composer" onSubmit={props.onAskPaper}>
      <textarea aria-label="Paper question" value={props.question} disabled={running} rows={2}
        onChange={(event) => props.onQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder="就论文、精读或固定代码快照提问…" />
      <div className="composer-foot"><span className="faint"><kbd>⌘</kbd><kbd>↵</kbd> 发送</span>
        <button className="button primary small" disabled={running || !props.question.trim()}>
          <ArrowUpIcon size={14} />{running ? "处理中" : "发送"}</button></div>
    </form>}
    {route.evidenceReceiptId && props.evidence && <EvidenceInspector evidence={props.evidence}
      onIntegrityFailure={props.onEvidenceIntegrityFailure}
      onClose={() => props.onNavigate(props.view({ mode: "discussion", conversationId: route.conversationId }))} />}
  </aside>;
}

type DiscussionMessageModel = ConversationDetail["messages"][number];

function DiscussionMessage(props: Parameters<typeof PaperWorkspace>[0] & {
  view(patch: Partial<PaperViewState>): string;
  onOpenEvidence(page: number, anchor: string): void;
  message: DiscussionMessageModel;
  proposals: KnowledgeModel["pendingProposals"];
  pageCount: number;
}) {
  const { message, conversation, route } = props;
  const latestDistillation = message.distillations?.at(-1);
  const eligibleForExplicitSave = conversation?.capabilities?.takeawayDistillation === true && message.role === "assistant" &&
    ["answered", "partially_answered"].includes(message.groundingStatus ?? "") && message.citations.length > 0;
  const openInlineEvidence = (page: number) => props.onOpenEvidence(page, conversation?.contextSnapshot
    ? `evidence:${conversation.contextSnapshot.paperVersionId}:page:${page}:source` : `page:${page}`);
  return <article className={`message ${message.role}`}>
    {message.role === "assistant" && <b className="message-author">ScholarLoom</b>}
    <ConversationMessageBody role={message.role} content={message.content} pageCount={props.pageCount}
      onOpenEvidence={openInlineEvidence} />
    {message.citations.length > 0 && <div className="citation-list">{message.citations.map((citation, index) => {
      const locator = citation.locator;
      if (citation.id && citation.evidenceKind) {
        const receiptHref = props.view({ mode: "discussion", conversationId: route.conversationId, evidenceReceiptId: citation.id });
        return <Link key={citation.id} className={`citation receipt ${citation.evidenceKind}`} href={receiptHref}
          onNavigate={props.onNavigate}>
          {citation.evidenceKind === "visual" ? `图像 · p.${String(citation.page ?? citation.locator.page ?? "?")}`
            : `${citation.evidenceKind.toUpperCase()} · ${citation.quote?.slice(0, 48) ?? ""}`}</Link>;
      }
      const label = locator.type === "pdf" ? `PDF · p.${String(locator.page)}`
        : locator.type === "code" ? `${String(locator.path)} · ${String(locator.commitSha).slice(0, 8)}`
          : locator.type === "summary" ? `精读 · ${String(locator.sectionKey)}` : "历史消息";
      if (locator.type === "pdf") return <button type="button" key={`${message.id}-${index}`} className="citation"
        onClick={() => props.onOpenEvidence(Number(locator.page), String(locator.evidenceAnchorId))}>{label}</button>;
      return <details key={`${message.id}-${index}`} className="citation-detail"><summary className="citation">{label}</summary>
        <code>{locator.type === "code" ? `${String(locator.commitSha)} · ${String(locator.path)}:${String(locator.startLine)}-${String(locator.endLine)}`
          : JSON.stringify(locator)}</code></details>;
    })}</div>}
    <ConversationProposalGroup proposals={props.proposals}
      onDecide={(proposal, action, input) => {
        const source = props.proposals.find((candidate) => candidate.id === proposal.id);
        if (source) void props.onReviewProposal(source, action, input);
      }} />
    {message.role === "assistant" && (conversation?.capabilities?.takeawayDistillation || latestDistillation) &&
      <div className={`message-actions distillation-state ${latestDistillation?.state ?? "idle"}`}>
        {latestDistillation && <span className="faint">{latestDistillation.state === "queued" || latestDistillation.state === "running"
          ? "正在判断是否值得沉淀…" : latestDistillation.outcome === "candidate" ? "已生成 1 个 Takeaway 提议"
            : latestDistillation.outcome === "no-proposal" ? `未建议沉淀 · ${distillationReasonLabel(latestDistillation.reasonCode)}`
              : `沉淀判断 ${latestDistillation.state}`}</span>}
        {latestDistillation?.reasonCode === "multiple-claims" && <button type="button" className="text-link" onClick={() => {
          const focus = window.prompt("选择一个要提炼的结论方向");
          if (focus) void props.onDistillMessage(message.id, focus);
        }}>选择一个方向</button>}
        {eligibleForExplicitSave && latestDistillation?.reasonCode !== "multiple-claims" &&
          <button type="button" className="text-link" onClick={() => void props.onDistillMessage(message.id)}>
            <SparkleIcon size={13} />保存为 Takeaway…</button>}
        {latestDistillation && ["failed", "timed_out", "interrupted"].includes(latestDistillation.state) &&
          <button type="button" className="text-link" onClick={() => void props.onRetryDistillation(latestDistillation.id)}>重试判断</button>}
      </div>}
    {message.attempts.slice(-1).map((attempt) => <div key={attempt.id} className={`attempt ${attempt.state}`}>
      <span>{attempt.state === "queued" ? "排队中" : attempt.state === "running" ? "Codex 正在回答…"
        : attempt.state === "interrupted" ? "服务中断，回答未完成" : attempt.state === "succeeded"
          ? `${formatReceiptCounts(attempt.receiptCounts)} · ${formatUsage(attempt.usage)}`
          : `${attempt.state} · ${attempt.error?.code ?? "未保存回答"}`}</span>
      {attempt.runnerKind === "legacy_one_shot" && <small>旧版单次回答</small>}
      {attempt.activities && attempt.activities.length > 0 && <details className="activity-timeline">
        <summary>Agent 过程 · {attempt.activities.length}</summary>
        <ol>{attempt.activities.map((activity, index) => <li key={`${activity.type}-${index}`}><b>{activity.type}</b> {activity.text}</li>)}</ol>
      </details>}
      {(attempt.state === "queued" || attempt.state === "running") && attempt.runnerKind === "agentic_evidence" &&
        <button type="button" className="text-link" onClick={() => void props.onCancelAttempt(attempt.id)}>停止</button>}
      {["failed", "interrupted", "timed_out", "canceled"].includes(attempt.state) &&
        <button type="button" className="text-link" onClick={() => void props.onRetryMessage(message.id)}>重试</button>}
    </div>)}
  </article>;
}

export function formatUsage(usage: ConversationDetail["messages"][number]["attempts"][number]["usage"]): string {
  if (!usage || usage.status === "unavailable") return "tokens unavailable";
  const tokens = usage.totalTokens === null ? "tokens unavailable" : `${(usage.totalTokens / 1000).toFixed(1)}k tokens`;
  const elapsed = usage.elapsedMs === null ? "" : ` · ${Math.max(1, Math.round(usage.elapsedMs / 1000))}秒`;
  return `${tokens}${elapsed}`;
}

export function formatReceiptCounts(counts: (Record<string, number> & { total: number }) | undefined): string {
  if (!counts) return "证据 0";
  const parts = [`证据 ${counts.total}`];
  for (const [kind, label] of [["pdf", "PDF"], ["code", "代码"], ["summary", "精读"], ["library", "知识库"], ["visual", "图像"]] as const) {
    if (counts[kind]) parts.push(`${label} ${counts[kind]}`);
  }
  return parts.join(" · ");
}

export function distillationReasonLabel(reason: string | null): string {
  return ({ "not-durable": "不属于长期知识", duplicate: "可能重复", "insufficient-evidence": "证据不足",
    "multiple-claims": "包含多个结论" } as Record<string, string>)[reason ?? ""] ?? "未达到门槛";
}
