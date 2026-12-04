import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/icons/ArrowRight";
import { GitBranchIcon } from "@phosphor-icons/react/dist/icons/GitBranch";
import { HashIcon } from "@phosphor-icons/react/dist/icons/Hash";
import { MagicWandIcon } from "@phosphor-icons/react/dist/icons/MagicWand";
import { SparkleIcon } from "@phosphor-icons/react/dist/icons/Sparkle";
import { TagIcon } from "@phosphor-icons/react/dist/icons/Tag";
import { TrayIcon } from "@phosphor-icons/react/dist/icons/Tray";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/icons/WarningCircle";
import { XIcon } from "@phosphor-icons/react/dist/icons/X";

import { isPlainClick, SideSheet } from "./app-shell.js";
import { paperHref, reviewsHref, type ReviewKind, type ReviewViewState } from "./browser-navigation.js";
import { createBrowserRequestId } from "./browser-request-id.js";
import { TakeawayReviewCard, type TakeawayDecisionInput } from "./conversation-message.js";
import { paperDisplayName } from "./library-page.js";
import type { OrganizationQueueItem, OrganizationQueueModel, Paper, ResearchDirection, ReviewProposal, TaxonomyModel,
  TaxonomyProposal } from "./models.js";
import { isLightweightOrganizationProposal, OrganizationAutomationPanel, OrganizationBatchTray, PaperOrganizationSuggestions,
  safeOrganizationProposalIds, TaxonomyBootstrapPanel, TaxonomyCandidateCard } from "./organization.js";

type InboxItem = {
  id: string;
  kind: Exclude<ReviewKind, "all">;
  tone: "organization" | "takeaway" | "version" | "danger" | "other";
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  paperId: string | null;
  proposal?: ReviewProposal;
  organization?: OrganizationQueueItem;
  candidate?: TaxonomyProposal;
};

const kindLabels: Record<ReviewKind, string> = { all: "全部", organization: "整理", knowledge: "知识", version: "版本", other: "其他" };
const sectionLabels = { alias: "别名", primary: "Primary", secondary: "Secondary" } as const;

function organizationItems(queue: OrganizationQueueItem[]): InboxItem[] {
  return queue.map((item) => {
    const pending = (Object.keys(sectionLabels) as Array<keyof typeof sectionLabels>)
      .filter((section) => item.sections[section]?.reviewStatus === "pending").map((section) => sectionLabels[section]);
    return {
      // A failed analysis without suggestions needs a retry; blocked or stale suggestions are still ordinary review.
      id: item.paper.id, kind: "organization", tone: item.attention && pending.length === 0 ? "danger" : "organization",
      icon: item.attention && pending.length === 0 ? <WarningCircleIcon size={16} /> : <TagIcon size={16} />,
      title: item.paper.preferredAlias ?? item.paper.title,
      subtitle: item.attention && pending.length === 0 ? "整理分析未完成，需要重试" : `整理建议 · ${pending.join(" · ")}`,
      paperId: item.paper.id, organization: item,
    };
  });
}

function proposalItem(proposal: ReviewProposal, paperName: string | null): InboxItem {
  if (proposal.proposalType === "takeaway") return { id: proposal.id, kind: "knowledge", tone: "takeaway",
    icon: <SparkleIcon size={16} />, title: paperName ?? "Takeaway 提议",
    subtitle: `Takeaway 提议 · ${proposal.payload.title ?? proposal.payload.claim ?? ""}`, paperId: proposal.paperId, proposal };
  if (proposal.proposalType === "paper-version-update") return { id: proposal.id, kind: "version", tone: "version",
    icon: <GitBranchIcon size={16} />, title: paperName ?? "论文新版本",
    subtitle: proposal.payload.sourceType === "direct-pdf" ? "检测到新的 PDF 内容版本"
      : `版本更新 · arXiv v${String(proposal.payload.candidateVersion ?? proposal.payload.latestVersion)} 可用`,
    paperId: proposal.paperId, proposal };
  return { id: proposal.id, kind: "other", tone: "other", icon: <WarningCircleIcon size={16} />,
    title: paperName ?? String(proposal.payload.targetPath ?? "需要你的判断"),
    subtitle: proposal.proposalType === "reconciliation" ? "外部修改待确认" : proposal.proposalType,
    paperId: proposal.paperId, proposal };
}

