import React, { useEffect, useRef, useState } from "react";

import { createBrowserRequestId } from "./browser-request-id.js";
import type { BackfillModel, OrganizationAutomationModel, BackfillPreview, DirectionHierarchyModel, OrganizationBatchModel,
  OrganizationBatchPreview, OrganizationQueueItem, OrganizationSuggestion, OrganizationSuggestionModel, Paper, ResearchDirection, ReviewProposal,
  TaxonomyModel, TaxonomyPreview, TaxonomyProposal } from "./models.js";
import { canConfirmOrganizationAliasDraft, removeOrganizationAliasCandidate } from "./organization-alias-draft.js";

// Suggestions that can be decided in bulk: pending, applicable, unambiguous and without alias collisions.
export function safeOrganizationProposalIds(items: OrganizationQueueItem[]): string[] {
  return items.flatMap((item) => Object.values(item.sections).flatMap((suggestion) =>
    suggestion?.reviewStatus === "pending" && suggestion.applicability === "ready" && !suggestion.ambiguous &&
      (suggestion.collisionWarnings?.length ?? 0) === 0 ? [suggestion.id] : []));
}

export function isLightweightOrganizationProposal(proposal: Pick<ReviewProposal, "proposalType">): boolean {
  return proposal.proposalType === "paper-organization" || proposal.proposalType === "direction-taxonomy";
}

const sectionKindLabels: Record<OrganizationAutomationModel["events"][number]["sectionKind"], string> = {
  alias: "别名", "primary-direction": "Primary 方向", "secondary-direction": "Secondary 方向",
};
const automationEventStates: Record<string, string> = {
  succeeded: "已自动确认", undone: "已撤销", failed: "写入失败", conflicted: "依据已变化", skipped: "人工 holdout",
  "would-accept": "暂停中 · 原本会自动确认", reserved: "处理中", applying: "写入中",
};

function describeAutomationTarget(event: OrganizationAutomationModel["events"][number],
  directions: ResearchDirection[]): string {
  const title = (id: string) => directions.find((direction) => direction.id === id)?.title ?? id;
  if (event.sectionKind === "alias" && Array.isArray(event.after)) {
    return (event.after as Array<{ name?: string }>).map((alias) => alias.name ?? "").filter(Boolean).join(" / ");
  }
  if (event.sectionKind === "primary-direction") return title(String((event.after as { topicId?: string } | null)?.topicId ?? ""));
  if (Array.isArray(event.after)) return (event.after as Array<{ topicId: string }>).map((item) => title(item.topicId)).join(" / ");
  return event.normalizedTarget;
}

export function OrganizationAutomationPanel(props: { directions: ResearchDirection[]; onChanged(): Promise<void> }) {
  const [model, setModel] = useState<OrganizationAutomationModel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    const response = await fetch("/api/paper-organization/automation");
    if (!response.ok) throw new Error("自动确认状态暂时不可用。");
    setModel(await response.json() as OrganizationAutomationModel);
  };
  useEffect(() => { void load().catch((cause) =>
    setError(cause instanceof Error ? cause.message : "自动确认状态暂时不可用。")); }, []);
  const command = async (path: string, body: unknown = {}) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(body) });
      const result = await response.json() as { code?: string };
      if (!response.ok) {
        throw new Error(result.code === "alias-automation-undo-stale" ? "这一节之后已被修改，无法原样撤销；请在论文页手动调整。"
          : result.code ?? "自动确认操作失败。");
      }
      await Promise.all([load(), props.onChanged()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "自动确认操作失败。");
    } finally { setBusy(false); }
  };
  const enabled = model?.mode === "enabled";
  const percent = (value: number) => `${(value * 100).toFixed(0)}%`;
  return <section className="alias-automation">
    <div className="panel-summary">
      <p>按你过去的人工确认结果校准：某一类建议在历史上几乎总是被原样接受时，新建议会自动确认并写入；其余类别仍逐项人工判断。
        已确认的 Primary 方向永不自动更改，每条自动确认都可以在这里撤销。</p>
      <span className={`tag ${enabled ? "ok" : "warn"}`}>{model ? (enabled ? "已启用" : "已暂停") : "载入中"}</span>
    </div>
    <div className="alias-automation-body">
      {model && <div className="automation-gates">
        <span>每类至少 {model.gates.minimumLabels} 个人工样本</span>
        <span>原样接受率 Wilson 下界 ≥ {percent(model.gates.wilsonLower)}</span>
        <span>{percent(model.gates.holdoutRate)} 人工 holdout</span>
        <span>每日最多 {model.gates.dailyCap} 条 · 今日 {model.acceptedToday}</span>
        <span>{model.labelCount} 个人工样本</span>
      </div>}
      {model && <table className="automation-classes">
        <thead><tr><th>建议类别</th><th>人工样本</th><th>原样接受</th><th>下界</th><th>当前</th></tr></thead>
        <tbody>{model.classes.map((item) => <tr key={item.predicateClass} className={item.passed ? "passed" : ""}>
          <td>{item.label}</td>
          <td>{item.labelCount}</td>
          <td>{item.acceptedCount}{item.editedCount + item.rejectedCount + item.reversedCount > 0
            ? <small> · 改 {item.editedCount} 拒 {item.rejectedCount}{item.reversedCount ? ` 撤 ${item.reversedCount}` : ""}</small> : null}</td>
          <td>{item.labelCount ? percent(item.wilsonLower) : "—"}</td>
          <td>{item.passed ? <span className="tag ok">自动确认</span>
            : <span className="tag" title={item.reasons.join("；")}>{item.reasons[0]?.startsWith("confirmed-primary") ? "永不自动"
              : item.reasons[0]?.startsWith("minimum-labels") ? "样本不足" : "人工确认"}</span>}</td>
        </tr>)}</tbody>
      </table>}
      <div className="taxonomy-actions">
        <button disabled={busy || !model} onClick={() => void command("/api/paper-organization/automation/evaluate")}>重新评估</button>
        {model && (enabled
          ? <button className="danger" disabled={busy} onClick={() => void command("/api/paper-organization/automation/suspend",
            { reason: "owner-request" })}>暂停自动确认</button>
          : <button disabled={busy} onClick={() => void command("/api/paper-organization/automation/enable")}>恢复自动确认</button>)}
      </div>
      {model && model.events.length > 0 && <div className="automation-events">
        <h3>最近记录</h3>
        <ul>{model.events.map((event) => <li key={event.id}>
          <span className="tag">{sectionKindLabels[event.sectionKind]}</span>
          <span className="automation-event-main">
            <span className="label">{event.paperTitle ?? event.paperId}</span>
            <small>{describeAutomationTarget(event, props.directions)} · {automationEventStates[event.state] ?? event.state}
              {event.errorCode ? ` · ${event.errorCode}` : ""}</small>
          </span>
          {event.kind === "automatic" && event.state === "succeeded" && <button type="button" className="text-link danger" disabled={busy}
            onClick={() => void command(`/api/paper-organization/automation/events/${encodeURIComponent(event.id)}/undo`)}>撤销</button>}
        </li>)}</ul>
      </div>}
      {error && <p className="organization-error">{error}</p>}
    </div>
  </section>;
}