function useOrganizationInbox() {
  const [queue, setQueue] = useState<OrganizationQueueItem[]>([]);
  const [candidates, setCandidates] = useState<TaxonomyProposal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    try {
      const [pending, attention, taxonomy] = await Promise.all([
        fetch("/api/paper-organization/queue?view=pending"),
        fetch("/api/paper-organization/queue?view=attention"),
        fetch("/api/paper-taxonomy/bootstrap"),
      ]);
      if (!pending.ok || !attention.ok) throw new Error("整理建议暂时不可用。");
      const merged = new Map<string, OrganizationQueueItem>();
      for (const response of [attention, pending]) {
        for (const item of (await response.json() as OrganizationQueueModel).items) merged.set(item.paper.id, item);
      }
      setQueue([...merged.values()].toSorted((left, right) => Number(right.attention) - Number(left.attention) ||
        right.latestSequence - left.latestSequence));
      if (taxonomy.ok) setCandidates((await taxonomy.json() as TaxonomyModel).proposals
        .filter((proposal) => proposal.reviewStatus === "pending"));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "整理建议暂时不可用。");
    }
  };
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 10_000);
    return () => window.clearInterval(timer);
  }, []);
  return { queue, candidates, error, load };
}

export function ReviewCenter(props: {
  proposals: ReviewProposal[];
  error: string | null;
  route: ReviewViewState;
  papers: Paper[];
  directions: ResearchDirection[];
  actionsSlot: HTMLElement | null;
  onNavigate(href: string, replace?: boolean): void;
  onRefresh(): Promise<void>;
}) {
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [batchPaperIds, setBatchPaperIds] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<"taxonomy" | "automation" | null>(null);
  const organization = useOrganizationInbox();
  const lastIndex = useRef(0);
  const refreshAll = async () => { await Promise.all([props.onRefresh(), organization.load()]); };
  const paperNames = new Map(props.papers.map((paper) => [paper.id, paperDisplayName(paper)]));
  const pending = props.proposals.filter((proposal) => proposal.reviewStatus === "pending" &&
    !proposal.archivedAt && !isLightweightOrganizationProposal(proposal))
    .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt));
  const allItems: InboxItem[] = [
    ...organization.candidates.map((candidate): InboxItem => ({ id: candidate.id, kind: "organization", tone: "organization",
      icon: <HashIcon size={16} />, title: candidate.suggested.title,
      subtitle: `新研究方向候选 · ${candidate.representativePaperIds.length} 篇代表论文`, paperId: null, candidate })),
    ...organizationItems(organization.queue),
    ...pending.map((proposal) => proposalItem(proposal, proposal.paperId ? paperNames.get(proposal.paperId) ?? null : null)),
  ];
  const counts = Object.fromEntries((Object.keys(kindLabels) as ReviewKind[]).map((kind) =>
    [kind, kind === "all" ? allItems.length : allItems.filter((item) => item.kind === kind).length])) as Record<ReviewKind, number>;
  const items = props.route.kind === "all" ? allItems : allItems.filter((item) => item.kind === props.route.kind);
  const foundIndex = items.findIndex((item) => item.id === props.route.item);
  if (foundIndex >= 0) lastIndex.current = foundIndex;
  const selected = foundIndex >= 0 ? items[foundIndex]! : items[Math.min(lastIndex.current, items.length - 1)] ?? null;
  const select = (item: InboxItem) => props.onNavigate(reviewsHref({ kind: props.route.kind, item: item.id }), true);
  const itemsKey = items.map((item) => item.id).join("|");
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input,textarea,select,[contenteditable=true],[role=dialog]") ||
        event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== "j" && event.key !== "k") return;
      const index = selected ? items.findIndex((item) => item.id === selected.id) : -1;
      const next = items[Math.max(0, Math.min(items.length - 1, index + (event.key === "j" ? 1 : -1)))];
      if (next) { event.preventDefault(); select(next); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [itemsKey, selected?.id, props.route.kind]);
  useEffect(() => {
    document.querySelector(".inbox-item[aria-current=\"true\"]")?.scrollIntoView({ block: "nearest" });
  }, [selected?.id]);
  const batchProposalIds = safeOrganizationProposalIds(organization.queue.filter((item) => batchPaperIds.has(item.paper.id)));
  const organizationVisible = items.filter((item) => item.organization);

  const openCandidate = async (proposal: ReviewProposal) => {
    const response = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/open-source`, { method: "POST" });
    if (!response.ok) { setActionError("无法打开候选 PDF，请稍后重试。"); return; }
    const source = await response.json() as { kind?: string; url?: string; pdfUrl?: string };
    const href = source.url ?? source.pdfUrl;
    if (!href) { setActionError("候选来源不可用。"); return; }
    window.open(href, "_blank", "noopener,noreferrer");
    setOpened((current) => new Set(current).add(proposal.id));
    setActionError(null);
  };
  const prepareCandidate = async (proposal: ReviewProposal) => {
    setBusy(proposal.id);
    const response = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/prepare`, { method: "POST",
      headers: { "idempotency-key": `web-version-prepare-${proposal.id}` } });
    if (!response.ok) {
      const failure = await response.json() as { code?: string };
      setActionError(failure.code === "paper-version-update-in-progress" ? "这篇 Paper 已有版本正在准备。"
        : "无法准备候选版本，请稍后重试。");
    } else { setActionError(null); await props.onRefresh(); }
    setBusy(null);
  };
  const retrySemanticDiff = async (proposal: ReviewProposal) => {
    setBusy(proposal.id);
    const response = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/diff/retry`, { method: "POST",
      headers: { "idempotency-key": `web-version-diff-${proposal.id}-${createBrowserRequestId()}` } });
    if (!response.ok) setActionError("语义摘要重试失败；material diff 仍可用于审核。");
    else { setActionError(null); await props.onRefresh(); }
    setBusy(null);
  };
  const acceptCandidate = async (proposal: ReviewProposal) => {
    setBusy(proposal.id);
    const response = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/decisions`, { method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": `web-version-${proposal.id}` }, body: JSON.stringify({ action: "accept" }) });
    if (!response.ok) { const failure = await response.json() as { code?: string };
      setActionError(failure.code === "paper-version-diff-not-ready" ? "版本对比尚未准备完成。" : "候选版本已变化，无法采用。");
      setBusy(null); return; }
    setActionError(null);
    await props.onRefresh();
    setBusy(null);
  };
  const rejectCandidate = async (proposal: ReviewProposal) => {
    setBusy(proposal.id);
    const response = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/decisions`, { method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": `web-version-reject-${proposal.id}` },
      body: JSON.stringify({ action: "reject" }) });
    if (!response.ok) setActionError("无法忽略该版本；Proposal 可能已变化。");
    else { setActionError(null); await props.onRefresh(); }
    setBusy(null);
  };
  const decideTakeaway = async (proposal: ReviewProposal, action: "accept" | "edit-and-accept" | "reject",
    input: TakeawayDecisionInput = {}) => {
    const response = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/decisions`, { method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
      body: JSON.stringify({ action, ...input }) });
    if (!response.ok) {
      const failure = await response.json() as { code?: string };
      setActionError(failure.code === "full-evidence-review-required" ? "这些编辑会改变证据判断；请勾选已重新检查完整证据。"
        : failure.code === "duplicate-acknowledgement-required" ? "请先比较并确认可能重复的 Takeaway。"
          : "Proposal 已变化，或固定来源尚未完成核验。");
      return;
    }
    setActionError(null);
    await props.onRefresh();
  };
  const decideReconciliation = async (proposal: ReviewProposal, action: "accept" | "reject") => {
    const response = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/decisions`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
      body: JSON.stringify({ action }),
    });
    if (!response.ok) {
      const failure = await response.json() as { code?: string };
      setActionError(failure.code === "reconciliation-target-changed"
        ? "Markdown 在审核期间再次变化，请重新检查。"
        : "该 Markdown 目前无法安全激活，请先修复格式或引用。");
      return;
    }
    setActionError(action === "reject"
      ? "已拒绝外部版本；恢复原文件后 Catalog 才能解除阻塞。"
      : null);
    await props.onRefresh();
  };
  const actions = <>
    <button type="button" className="button ghost" onClick={() => setSheet("taxonomy")}><HashIcon size={15} />方向策展</button>
    <button type="button" className="button ghost" onClick={() => setSheet("automation")}><MagicWandIcon size={15} />自动确认</button>
  </>;
  return <div className="inbox-page">
    {props.actionsSlot && createPortal(actions, props.actionsSlot)}
    <section className="inbox-list" aria-label="审核事项">
      <div className="inbox-filters" role="group" aria-label="审核类型">
        {(Object.keys(kindLabels) as ReviewKind[]).filter((kind) => kind === "all" || counts[kind] > 0 || props.route.kind === kind)
          .map((kind) => <button key={kind} type="button" className={`chip${props.route.kind === kind ? " on" : ""}`}
            aria-pressed={props.route.kind === kind}
            onClick={() => props.onNavigate(reviewsHref({ kind, item: null }), true)}>{kindLabels[kind]} {counts[kind]}</button>)}
      </div>
      {organizationVisible.length > 0 && props.route.kind === "organization" && <label className="inbox-select-all">
        <input type="checkbox" checked={organizationVisible.every((item) => batchPaperIds.has(item.id))}
          onChange={(event) => setBatchPaperIds(event.target.checked ? new Set(organizationVisible.map((item) => item.id)) : new Set())} />
        选择全部整理建议</label>}
      {(props.error || organization.error) && <p className="notice warn">{props.error ?? organization.error}</p>}
      <div className="inbox-items">
        {items.length === 0 && <div className="empty-state compact"><p>{props.route.kind === "all"
          ? "当前没有待审核事项。" : `没有待审核的${kindLabels[props.route.kind]}事项。`}</p></div>}
        {items.map((item) => <div key={item.id} className={`inbox-item${selected?.id === item.id ? " selected" : ""}`}
          aria-current={selected?.id === item.id ? "true" : undefined}>
          {item.organization && <input type="checkbox" aria-label={`批量选择：${item.title}`}
            checked={batchPaperIds.has(item.id)} onChange={(event) => setBatchPaperIds((current) => {
              const next = new Set(current);
              if (event.target.checked) next.add(item.id); else next.delete(item.id);
              return next;
            })} />}
          <a href={reviewsHref({ kind: props.route.kind, item: item.id })} onClick={(event) => {
            if (!isPlainClick(event)) return;
            event.preventDefault();
            select(item);
          }}>
            <span className={`row-icon tone-${item.tone}`}>{item.icon}</span>
            <span className="row-main"><span className="row-title">{item.title}</span>
              <span className="row-sub">{item.subtitle}</span></span>
          </a>
        </div>)}
      </div>
      {batchPaperIds.size > 0 && <div className="inbox-batch">
        <span>已选 {batchPaperIds.size} 篇 · {batchProposalIds.length} 条可批量处理</span>
        <button type="button" className="icon-button small" aria-label="清除选择" onClick={() => setBatchPaperIds(new Set())}>
          <XIcon size={13} /></button>
        {batchProposalIds.length > 0 && <OrganizationBatchTray key={batchProposalIds.join("|")} proposalIds={batchProposalIds}
          onDone={async () => { setBatchPaperIds(new Set()); await refreshAll(); }} />}
      </div>}
      <p className="inbox-keys"><kbd>J</kbd><kbd>K</kbd> 上下切换</p>
    </section>
    <section className="inbox-detail" aria-label="审核详情">
      {actionError && <p className="notice warn" role="alert">{actionError}</p>}
      {!selected ? <div className="inbox-empty"><TrayIcon size={28} /><p>没有需要你判断的事项。</p></div>
        : <InboxDetail key={selected.id} item={selected} directions={props.directions} papers={props.papers}
          returnTo={reviewsHref({ kind: props.route.kind, item: selected.id })} onNavigate={props.onNavigate}
          onChanged={refreshAll} busy={busy} opened={opened}
          actions={{ openCandidate, prepareCandidate, retrySemanticDiff, acceptCandidate, rejectCandidate, decideTakeaway,
            decideReconciliation }} />}
    </section>
    {sheet && <SideSheet wide bodyClassName="organization-sheet" onClose={() => setSheet(null)}
      label={sheet === "taxonomy" ? "方向策展与历史论文回填" : "整理建议自动确认"}
      title={sheet === "taxonomy" ? "方向策展与历史论文回填" : "整理建议自动确认"}>
      {sheet === "taxonomy" ? <TaxonomyBootstrapPanel directionCount={props.directions.length} onChanged={refreshAll}
        onNavigate={(href) => { setSheet(null); props.onNavigate(href); }} />
        : <OrganizationAutomationPanel directions={props.directions} onChanged={organization.load} />}
    </SideSheet>}
  </div>;
}

type ProposalActions = {
  openCandidate(proposal: ReviewProposal): Promise<void>;
  prepareCandidate(proposal: ReviewProposal): Promise<void>;
  retrySemanticDiff(proposal: ReviewProposal): Promise<void>;
  acceptCandidate(proposal: ReviewProposal): Promise<void>;
  rejectCandidate(proposal: ReviewProposal): Promise<void>;
  decideTakeaway(proposal: ReviewProposal, action: "accept" | "edit-and-accept" | "reject", input?: TakeawayDecisionInput): Promise<void>;
  decideReconciliation(proposal: ReviewProposal, action: "accept" | "reject"): Promise<void>;
};

function InboxDetail(props: {
  item: InboxItem;
  directions: ResearchDirection[];
  papers: Paper[];
  returnTo: string;
  busy: string | null;
  opened: Set<string>;
  actions: ProposalActions;
  onNavigate(href: string): void;
  onChanged(): Promise<void>;
}) {
  const { item } = props;
  const paper = item.paperId ? props.papers.find((candidate) => candidate.id === item.paperId) ?? null : null;
  const paperLink = item.paperId ? paperHref(item.paperId, { pdfOpen: false, page: 1, anchor: null, returnTo: props.returnTo }) : null;
  const kindLabel = item.candidate ? "方向候选" : item.organization ? "整理建议" : item.kind === "knowledge" ? "Takeaway 提议"
    : item.kind === "version" ? "版本更新" : "需要确认";
  return <article className="inbox-detail-body">
    <span className={`tag tone-${item.tone}`}>{item.icon}{kindLabel}</span>
    <h1>{paper?.title ?? item.organization?.paper.title ?? item.title}</h1>
    {(paper || item.organization) && <p className="muted inbox-paper-meta">
      {(paper?.authors ?? item.organization!.paper.authors).slice(0, 3).join(", ")}
      {(paper?.authors ?? item.organization!.paper.authors).length > 3 ? " 等" : ""} · {paper?.year ?? item.organization!.paper.year}
      {paperLink && <> · <a className="text-link" href={paperLink} onClick={(event) => {
        if (!isPlainClick(event)) return; event.preventDefault(); props.onNavigate(paperLink);
      }}>打开论文<ArrowRightIcon size={12} /></a></>}</p>}
    {item.organization && <OrganizationContext item={item.organization} />}
    {item.organization && <PaperOrganizationSuggestions paper={{ id: item.organization.paper.id }}
      directions={props.directions} onChanged={props.onChanged} />}
    {item.candidate && <TaxonomyCandidateCard proposal={item.candidate} onChanged={props.onChanged} />}
    {item.proposal && <ProposalDetail proposal={item.proposal} busy={props.busy} opened={props.opened} actions={props.actions} />}
  </article>;
}

function OrganizationContext({ item }: { item: OrganizationQueueItem }) {
  const primary = item.paper.directions.find((direction) => direction.role === "primary");
  return <dl className="paper-props compact">
    <div><dt>当前别名</dt><dd>{item.paper.aliases.length ? item.paper.aliases.map((alias) =>
      <span key={alias.name} className={`tag${alias.preferred ? " strong" : ""}`}>{alias.name}</span>) : <span className="faint">无</span>}</dd></div>
    <div><dt>当前方向</dt><dd>{primary ? <span className="tag direction">{primary.title}</span> : <span className="faint">未归入方向</span>}
      {item.paper.directions.filter((direction) => direction.role === "secondary").map((direction) =>
        <span key={direction.topicId} className="tag outline">{direction.title}</span>)}</dd></div>
  </dl>;
}

function ProposalDetail({ proposal, busy, opened, actions }: { proposal: ReviewProposal; busy: string | null;
  opened: Set<string>; actions: ProposalActions }) {
  return <div className="proposal-detail">
    {proposal.proposalType === "paper-version-update" && proposal.payload.sourceType === "arxiv" && <>
      <p>当前 v{String(proposal.payload.currentVersion)} · 已固定候选 v{String(proposal.payload.candidateVersion ?? proposal.payload.latestVersion)}
        {proposal.preparation?.status === "ready" ? " · 对比已准备" : " · 尚未替换当前版本"}</p>
      {proposal.preparation?.status === "processing" && <p className="notice">正在下载、提取并生成版本对比…</p>}
      {proposal.preparation?.status === "failed" && <p className="notice warn">候选准备失败，可以安全重试；当前版本未改变。</p>}
      {proposal.preparation?.materialDiff && <VersionDiffSummary diff={proposal.preparation.materialDiff}
        semanticDiff={proposal.preparation.semanticDiff} semanticError={proposal.preparation.semanticError}
        retrying={busy === proposal.id} onRetry={() => void actions.retrySemanticDiff(proposal)} />}
      <div className="detail-actions">
        <button type="button" className="button" disabled={busy === proposal.id} onClick={() => void actions.openCandidate(proposal)}>在 arXiv 查看候选</button>
        {proposal.preparation?.status !== "ready" && proposal.preparation?.status !== "processing" &&
          <button type="button" className="button" disabled={busy === proposal.id} onClick={() => void actions.prepareCandidate(proposal)}>准备并比较</button>}
        <span className="grow" />
        <button type="button" className="button" disabled={busy === proposal.id} onClick={() => void actions.rejectCandidate(proposal)}>忽略此版本</button>
        {proposal.preparation?.status === "ready" && <button type="button" className="button primary" disabled={busy === proposal.id}
          onClick={() => void actions.acceptCandidate(proposal)}>采用 v{String(proposal.payload.candidateVersion)}</button>}
      </div>
    </>}
    {proposal.proposalType === "paper-version-update" && proposal.payload.sourceType === "direct-pdf" && <>
      <p>检测到同一来源的 PDF 内容已变化。先打开候选 PDF 检查，再决定是否采用。</p>
      <div className="detail-actions">
        <button type="button" className="button" onClick={() => void actions.openCandidate(proposal)}>打开候选 PDF</button>
        <span className="grow" />
        <button type="button" className="button" onClick={() => void actions.rejectCandidate(proposal)}>忽略此版本</button>
        <button type="button" className="button primary" disabled={!opened.has(proposal.id)}
          onClick={() => void actions.acceptCandidate(proposal)}>确认采用此版本</button>
      </div>
    </>}
    {proposal.proposalType === "takeaway" && <TakeawayReviewCard proposal={{
      ...proposal.payload, id: proposal.id, claim: proposal.payload.claim ?? "", legacySource: Boolean(proposal.legacySource),
      ...(proposal.liveDuplicateIds ? { liveDuplicateIds: proposal.liveDuplicateIds } : {}),
      ...(proposal.duplicateAcknowledgementRequired !== undefined
        ? { duplicateAcknowledgementRequired: proposal.duplicateAcknowledgementRequired } : {}),
      ...(proposal.sourceConversationHref !== undefined ? { sourceConversationHref: proposal.sourceConversationHref } : {}),
      ...(proposal.distillationState !== undefined ? { distillationState: proposal.distillationState } : {}),
    }} onDecide={(_candidate, action, input) => void actions.decideTakeaway(proposal, action, input)} />}
    {proposal.proposalType === "reconciliation" && <>
      <p>检测到 Markdown 在 ScholarLoom 之外被修改：<code>{String(proposal.payload.targetPath ?? "未知路径")}</code></p>
      {proposal.payload.validationError && <p className="notice warn">当前文件未通过校验：{String(proposal.payload.validationError)}</p>}
      {proposal.payload.targetKind !== "paper" && proposal.payload.targetKind !== "topic" &&
        <p className="muted">此类写入冲突暂不支持直接采用外部版本；可拒绝后恢复原文件，或从对应工作流重试。</p>}
      <div className="detail-actions"><span className="grow" />
        <button type="button" className="button" onClick={() => void actions.decideReconciliation(proposal, "reject")}>拒绝并保留当前版本</button>
        {(proposal.payload.targetKind === "paper" || proposal.payload.targetKind === "topic") &&
          <button type="button" className="button primary" disabled={Boolean(proposal.payload.validationError)}
            onClick={() => void actions.decideReconciliation(proposal, "accept")}>采用外部版本</button>}
      </div>
    </>}
    {proposal.legacySource && <p className="notice warn">旧讨论的来源不完整，只能查看或拒绝，不能确认。</p>}
  </div>;
}

export function VersionDiffSummary({ diff, semanticDiff, semanticError, retrying, onRetry }: {
  diff: NonNullable<NonNullable<ReviewProposal["preparation"]>["materialDiff"]>;
  semanticDiff: NonNullable<ReviewProposal["preparation"]>["semanticDiff"]; semanticError: string | null;
  retrying: boolean; onRetry(): void;
}) {
  return <details className="version-diff" open><summary>v{diff.beforeVersionId.match(/:v(\d+)$/)?.[1] ?? "?"} →
    v{diff.afterVersionId.match(/:v(\d+)$/)?.[1] ?? "?"} · {diff.changedRegions} 个变更区域</summary>
    <p>{diff.beforePageCount} 页 → {diff.afterPageCount} 页</p>
    {semanticDiff && <section className="version-semantic-diff"><strong>语义变化：{semanticDiff.significance}</strong>
      {semanticDiff.changes.length === 0 ? <p>没有检测到影响理解的语义变化。</p> : <ul>{semanticDiff.changes.map((change, index) =>
        <li key={`${change.category}:${index}`}><span>{change.category}</span>{change.summary}
          <VersionEvidenceLinks label="旧版证据" evidence={change.beforeEvidence}
            versionId={diff.beforeVersionId} expectedPrefix="before" />
          <VersionEvidenceLinks label="新版证据" evidence={change.afterEvidence}
            versionId={diff.afterVersionId} expectedPrefix="after" />
        </li>)}</ul>}</section>}
    {semanticError && <p className="version-diff-note">语义摘要暂不可用；material diff 已完成，不阻塞采用。
      <button className="text-button" disabled={retrying} onClick={onRetry}>重试语义摘要</button></p>}
    <ol>{diff.changes.map((change, index) => <li key={`${change.beforePage}:${change.afterPage}:${index}`}>
      <strong>{change.beforePage ? `v旧 p.${change.beforePage}` : "新增"} → {change.afterPage ? `v新 p.${change.afterPage}` : "删除"}</strong>
      <span className="version-evidence-links">
        {change.beforePage && <a target="_blank" rel="noopener noreferrer"
          href={`/api/paper-versions/${encodeURIComponent(diff.beforeVersionId)}/pdf#page=${change.beforePage}`}>打开旧版 p.{change.beforePage}</a>}
        {change.afterPage && <a target="_blank" rel="noopener noreferrer"
          href={`/api/paper-versions/${encodeURIComponent(diff.afterVersionId)}/pdf#page=${change.afterPage}`}>打开新版 p.{change.afterPage}</a>}
      </span>
      {change.beforeExcerpt && <p><del>{change.beforeExcerpt}</del></p>}
      {change.afterExcerpt && <p><ins>{change.afterExcerpt}</ins></p>}
    </li>)}</ol>
  </details>;
}

export function VersionEvidenceLinks({ label, evidence, versionId, expectedPrefix }: {
  label: string; evidence: string[]; versionId: string; expectedPrefix: "before" | "after";
}) {
  return <span className="version-semantic-evidence"><small>{label}：</small>
    {evidence.length === 0 ? <small>未提供</small> : evidence.map((handle, index) => {
      const match = handle.match(new RegExp(`^${expectedPrefix}:pdf-page:(\\d+)$`));
      return match ? <a key={`${handle}:${index}`} target="_blank" rel="noopener noreferrer"
        href={`/api/paper-versions/${encodeURIComponent(versionId)}/pdf#page=${match[1]}`}>p.{match[1]}</a>
        : <code key={`${handle}:${index}`}>{handle}</code>;
    })}
  </span>;
}