export function TaxonomyBootstrapPanel(props: {
  directionCount: number;
  onChanged(): Promise<void>;
  onNavigate(href: string): void;
}) {
  const [taxonomy, setTaxonomy] = useState<TaxonomyModel | null>(null);
  const [preview, setPreview] = useState<TaxonomyPreview | null>(null);
  const [backfillPreview, setBackfillPreview] = useState<BackfillPreview | null>(null);
  const [backfill, setBackfill] = useState<BackfillModel | null>(null);
  const [backfillLimit, setBackfillLimit] = useState(50);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    const [taxonomyResponse, previewResponse, backfillResponse] = await Promise.all([
      fetch("/api/paper-taxonomy/bootstrap"),
      fetch("/api/paper-taxonomy/bootstrap/preview?mode=next&limit=100"),
      fetch(`/api/paper-organization/backfill/preview?limit=${backfillLimit}`),
    ]);
    if (!taxonomyResponse.ok || !previewResponse.ok || !backfillResponse.ok) {
      throw new Error("方向策展状态暂时不可用。");
    }
    const nextTaxonomy = await taxonomyResponse.json() as TaxonomyModel;
    const nextPreview = await previewResponse.json() as TaxonomyPreview;
    const nextBackfillPreview = await backfillResponse.json() as BackfillPreview;
    setTaxonomy(nextTaxonomy);
    setPreview(nextPreview);
    setBackfillPreview(nextBackfillPreview);
    const campaignId = nextBackfillPreview.activeCampaign?.id ?? backfill?.campaign.id;
    if (campaignId) {
      const campaignResponse = await fetch(
        `/api/paper-organization/backfills/${encodeURIComponent(campaignId)}`,
      );
      if (campaignResponse.ok) setBackfill(await campaignResponse.json() as BackfillModel);
    }
    setError(null);
  };
  useEffect(() => {
    void load().catch((cause) => setError(cause instanceof Error ? cause.message : "方向策展状态暂时不可用。"));
  }, [backfillLimit]);
  const activeTaxonomy = taxonomy?.runs.find((run) => ["queued", "running"].includes(run.state));
  const activeBackfill = backfill && ["reserved", "scheduling", "monitoring"].includes(backfill.campaign.state);
  useEffect(() => {
    if (!activeTaxonomy && !activeBackfill) return;
    let timer: number;
    const started = Date.now();
    const poll = async () => {
      if (!document.hidden) await load().catch(() => undefined);
      timer = window.setTimeout(poll, Date.now() - started >= 30_000 ? 2_000 : 750);
    };
    timer = window.setTimeout(poll, 750);
    return () => window.clearTimeout(timer);
  }, [activeTaxonomy?.id, activeBackfill ? backfill?.campaign.id : null, backfillLimit]);
  const runTaxonomy = async (mode: "next" | "refresh" | "regenerate", priorManifestId?: string) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/paper-taxonomy/bootstrap", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `web-taxonomy-${mode}-${createBrowserRequestId()}`,
        },
        body: JSON.stringify({ mode, limit: 100, priorManifestId }),
      });
      const result = await response.json() as { code?: string };
      if (!response.ok) throw new Error(result.code === "paper-taxonomy-cohort-empty"
        ? "当前没有未覆盖的 Paper；如需重新检查，请使用“重新检查全部”。"
        : result.code ?? "生成候选方向失败。");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "生成候选方向失败。");
    } finally {
      setBusy(false);
    }
  };
  const startBackfill = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/paper-organization/backfill", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `web-backfill-${createBrowserRequestId()}`,
        },
        body: JSON.stringify({ limit: backfillLimit }),
      });
      const result = await response.json() as { campaignId?: string; code?: string };
      if (!response.ok || !result.campaignId) throw new Error(result.code ?? "启动历史论文整理失败。");
      const campaignResponse = await fetch(
        `/api/paper-organization/backfills/${encodeURIComponent(result.campaignId)}`,
      );
      if (campaignResponse.ok) setBackfill(await campaignResponse.json() as BackfillModel);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "启动历史论文整理失败。");
    } finally {
      setBusy(false);
    }
  };
  const abandonBackfill = async () => {
    if (!backfill) return;
    setBusy(true);
    try {
      const response = await fetch(
        `/api/paper-organization/backfills/${encodeURIComponent(backfill.campaign.id)}/abandon`,
        { method: "POST", headers: { "idempotency-key": `web-abandon-${createBrowserRequestId()}` } },
      );
      if (!response.ok) throw new Error("停止 Campaign 失败。");
      setBackfill(await response.json() as BackfillModel);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "停止 Campaign 失败。");
    } finally {
      setBusy(false);
    }
  };
  const pending = taxonomy?.proposals.filter((proposal) => proposal.reviewStatus === "pending") ?? [];
  const latest = taxonomy?.runs[0] ?? null;
  return <section className="taxonomy-bootstrap">
      <div className="panel-summary"><p>从尚未覆盖的论文中生成候选方向，逐项确认后再把历史论文送入普通整理流程。</p>
        <span className="tag">{props.directionCount} 个已确认方向</span></div>
      <div className="taxonomy-bootstrap-body">
        {error && <p className="organization-error">{error}</p>}
        <div className="taxonomy-step">
          <div><h3>1. 生成候选方向</h3>
            <p>{preview
              ? `本批将检查 ${preview.selectedCount} / ${preview.eligibleCount} 篇符合条件的 Paper，之后剩余 ${preview.remainingCount} 篇。`
              : "正在计算可检查的 Paper…"}</p></div>
          <div className="taxonomy-actions">
            <button disabled={busy || Boolean(activeTaxonomy) || !preview?.selectedCount ||
              taxonomy?.availability !== "ready"} onClick={() => void runTaxonomy("next")}>
              {activeTaxonomy ? "正在生成…" : "生成候选方向"}
            </button>
            {preview?.eligibleCount === 0 && <button className="ghost" disabled={busy || Boolean(activeTaxonomy)}
              onClick={() => void runTaxonomy("refresh")}>重新检查全部</button>}
          </div>
        </div>
        {latest?.state === "succeeded" && latest.outcome?.noNewDirection && pending.length === 0 &&
          <p className="taxonomy-zero-result">已检查此批 Paper，未发现需新增的方向。</p>}
        {latest && ["failed", "timed_out", "interrupted"].includes(latest.state) &&
          <p className="organization-error">方向生成未完成：{latest.error?.code ?? latest.state}</p>}
        {pending.length > 0 && <div className="taxonomy-candidates">
          <header><div><h3>逐项确认候选方向</h3></div>
            <button className="ghost" disabled={busy || Boolean(activeTaxonomy)}
              onClick={() => void runTaxonomy("regenerate", pending[0]?.manifestId)}>
              重新生成这一批
            </button></header>
          {pending.map((proposal) => <TaxonomyCandidateCard key={proposal.id} proposal={proposal}
            onChanged={async () => { await props.onChanged(); await load(); }} />)}
        </div>}
        <div className="taxonomy-step">
          <div><h3>2. 回填历史论文</h3>
            <p>{backfillPreview
              ? `${backfillPreview.selectedCount} / ${backfillPreview.eligibleCount} 篇将进入普通整理流程，之后剩余 ${backfillPreview.remainingCount} 篇。`
              : "正在计算可回填 Paper…"}</p>
            {backfillPreview && backfillPreview.staleOldSummaryCount > 0 &&
              <p className="inline-alert">{backfillPreview.staleOldSummaryCount} 篇仅有旧 Summary 的历史建议；
                新建议成功后才会替代旧建议。</p>}</div>
          <div className="taxonomy-actions">
            <label>批次<select value={backfillLimit} disabled={Boolean(activeBackfill)}
              onChange={(event) => setBackfillLimit(Number(event.target.value))}>
              {[25, 50, 100, 250, 500].map((limit) => <option key={limit} value={limit}>{limit} 篇</option>)}
            </select></label>
            <button disabled={busy || Boolean(activeBackfill) || !backfillPreview?.selectedCount}
              onClick={() => void startBackfill()}>开始回填</button>
          </div>
        </div>
        {backfill && <div className="backfill-progress">
          <div><span className="tag">回填 · {backfill.campaign.state}</span>
            <h3>{backfill.counts.completed} 完成 · {backfill.counts.scheduled} 处理中 ·
              {backfill.counts.failed} 失败 · {backfill.counts.skipped} 跳过</h3>
            {backfill.olderCatalogCount > 0 &&
              <p>{backfill.olderCatalogCount} 篇使用了较早的方向目录快照，可稍后重新检查。</p>}</div>
          <div className="taxonomy-actions">
            <button className="ghost" onClick={() => props.onNavigate("/papers/organize?view=pending")}>
              查看待确认建议
            </button>
            {activeBackfill && <button className="danger" disabled={busy}
              onClick={() => void abandonBackfill()}>停止后续调度</button>}
          </div>
        </div>}
      </div>
  </section>;
}

export function TaxonomyCandidateCard(props: { proposal: TaxonomyProposal; onChanged(): Promise<void> }) {
  const [value, setValue] = useState(props.proposal.suggested);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const decide = async (action: "accept" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/direction-taxonomy/proposals/${encodeURIComponent(props.proposal.id)}/decision`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `web-taxonomy-decision-${props.proposal.id}-${createBrowserRequestId()}`,
          },
          body: JSON.stringify({ action: action === "accept" ? "accept-with-edit" : "reject",
            ...(action === "accept" ? { value } : {}) }),
        },
      );
      const result = await response.json() as { code?: string };
      if (!response.ok) throw new Error(result.code === "direction-taxonomy-proposal-stale"
        ? "名称、ID 或来源已发生冲突；请修改后重试或拒绝。"
        : result.code ?? "候选方向处理失败。");
      await props.onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "候选方向处理失败。");
    } finally {
      setBusy(false);
    }
  };
  return <article className={`taxonomy-candidate ${props.proposal.ambiguous ? "attention" : ""}`}>
    <div className="taxonomy-candidate-heading"><div>
      {props.proposal.ambiguous && <span className="tag warn">与已有方向重叠，需要判断</span>}
      <h4>{value.title}</h4></div><span className="faint">{props.proposal.representativePaperIds.length} 篇代表论文</span></div>
    <div className="taxonomy-fields">
      <label>方向名称<input value={value.title}
        onChange={(event) => setValue({ ...value, title: event.target.value })} /></label>
      <label>稳定 ID<input value={value.topicId}
        onChange={(event) => setValue({ ...value, topicId: event.target.value })} /></label>
      <label className="wide">Aliases（逗号分隔）<input value={value.aliases.join(", ")}
        onChange={(event) => setValue({ ...value, aliases: event.target.value.split(/[,，]/)
          .map((item) => item.trim()).filter(Boolean) })} /></label>
      <label className="wide">Scope<textarea value={value.scope}
        onChange={(event) => setValue({ ...value, scope: event.target.value })} /></label>
      <label className="wide">排除边界（每行一项）<textarea value={value.exclusions.join("\n")}
        onChange={(event) => setValue({ ...value, exclusions: event.target.value.split("\n")
          .map((item) => item.trim()).filter(Boolean) })} /></label>
    </div>
    <details className="taxonomy-evidence"><summary>为什么提出这个方向</summary>
      <p>{props.proposal.rationale}</p>
      <p>代表 Paper：{props.proposal.representativePaperIds.join("、")}</p>
      {props.proposal.overlaps.map((overlap) => <p key={overlap.topicId}>
        与 {overlap.topicId} 重叠：{overlap.rationale}</p>)}</details>
    {error && <p className="organization-error">{error}</p>}
    <div className="taxonomy-actions">
      <button className="button primary" disabled={busy || !value.title.trim() || !value.topicId.trim() ||
        !value.scope.trim() || value.exclusions.length === 0} onClick={() => void decide("accept")}>
        确认方向
      </button>
      <button className="button" disabled={busy} onClick={() => void decide("reject")}>拒绝</button>
    </div>
  </article>;
}

export function OrganizationBatchTray(props: { proposalIds: string[]; onDone(): Promise<void> }) {
  const [preview, setPreview] = useState<OrganizationBatchPreview | null>(null);
  const [batch, setBatch] = useState<OrganizationBatchModel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewAction = async (action: "accept" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/paper-organization/batches/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, proposalIds: props.proposalIds }),
      });
      const result = await response.json() as OrganizationBatchPreview & { code?: string };
      if (!response.ok) throw new Error(result.code ?? "批量预览失败。");
      setPreview(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "批量预览失败。");
    } finally {
      setBusy(false);
    }
  };
  const start = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const response = await fetch("/api/paper-organization/batches", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `web-organization-batch-${createBrowserRequestId()}`,
        },
        body: JSON.stringify({ action: preview.action, proposalIds: props.proposalIds }),
      });
      const result = await response.json() as { batchId?: string; code?: string };
      if (!response.ok || !result.batchId) throw new Error(result.code ?? "批量操作启动失败。");
      const read = async () => {
        const status = await fetch(
          `/api/paper-organization/batches/${encodeURIComponent(result.batchId!)}`,
        );
        if (!status.ok) throw new Error("批量状态读取失败。");
        return status.json() as Promise<OrganizationBatchModel>;
      };
      let current = await read();
      setBatch(current);
      while (["reserved", "applying"].includes(current.batch.state)) {
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        current = await read();
        setBatch(current);
      }
      await props.onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "批量操作失败。");
    } finally {
      setBusy(false);
    }
  };
  return <aside className="organization-batch-tray" aria-label="批量确认">
    <div>
      <strong>已选择 {props.proposalIds.length} 项</strong>
      {batch && <small>{batch.counts.succeeded ?? 0} 成功 ·
        {(batch.counts.failed ?? 0) + (batch.counts.conflicted ?? 0)} 需处理</small>}</div>
    {!preview ? <div className="taxonomy-actions">
      <button disabled={busy} onClick={() => void previewAction("accept")}>预览批量确认</button>
      <button className="ghost" disabled={busy} onClick={() => void previewAction("reject")}>预览批量拒绝</button>
    </div> : <div className="organization-batch-confirm">
      <p>{preview.eligibleProposalCount} 项 / {preview.eligiblePaperCount} 篇可执行；
        Alias {preview.sectionCounts.alias} · Primary {preview.sectionCounts.primary} ·
        Secondary {preview.sectionCounts.secondary}。</p>
      {preview.excluded.length > 0 && <small>{preview.excluded.length} 项因 stale、blocked、
        ambiguous 或 collision 不会执行。</small>}
      <div className="taxonomy-actions"><button disabled={busy || preview.eligibleProposalCount === 0}
        onClick={() => void start()}>{preview.action === "accept" ? "确认批量接受" : "确认批量拒绝"}</button>
      <button className="ghost" disabled={busy} onClick={() => setPreview(null)}>返回</button></div>
    </div>}
    {error && <p className="organization-error">{error}</p>}
  </aside>;
}

// Creating Directions and maintaining the optional Domain level; existing Directions are managed on their own page.
export function DirectionAdmin({ hierarchy, onCreated, onOpenDirection }: {
  hierarchy: DirectionHierarchyModel;
  onCreated(): Promise<void>;
  onOpenDirection?(topicId: string): void;
}) {
  const idempotencyKey = useRef(createBrowserRequestId());
  const [id, setId] = useState("");
  const [title, setTitle] = useState("");
  const [scope, setScope] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [domainId, setDomainId] = useState("");
  const [domainTitle, setDomainTitle] = useState("");
  const [domainScope, setDomainScope] = useState("");
  const [selectedDomainId, setSelectedDomainId] = useState("");
  const selectedDomain = hierarchy.domains.find((domain) => domain.id === selectedDomainId) ?? null;
  return <div className="direction-admin">
    <h3>新建研究方向</h3>
    <form className="direction-create-form" onSubmit={async (event) => {
      event.preventDefault();
      setStatus("正在保存…");
      const response = await fetch("/api/directions", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": idempotencyKey.current },
        body: JSON.stringify({ id, title, scope }),
      });
      if (!response.ok) {
        setStatus(response.status === 409 ? "方向 ID 已存在或文件发生冲突。" : "方向信息不完整。");
        return;
      }
      setCreatedId(id); setId(""); setTitle(""); setScope(""); setStatus("已保存");
      idempotencyKey.current = createBrowserRequestId();
      await onCreated();
    }}>
      <label>方向名称<input value={title} onChange={(event) => setTitle(event.target.value)} required /></label>
      <label>稳定 ID<input value={id} onChange={(event) => setId(event.target.value)}
        placeholder="topic:video-generation" pattern="topic:[a-z0-9]+(?:-[a-z0-9]+)*" required /></label>
      <label>Scope<textarea value={scope} onChange={(event) => setScope(event.target.value)}
        placeholder="这个方向包含什么、不包含什么？" required /></label>
      <div className="form-actions"><button className="button primary">创建方向</button>
        {status && <small role="status">{status}</small>}
        {createdId && onOpenDirection && <button type="button" className="text-link"
          onClick={() => onOpenDirection(createdId)}>打开新方向 →</button>}</div>
    </form>
    <section className="hierarchy-manager"><h3>Domain 层级</h3><div><small>
      {hierarchy.enabled ? "已启用" : `未启用 · ${hierarchy.directionCount}/${hierarchy.threshold} 个方向`}</small></div>
      <button type="button" className="button" disabled={!hierarchy.enabled && !hierarchy.canEnable} onClick={async () => {
        const response = await fetch(`/api/taxonomy-hierarchy/${hierarchy.enabled ? "disable" : "enable"}`, {
          method: "POST", headers: { "idempotency-key": createBrowserRequestId() },
        });
        const result = await response.json() as { code?: string };
        setStatus(response.ok ? (hierarchy.enabled ? "层级已关闭，父子关系仍保留。" : "层级已启用。")
          : result.code ?? "层级状态更新失败。");
        if (response.ok) await onCreated();
      }}>{hierarchy.enabled ? "关闭层级" : "启用层级"}</button>
      {!hierarchy.enabled && !hierarchy.canEnable && <small>达到 15 个 active Direction 后可由你手动启用。</small>}
      {hierarchy.enabled && <>
        <form onSubmit={async (event) => {
          event.preventDefault();
          const response = await fetch("/api/domains", { method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
            body: JSON.stringify({ id: domainId, title: domainTitle, scope: domainScope }) });
          const result = await response.json() as { code?: string };
          setStatus(response.ok ? "Domain 已创建" : result.code ?? "Domain 创建失败");
          if (response.ok) { setDomainId(""); setDomainTitle(""); setDomainScope(""); await onCreated(); }
        }}>
          <label>Domain 名称<input value={domainTitle} onChange={(event) => setDomainTitle(event.target.value)} required /></label>
          <label>稳定 ID<input value={domainId} onChange={(event) => setDomainId(event.target.value)}
            placeholder="topic:computer-vision" required /></label>
          <label>Scope<textarea value={domainScope} onChange={(event) => setDomainScope(event.target.value)} required /></label>
          <button className="button">创建 Domain</button>
        </form>
        {hierarchy.domains.length > 0 && <><label>编辑 Domain<select value={selectedDomainId}
          onChange={(event) => setSelectedDomainId(event.target.value)}><option value="">请选择 Domain</option>
          {hierarchy.domains.map((domain) => <option value={domain.id} key={domain.id}>{domain.title}</option>)}</select></label>
          {selectedDomain && <form onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const response = await fetch(`/api/domains/${encodeURIComponent(selectedDomain.id)}/rename`, { method: "POST",
              headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() }, body: JSON.stringify({
                title: String(form.get("title") ?? ""), aliases: String(form.get("aliases") ?? "").split(/[,，]/).map((x) => x.trim()).filter(Boolean),
                scope: String(form.get("scope") ?? ""), scopeMeaningUnchanged: String(form.get("scope") ?? "") === selectedDomain.scope,
                expectedRevisionId: selectedDomain.revisionId, expectedMarkdownHash: selectedDomain.markdownHash,
              }) });
            const result = await response.json() as { code?: string };
            setStatus(response.ok ? "Domain revision 已更新" : result.code ?? "Domain 更新失败");
            if (response.ok) await onCreated();
          }}><label>名称<input name="title" defaultValue={selectedDomain.title} required /></label>
            <label>Aliases<input name="aliases" defaultValue={selectedDomain.aliases.join(", ")} /></label>
            <label>Scope<textarea name="scope" defaultValue={selectedDomain.scope} required /></label>
            <button className="button">保存 Domain revision</button></form>}</>}
      </>}
    </section>
  </div>;
}

const statusLabels: Record<string, string> = {
  pending: "待确认", accepted: "已确认", rejected: "已拒绝", superseded: "已被替代", "auto-accepted": "已自动确认",
  ready: "可确认", blocked: "需先确认 Primary", stale: "依据已变化",
  "not-started": "未写入", applying: "写入中", succeeded: "已写入", failed: "写入失败", conflicted: "写入冲突",
};
const changeKindLabels: Record<OrganizationSuggestion["changeKind"], string> = {
  alias: "别名", "primary-direction": "Primary 方向", "secondary-direction": "Secondary 方向",
};
function statusLabel(value: string): string {
  return statusLabels[value] ?? value;
}

export function PaperOrganizationSuggestions(props: {
  paper: { id: string };
  directions: ResearchDirection[];
  onChanged(): Promise<void>;
  selectedProposalIds?: Set<string>;
  onToggleProposal?(proposalId: string, selected: boolean): void;
}) {
  const [model, setModel] = useState<OrganizationSuggestionModel | null>(null);
  const [drafts, setDrafts] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    const response = await fetch(`/api/papers/${encodeURIComponent(props.paper.id)}/organization-suggestions`);
    if (!response.ok) throw new Error("组织建议暂时不可用。");
    const next = await response.json() as OrganizationSuggestionModel;
    setModel(next);
    setDrafts((current) => {
      const updated = { ...current };
      for (const suggestion of next.suggestions) {
        if (!(suggestion.id in updated)) updated[suggestion.id] = suggestion.after;
      }
      return updated;
    });
  };
  useEffect(() => {
    void load().catch((cause) => setError(cause instanceof Error ? cause.message : "组织建议暂时不可用。"));
  }, [props.paper.id]);
  useEffect(() => {
    const activeIds = model?.runs.filter((run) => ["queued", "running"].includes(run.state))
      .map((run) => run.id) ?? [];
    if (activeIds.length === 0) return;
    const started = Date.now();
    let timer: number;
    const poll = async () => {
      if (!document.hidden) {
        const response = await fetch("/api/paper-organization/status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jobRunIds: activeIds, proposalIds: [] }),
        });
        if (response.ok) {
          const statuses = await response.json() as { jobs: Array<{ id: string; state: string }> };
          if (statuses.jobs.some((job) => !["queued", "running"].includes(job.state))) {
            await load();
            await props.onChanged();
            return;
          }
        }
      }
      timer = window.setTimeout(poll, Date.now() - started >= 30_000 ? 2_000 : 750);
    };
    timer = window.setTimeout(poll, 750);
    return () => window.clearTimeout(timer);
  }, [model?.runs.map((run) => `${run.id}:${run.state}`).join("|")]);
  const command = async (path: string, body: unknown, key: string) => {
    setBusy(key); setError(null);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const failure = await response.json() as { code?: string };
        if (response.status === 409 && failure.code === "paper-organization-proposal-decided") {
          await Promise.all([load(), props.onChanged()]);
          return;
        }
        const messages: Record<string, string> = {
          "paper-organization-proposal-blocked": "请先确认 Primary Research Direction。",
          "paper-organization-proposal-stale": "这条建议的依据已变化，请重新生成。",
          "paper-organization-conflicted": "Paper Markdown 已在外部修改，请先处理 reconciliation。",
        };
        throw new Error(messages[failure.code ?? ""] ?? "操作失败，请重试。");
      }
      await Promise.all([load(), props.onChanged()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败，请重试。");
    } finally {
      setBusy(null);
    }
  };
  const regenerate = (scope: "alias" | "primary" | "secondary") =>
    command(`/api/papers/${encodeURIComponent(props.paper.id)}/organization-suggestions`, { scope }, `regen:${scope}`);
  if (!model) return <div className="organization-suggestions"><p className="empty">正在载入组织建议…</p></div>;
  const latest = new Map<string, OrganizationSuggestion>();
  for (const suggestion of model.suggestions) {
    if (!latest.has(suggestion.changeKind)) latest.set(suggestion.changeKind, suggestion);
  }
  const sections = [
    ["alias", "别名", "alias"],
    ["primary-direction", "Primary 方向", "primary"],
    ["secondary-direction", "Secondary 方向", "secondary"],
  ] as const;
  const directionTitle = (id: string) => props.directions.find((direction) => direction.id === id)?.title ?? id;
  return <div className="organization-suggestions">
    {model.availability === "runner-unavailable" &&
      <p className="inline-alert">Paper Organization Agent 当前未启用；仍可使用“当前组织”手动编辑。</p>}
    {model.runs[0] && <p className={`organization-run ${model.runs[0].state}`}>
      最近分析：{model.runs[0].state === "running" ? "正在分析"
        : model.runs[0].state === "queued" ? "等待运行"
          : model.runs[0].state === "succeeded" ? "已完成"
            : `需要处理 · ${model.runs[0].error?.code ?? model.runs[0].state}`}
    </p>}
    {model.runs[0] && ["failed", "timed_out", "interrupted"].includes(model.runs[0].state) &&
      model.runs[0].error?.code !== "direction-catalog-too-large" &&
      <button type="button" className="text-button" disabled={busy !== null}
        onClick={() => void command(
          `/api/paper-organization/jobs/${encodeURIComponent(model.runs[0]!.id)}/retry`,
          {},
          `retry:${model.runs[0]!.id}`,
        )}>重试这次分析</button>}
    {sections.map(([kind, label, scope]) => {
      const suggestion = latest.get(kind);
      const draft = suggestion ? drafts[suggestion.id] : undefined;
      const aliasDraft = kind === "alias" && Array.isArray(draft) ? draft as Array<{ name?: string }> : [];
      const retainedAliasNames = new Set(aliasDraft.map((value) => String(value.name ?? "")));
      return <section className="organization-suggestion-card" key={kind}>
        <header><div>{suggestion?.reviewStatus === "pending" && props.onToggleProposal &&
          <input type="checkbox" aria-label={`选择 ${label}`} checked={props.selectedProposalIds?.has(suggestion.id) ?? false}
            onChange={(event) => props.onToggleProposal?.(suggestion.id, event.target.checked)} />}
          <span>{label}</span>
          {suggestion?.ambiguous && <small>需要判断</small>}
          {suggestion && <small>{suggestion.reviewStatus === "pending"
            ? `${statusLabel(suggestion.reviewStatus)} · ${statusLabel(suggestion.applicability)}`
            : `${statusLabel(suggestion.reviewStatus)} · ${statusLabel(suggestion.materialization)}`}</small>}</div>
          <button type="button" className="text-button" disabled={busy !== null}
            onClick={() => void regenerate(scope)}>重新生成</button></header>
        {!suggestion && <p className="empty">当前没有待确认建议。</p>}
        {suggestion?.reviewStatus === "pending" && kind === "alias" &&
          <div className="suggestion-values">{aliasDraft.map((value, index) =>
            <div className="suggestion-alias-row" key={index}>
              <label>Alias {index + 1}<input value={String(value.name ?? "")}
                onChange={(event) => setDrafts((current) => ({
                  ...current,
                  [suggestion.id]: (current[suggestion.id] as any[]).map((item, itemIndex) =>
                    itemIndex === index ? { ...item, name: event.target.value } : item),
                }))} /></label>
              <button type="button" className="remove-alias-candidate" disabled={busy !== null}
                aria-label={`移除 Alias ${index + 1}`}
                onClick={() => {
                  setDrafts((current) => ({
                    ...current,
                    [suggestion.id]: removeOrganizationAliasCandidate(
                      Array.isArray(current[suggestion.id]) ? current[suggestion.id] as unknown[] : [], index,
                    ),
                  }));
                  props.onToggleProposal?.(suggestion.id, false);
                }}>移除</button>
            </div>)}
            {!canConfirmOrganizationAliasDraft(aliasDraft) &&
              <p className="empty alias-draft-empty">已移除全部 Alias 候选；如不接受任何 Alias，请点击“拒绝”。</p>}
          </div>}
        {suggestion?.reviewStatus === "pending" && kind === "primary-direction" &&
          <label className="suggestion-primary">建议方向<select value={String((draft as any)?.topicId ?? "")}
            onChange={(event) => setDrafts((current) => ({
              ...current,
              [suggestion.id]: { topicId: event.target.value, role: "primary" },
            }))}>
            <option value="">请选择</option>
            {props.directions.map((direction) =>
              <option key={direction.id} value={direction.id}>{direction.title}</option>)}
          </select></label>}
        {suggestion?.reviewStatus === "pending" && kind === "secondary-direction" &&
          <div className="secondary-direction-options">{props.directions.map((direction) => {
            const values = Array.isArray(draft) ? draft as Array<{ topicId: string }> : [];
            const checked = values.some((value) => value.topicId === direction.id);
            return <label key={direction.id}><input type="checkbox" checked={checked}
              disabled={!checked && values.length >= 3}
              onChange={(event) => setDrafts((current) => {
                const currentValues = current[suggestion.id] as Array<{ topicId: string; role: "secondary" }>;
                return { ...current, [suggestion.id]: event.target.checked
                  ? [...currentValues, { topicId: direction.id, role: "secondary" }]
                  : currentValues.filter((value) => value.topicId !== direction.id) };
              })} />{direction.title}</label>;
          })}</div>}
        {suggestion?.rationale && <p className="suggestion-rationale">{suggestion.rationale}</p>}
        {suggestion?.rationales?.filter((item) => kind !== "alias" ||
          (item.name !== undefined && retainedAliasNames.has(item.name))).map((item, index) =>
          <p className="suggestion-rationale" key={index}>
            {item.name ?? (item.topicId ? directionTitle(item.topicId) : "")}：{item.rationale}
          </p>)}
        {suggestion?.alternatives?.map((item) =>
          <p className="suggestion-rationale" key={item.topicId}>备选 {directionTitle(item.topicId)}：{item.rationale}</p>)}
        {suggestion?.collisionWarnings && suggestion.collisionWarnings
          .filter((name) => kind !== "alias" || retainedAliasNames.has(name)).length > 0 &&
          <p className="alias-collision">同名提示：{suggestion.collisionWarnings
            .filter((name) => kind !== "alias" || retainedAliasNames.has(name)).join("、")}</p>}
        {suggestion?.reviewStatus === "pending" && <footer>
          <button type="button" className="button" disabled={busy !== null}
            onClick={() => void command(
              `/api/paper-organization/proposals/${encodeURIComponent(suggestion.id)}/decision`,
              { action: "reject" }, `reject:${suggestion.id}`)}>拒绝</button>
          <button type="button" className="button primary" disabled={busy !== null || suggestion.applicability !== "ready" ||
            (kind === "alias" && !canConfirmOrganizationAliasDraft(aliasDraft))}
            onClick={() => void command(
              `/api/paper-organization/proposals/${encodeURIComponent(suggestion.id)}/decision`,
              { action: "accept", value: draft }, `accept:${suggestion.id}`)}>确认此项</button>
        </footer>}
      </section>;
    })}
    {model.suggestions.some((suggestion) => suggestion.reviewStatus !== "pending") &&
      <details className="organization-history"><summary>历史</summary>
        <ol>{model.suggestions.filter((suggestion) => suggestion.reviewStatus !== "pending")
          .map((suggestion) => <li key={suggestion.id}>
            <span>{changeKindLabels[suggestion.changeKind]}</span>
            <b>{statusLabel(suggestion.reviewStatus)}</b>
            <small>{statusLabel(suggestion.materialization)}</small>
          </li>)}</ol>
      </details>}
    {error && <p className="organization-error">{error}</p>}
  </div>;
}

export type PaperOrganizationInput = {
  aliases: Paper["aliases"];
  directions: Array<{ topicId: string; role: "primary" | "secondary" }>;
};

export type PaperOrganizationSave = PaperOrganizationInput & { expected: PaperOrganizationInput };

export function currentPaperOrganization(paper: Paper): PaperOrganizationInput {
  return {
    aliases: paper.aliases.map((alias) => ({ name: alias.name, kind: alias.kind, preferred: alias.preferred })),
    directions: paper.directions.map((direction) => ({ topicId: direction.topicId, role: direction.role })),
  };
}

export function PaperOrganizationEditor(props: {
  paper: Paper;
  directions: ResearchDirection[];
  initialMode?: "suggestions" | "current";
  onClose(): void;
  onChanged(): Promise<void>;
  onSave(input: PaperOrganizationSave, idempotencyKey: string): Promise<void>;
}) {
  const idempotencyKey = useRef(createBrowserRequestId());
  const baseOrganization = useRef(currentPaperOrganization(props.paper));
  const [aliases, setAliases] = useState<Paper["aliases"]>(() => props.paper.aliases.map((alias) => ({ ...alias })));
  const [primary, setPrimary] = useState(() =>
    props.paper.directions.find((direction) => direction.role === "primary")?.topicId ?? "");
  const [secondary, setSecondary] = useState<Set<string>>(() => new Set(props.paper.directions
    .filter((direction) => direction.role === "secondary").map((direction) => direction.topicId)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"suggestions" | "current">(props.initialMode ?? "suggestions");
  const organizationSignature = JSON.stringify({
    aliases: props.paper.aliases,
    directions: props.paper.directions.map((direction) => ({
      topicId: direction.topicId,
      role: direction.role,
    })),
  });
  useEffect(() => {
    baseOrganization.current = currentPaperOrganization(props.paper);
    setAliases(props.paper.aliases.map((alias) => ({ ...alias })));
    setPrimary(props.paper.directions.find((direction) => direction.role === "primary")?.topicId ?? "");
    setSecondary(new Set(props.paper.directions.filter((direction) => direction.role === "secondary")
      .map((direction) => direction.topicId)));
  }, [organizationSignature]);
  const aliasKinds: Array<{ value: Paper["aliases"][number]["kind"]; label: string }> = [
    { value: "model-name", label: "模型名" },
    { value: "method-name", label: "方法名" },
    { value: "acronym", label: "缩写" },
    { value: "project-name", label: "项目名" },
    { value: "user-defined", label: "自定义" },
  ];
  return <div className="organization-panel-backdrop" role="presentation" onMouseDown={(event) => {
    if (event.target === event.currentTarget) props.onClose();
  }}>
    <section className="organization-panel" role="dialog" aria-modal="true" aria-label="编辑 Paper 别名与方向">
      <header><div><h2>编辑别名与方向</h2>
        <p>Canonical title 保持不变；Primary 决定论文库中的唯一归组。</p></div>
        <button type="button" aria-label="关闭" onClick={props.onClose}>×</button></header>
      <nav className="organization-modes" aria-label="Paper organization mode">
        <button type="button" aria-pressed={mode === "suggestions"}
          onClick={() => setMode("suggestions")}>Agent 建议</button>
        <button type="button" aria-pressed={mode === "current"}
          onClick={() => setMode("current")}>当前组织</button>
      </nav>
      {mode === "suggestions"
        ? <PaperOrganizationSuggestions paper={props.paper} directions={props.directions}
          onChanged={props.onChanged} />
        : <form onSubmit={async (event) => {
        event.preventDefault();
        const cleanAliases = aliases.filter((alias) => alias.name.trim()).map((alias) => ({ ...alias, name: alias.name.trim() }));
        if (new Set(cleanAliases.map((alias) => alias.name.normalize("NFKC").toLocaleLowerCase())).size !== cleanAliases.length) {
          setError("同一 Paper 内不能保存重复别名。"); return;
        }
        setSaving(true); setError(null);
        try {
          await props.onSave({
            aliases: cleanAliases,
            directions: [
              ...(primary ? [{ topicId: primary, role: "primary" as const }] : []),
              ...[...secondary].filter((topicId) => topicId !== primary)
                .map((topicId) => ({ topicId, role: "secondary" as const })),
            ],
            expected: baseOrganization.current,
          }, idempotencyKey.current);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "保存失败。");
        } finally {
          setSaving(false);
        }
      }}>
        <fieldset><legend>别名</legend>
          {aliases.length === 0 && <p className="empty">还没有别名。模型名、方法名或缩写必须能指代整篇 Paper。</p>}
          {aliases.map((alias, index) => <div className="alias-editor-row" key={index}>
            <input aria-label={`别名 ${index + 1}`} value={alias.name}
              onChange={(event) => setAliases((current) => current.map((item, itemIndex) =>
                itemIndex === index ? { ...item, name: event.target.value } : item))} />
            <select aria-label={`别名类型 ${index + 1}`} value={alias.kind}
              onChange={(event) => setAliases((current) => current.map((item, itemIndex) =>
                itemIndex === index ? { ...item, kind: event.target.value as Paper["aliases"][number]["kind"] } : item))}>
              {aliasKinds.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
            </select>
            <label className="preferred-alias"><input type="radio" name="preferred-alias" checked={alias.preferred}
              onChange={() => setAliases((current) => current.map((item, itemIndex) =>
                ({ ...item, preferred: itemIndex === index })))} />首选</label>
            <button type="button" className="remove-alias" onClick={() => setAliases((current) => {
              const removedPreferred = current[index]?.preferred;
              const next = current.filter((_, itemIndex) => itemIndex !== index);
              if (removedPreferred && next[0]) next[0] = { ...next[0], preferred: true };
              return next;
            })}>移除</button>
          </div>)}
          <button type="button" className="text-button" onClick={() => setAliases((current) =>
            [...current, { name: "", kind: "user-defined", preferred: current.length === 0 }])}>＋ 添加别名</button>
        </fieldset>
        <fieldset><legend>Primary 方向</legend>
          <select aria-label="Primary Research Direction" value={primary} onChange={(event) => {
            const next = event.target.value;
            setPrimary(next);
            setSecondary((current) => {
              if (!next) return new Set();
              const copy = new Set(current); copy.delete(next); return copy;
            });
          }}>
            <option value="">未分类</option>
            {props.directions.map((direction) => <option key={direction.id} value={direction.id}>{direction.title}</option>)}
          </select>
          <small>按 Paper 的核心研究问题或贡献选择。</small>
        </fieldset>
        <fieldset><legend>Secondary 方向 · {secondary.size}/3</legend>
          <div className="secondary-direction-options">{props.directions.filter((direction) => direction.id !== primary)
            .map((direction) => <label key={direction.id}><input type="checkbox"
              checked={secondary.has(direction.id)} disabled={!secondary.has(direction.id) && secondary.size >= 3}
              onChange={(event) => setSecondary((current) => {
                const next = new Set(current);
                if (event.target.checked) next.add(direction.id); else next.delete(direction.id);
                return next;
              })} />{direction.title}</label>)}</div>
          <small>仅“使用了该技术”不足以成为 Secondary；该 Paper 必须对方向有实质贡献。</small>
        </fieldset>
        {error && <p className="organization-error">{error}</p>}
        <footer><button type="button" className="ghost" onClick={props.onClose}>取消</button>
          <button disabled={saving}>{saving ? "正在保存…" : "保存"}</button></footer>
      </form>}
    </section>
  </div>;
}
