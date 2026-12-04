import React, { useEffect, useRef, useState } from "react";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/icons/MagnifyingGlass";
import { StarIcon } from "@phosphor-icons/react/dist/icons/Star";
import { TagIcon } from "@phosphor-icons/react/dist/icons/Tag";
import { XIcon } from "@phosphor-icons/react/dist/icons/X";

import { isTerminalImportJobState } from "../domain/import-job.js";
import { isPlainClick, sortDirections } from "./app-shell.js";
import { directionHref, paperHref, papersHref, reviewsHref, type BrowserRoute, type PaperLibraryViewState } from "./browser-navigation.js";
import type { DirectionHierarchyModel, OrganizationQueueItem, OrganizationQueueModel, Paper, ResearchDirection } from "./models.js";
import { OrganizationBatchTray, safeOrganizationProposalIds } from "./organization.js";

export function paperDisplayName(paper: Pick<Paper, "preferredAlias" | "title">): string {
  return paper.preferredAlias ?? paper.title;
}

export function primaryDirection(paper: Pick<Paper, "directions">): Paper["directions"][number] | null {
  return paper.directions.find((direction) => direction.role === "primary") ?? null;
}

export function paperNeedsAttention(paper: Paper): boolean {
  return Boolean(paper.processing?.needsAttention || paper.pendingOrganizationCount > 0 || paper.summaryStatus === "failed");
}

export function paperLibraryStatus(paper: Paper): { label: string; tone: "ok" | "info" | "danger" | "muted" } {
  if (paper.processing?.needsAttention || paper.summaryStatus === "failed") return { label: "需要恢复", tone: "danger" };
  if (paper.processing && !isTerminalImportJobState(paper.processing.state)) {
    return { label: `处理中 ${Math.round(paper.processing.progress * 100)}%`, tone: "info" };
  }
  if (paper.summaryStatus === "ready") return { label: "可阅读", tone: "ok" };
  return { label: "等待处理", tone: "muted" };
}

export function relativeTime(value: string | undefined, now = new Date()): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (days < 1) return "今天";
  if (days < 2) return "昨天";
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;
  return date.toLocaleDateString("zh-CN");
}

function sourceLabel(paper: Paper): string {
  if (paper.sourceType === "arxiv") return `arXiv ${paper.arxivId ?? ""} ${paper.versionLabel}`.trim();
  try { return `PDF · ${new URL(paper.sourceUrl).host}`; } catch { return "PDF"; }
}

function authorLine(paper: Paper): string {
  return paper.authors.length > 3 ? `${paper.authors.slice(0, 3).join(", ")} 等 ${paper.authors.length} 人` : paper.authors.join(", ");
}

export function PaperLibrary(props: {
  papers: Paper[];
  directions: ResearchDirection[];
  hierarchy: DirectionHierarchyModel;
  route: Extract<BrowserRoute, { name: "papers" }>;
  loading: boolean;
  error: string | null;
  onNavigate(href: string, replace?: boolean): void;
  onToggleStar(paperId: string, starred: boolean): Promise<void>;
  onChanged(): Promise<void>;
}) {
  const { route } = props;
  const [query, setQuery] = useState(route.query);
  const [catalogMatches, setCatalogMatches] = useState<Paper[] | null>(null);
  const [redirectNotice, setRedirectNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const typing = useRef<number | null>(null);
  useEffect(() => setQuery(route.query), [route.query]);
  useEffect(() => () => { if (typing.current) window.clearTimeout(typing.current); }, []);
  useEffect(() => {
    let active = true;
    if (!route.query.trim()) {
      setCatalogMatches(null);
      return () => { active = false; };
    }
    void fetch(`/api/papers?q=${encodeURIComponent(route.query)}`).then(async (response) => {
      if (!response.ok) throw new Error("catalog-search-unavailable");
      return (await response.json() as { papers: Paper[] }).papers;
    }).then((papers) => { if (active) setCatalogMatches(papers); })
      .catch(() => { if (active) setCatalogMatches(null); });
    return () => { active = false; };
  }, [route.query]);
  const selectedDirection = props.directions.find((direction) => direction.id === route.direction) ?? null;
  const selectedDomain = props.hierarchy.domains.find((domain) => domain.id === route.domain) ?? null;
  const invalidDomain = Boolean(route.domain && (route.direction || !props.hierarchy.enabled ||
    (route.domain !== "ungrouped" && !selectedDomain)));
  const invalidDirection = Boolean((route.direction && !selectedDirection) || invalidDomain);
  useEffect(() => {
    if (!invalidDirection || !route.direction) return;
    let active = true;
    void fetch(`/api/directions/${encodeURIComponent(route.direction)}/resolve`).then(async (response) => {
      if (!response.ok) throw new Error("topic-redirect-unavailable");
      return response.json() as Promise<{ canonicalId: string; lineage: string[] }>;
    }).then((resolved) => {
      if (!active || resolved.canonicalId === route.direction) return;
      setRedirectNotice(`方向已合并：${resolved.lineage.join(" → ")}`);
      props.onNavigate(papersHref({ ...route, direction: resolved.canonicalId }), true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [invalidDirection, route.direction]);
  const normalizedQuery = route.query.trim().normalize("NFKC").toLocaleLowerCase();
  const domainChildIds = route.domain === "ungrouped"
    ? new Set(props.directions.filter((direction) => !direction.parentDomainId).map((direction) => direction.id))
    : selectedDomain ? new Set(props.directions.filter((direction) => direction.parentDomainId === selectedDomain.id)
      .map((direction) => direction.id)) : null;
  const latestStars = new Map(props.papers.map((paper) => [paper.id, paper.starred]));
  const visible = (catalogMatches ?? props.papers).map((paper) => ({
    ...paper,
    starred: latestStars.get(paper.id) ?? paper.starred,
  })).filter((paper) => {
    if (route.view === "unclassified" && primaryDirection(paper)) return false;
    if (route.view === "starred" && !paper.starred) return false;
    if (route.pending && !paperNeedsAttention(paper)) return false;
    if (route.direction && !paper.directions.some((direction) =>
      direction.topicId === route.direction && (route.relation !== "primary" || direction.role === "primary"))) return false;
    if (domainChildIds && !paper.directions.some((direction) => domainChildIds.has(direction.topicId) &&
      (route.relation !== "primary" || direction.role === "primary"))) return false;
    if (!normalizedQuery || catalogMatches) return true;
    return [paper.title, ...paper.aliases.map((alias) => alias.name), ...paper.authors,
      ...paper.directions.map((direction) => direction.title)].join(" ").normalize("NFKC")
      .toLocaleLowerCase().includes(normalizedQuery);
  });
  const sortedPapers = visible.toSorted((left, right) => {
    if (route.sort === "year") return right.year - left.year || paperDisplayName(left).localeCompare(paperDisplayName(right), "zh-CN");
    if (route.sort === "title") return paperDisplayName(left).localeCompare(paperDisplayName(right), "zh-CN");
    return String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? "")) || left.id.localeCompare(right.id);
  });
  const href = (next: Partial<PaperLibraryViewState>) => papersHref({ ...route, ...next });
  const updateQuery = (value: string) => {
    setQuery(value);
    if (typing.current) window.clearTimeout(typing.current);
    // The first keystroke of a search creates one history entry; refinements replace it.
    typing.current = window.setTimeout(() => props.onNavigate(href({ query: value }), Boolean(route.query.trim())), 300);
  };
  const attentionCount = props.papers.filter(paperNeedsAttention).length;
  const unclassifiedCount = props.papers.filter((paper) => !primaryDirection(paper)).length;
  const starredCount = props.papers.filter((paper) => paper.starred).length;
  const organizeCount = props.papers.filter((paper) => paper.pendingOrganizationCount > 0).length;
  const organizeHref = reviewsHref({ kind: "organization", item: null });
  const directionOptions = sortDirections(props.directions);
  const scopeValue = route.domain ? `domain:${route.domain}` : route.direction ? `direction:${route.direction}` : "";
  const toggle = (patch: Partial<PaperLibraryViewState>, active: boolean) =>
    props.onNavigate(href(active ? { view: "all", pending: false } : patch));
  const now = new Date();
  const row = (paper: Paper) => {
    const primary = primaryDirection(paper);
    const secondary = paper.directions.filter((direction) => direction.role !== "primary");
    const status = paperLibraryStatus(paper);
    const target = paperHref(paper.id);
    return <tr key={paper.id} onClick={(event) => {
      if ((event.target as HTMLElement).closest("a,button,input,label")) return;
      props.onNavigate(target);
    }}>
      <td className="col-select"><input type="checkbox" aria-label={`选择：${paperDisplayName(paper)}`}
        checked={selected.has(paper.id)} onChange={(event) => setSelected((current) => {
          const next = new Set(current);
          if (event.target.checked) next.add(paper.id); else next.delete(paper.id);
          return next;
        })} /></td>
      <td className="col-star"><button type="button" className={`star-toggle${paper.starred ? " on" : ""}`}
        aria-label={paper.starred ? `取消星标：${paperDisplayName(paper)}` : `加星标：${paperDisplayName(paper)}`}
        aria-pressed={paper.starred} title={paper.starred ? "取消星标" : "加星标"}
        onClick={() => void props.onToggleStar(paper.id, !paper.starred).catch(() => undefined)}>
        <StarIcon size={16} weight={paper.starred ? "fill" : "regular"} /></button></td>
      <td><div className="paper-cell">
        <a className="paper-cell-title" href={target}
          onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); props.onNavigate(target); }}>
          {paper.preferredAlias && <b>{paper.preferredAlias}</b>}<span>{paper.title}</span></a>
        {paper.pendingOrganizationCount > 0 && <span className="tag warn">{paper.pendingOrganizationCount} 条建议</span>}
        {paper.aliasCollision && <span className="tag warn" title="同名 Alias：请结合作者、年份和 Primary 方向确认。">同名别名</span>}
      </div>
      <div className="paper-cell-meta">{authorLine(paper)} · {paper.year} · {sourceLabel(paper)}
        {paper.matchedBy && <> · 匹配：{paper.matchedBy.value}</>}</div>
      {paper.processing?.error && <div className="paper-cell-error">失败原因：{paper.processing.error.message}</div>}</td>
      <td className="col-direction desktop-only">{primary
        ? <span className="direction-cell"><a className="tag direction" href={directionHref(primary.topicId)}
          onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); props.onNavigate(directionHref(primary.topicId)); }}>
          {primary.title}</a>
          {secondary.length > 0 && <span className="muted" title={secondary.map((item) => item.title).join("、")}>+{secondary.length}</span>}</span>
        : <span className="faint">—</span>}</td>
      <td className="col-code desktop-only">{paper.codeStatus === "ready" ? <span className="state-dot ok">已关联</span>
        : paper.codeStatus === "failed" ? <span className="state-dot danger">失败</span> : <span className="faint">—</span>}</td>
      <td className="col-status desktop-only"><span className={`state-dot ${status.tone}`}>{status.label}</span></td>
      <td className="col-updated desktop-only faint">{relativeTime(paper.updatedAt, now)}</td>
    </tr>;
  };
  const groupedRows = () => {
    const groups = directionOptions.map((direction) => [direction, sortedPapers.filter((paper) =>
      primaryDirection(paper)?.topicId === direction.id)] as const).filter(([, papers]) => papers.length > 0);
    const ungrouped = sortedPapers.filter((paper) => !primaryDirection(paper) ||
      !props.directions.some((direction) => direction.id === primaryDirection(paper)!.topicId));
    return <>
      {groups.map(([direction, papers]) => <React.Fragment key={direction.id}>
        <tr className="group-row"><td colSpan={7}><a href={directionHref(direction.id)}
          onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); props.onNavigate(directionHref(direction.id)); }}>
          {direction.title}</a> <span className="faint">{papers.length}</span></td></tr>
        {papers.map(row)}</React.Fragment>)}
      {ungrouped.length > 0 && <><tr className="group-row"><td colSpan={7}>未归入方向 <span className="faint">{ungrouped.length}</span></td></tr>
        {ungrouped.map(row)}</>}
    </>;
  };
  const title = route.view === "starred" ? "星标论文" : route.view === "unclassified" ? "未归入方向" : route.pending ? "需要处理" : "论文库";
  return <main className="page wide library-page">
    <header className="page-head">
      <div><h1>{title}</h1>
        <p className="muted">{props.papers.length} 篇论文 · 按最近更新排序，别名优先显示；点击任意行进入阅读。</p></div>
    </header>
    {organizeCount > 0 && <a className="notice action" href={organizeHref}
      onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); props.onNavigate(organizeHref); }}>
      <TagIcon size={16} /><span>{organizeCount} 篇论文有待确认的别名与方向建议；可在审核中逐篇确认，或在下方勾选后批量处理</span>
      <b>去审核 →</b></a>}
    <div className="library-toolbar">
      <label className="search-field"><MagnifyingGlassIcon size={16} aria-hidden="true" />
        <input aria-label="搜索论文标题、Alias、作者或研究方向" value={query} onChange={(event) => updateQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") props.onNavigate(href({ query }), true); }}
          placeholder="标题、别名、作者或方向" />
        {query && <button type="button" className="icon-button small" aria-label="清除搜索"
          onClick={() => { setQuery(""); props.onNavigate(href({ query: "" }), true); }}><XIcon size={14} /></button>}
      </label>
      <select className="select" aria-label="研究方向" value={scopeValue} onChange={(event) => {
        const [kind, ...rest] = event.target.value.split(":");
        const id = rest.join(":") || null;
        props.onNavigate(href({ direction: kind === "direction" ? id : null, domain: kind === "domain" ? id : null }));
      }}>
        <option value="">全部方向</option>
        {props.hierarchy.enabled && props.hierarchy.domains.length > 0 && <optgroup label="Domain">
          {props.hierarchy.domains.map((domain) => <option key={domain.id} value={`domain:${domain.id}`}>{domain.title}</option>)}
          <option value="domain:ungrouped">未分组</option></optgroup>}
        <optgroup label="研究方向">{directionOptions.map((direction) =>
          <option key={direction.id} value={`direction:${direction.id}`}>{direction.title} · {direction.primaryCount}</option>)}</optgroup>
      </select>
      {(route.direction || route.domain) && <label className="check-chip"><input type="checkbox" checked={route.relation === "primary"}
        onChange={(event) => props.onNavigate(href({ relation: event.target.checked ? "primary" : "all" }))} />仅 Primary</label>}
      <button type="button" className={`chip${route.view === "starred" ? " on" : ""}`} aria-pressed={route.view === "starred"}
        onClick={() => toggle({ view: "starred", pending: false }, route.view === "starred")}>
        <StarIcon size={14} />星标 · {starredCount}</button>
      <button type="button" className={`chip${route.view === "unclassified" ? " on" : ""}`} aria-pressed={route.view === "unclassified"}
        onClick={() => toggle({ view: "unclassified", pending: false }, route.view === "unclassified")}>未归入方向 · {unclassifiedCount}</button>
      <button type="button" className={`chip${route.pending ? " on" : ""}`} aria-pressed={route.pending}
        onClick={() => toggle({ view: "all", pending: true }, route.pending)}>需要处理 · {attentionCount}</button>
      <span className="grow" />
      <select className="select compact" aria-label="排序方式" value={route.sort}
        onChange={(event) => props.onNavigate(href({ sort: event.target.value as PaperLibraryViewState["sort"] }))}>
        <option value="recent">最近更新</option><option value="year">年份从新到旧</option><option value="title">按名称排序</option>
      </select>
      <div className="segmented" role="group" aria-label="显示方式">
        <button type="button" aria-pressed={route.layout !== "grouped"} onClick={() => props.onNavigate(href({ layout: "list" }))}>列表</button>
        <button type="button" aria-pressed={route.layout === "grouped"} onClick={() => props.onNavigate(href({ layout: "grouped" }))}>按方向</button>
      </div>
    </div>
    {redirectNotice && <p className="notice">{redirectNotice}</p>}
    {props.error && props.papers.length > 0 && <p className="notice warn">{props.error}，正在显示上次成功载入的列表。</p>}
    {invalidDirection ? <div className="card empty-state"><p>这个方向或 Domain 过滤条件无效、已停用，或层级尚未启用。</p>
      <button className="button" onClick={() => props.onNavigate(papersHref({ ...route, direction: null, domain: null }))}>返回全部论文</button></div>
      : props.loading ? <div className="card empty-state" aria-live="polite"><p>正在载入论文目录…</p></div>
        : props.error && props.papers.length === 0 ? <div className="card empty-state"><p>{props.error}</p>
          <button className="button" onClick={() => window.location.reload()}>重新载入</button></div>
          : props.papers.length === 0 ? <div className="card empty-state"><p>还没有论文。点击侧栏的“＋”粘贴 arXiv 链接或公开 PDF 直链。</p></div>
            : sortedPapers.length === 0 ? <div className="card empty-state"><p>当前筛选条件下没有论文。</p>
              <button className="button" onClick={() => props.onNavigate("/papers")}>返回全部论文</button></div>
              : <>
                <table className="data-table paper-table" aria-label="论文目录">
                  <thead><tr><th className="col-select"><input type="checkbox" aria-label="选择当前列表的全部论文"
                    checked={sortedPapers.length > 0 && sortedPapers.every((paper) => selected.has(paper.id))}
                    onChange={(event) => setSelected(event.target.checked ? new Set(sortedPapers.map((paper) => paper.id)) : new Set())} /></th>
                    <th className="col-star"><span className="sr-only">星标</span></th><th>论文</th>
                    <th className="col-direction desktop-only">方向</th><th className="col-code desktop-only">代码</th>
                    <th className="col-status desktop-only">状态</th><th className="col-updated desktop-only">更新</th></tr></thead>
                  <tbody>{route.layout === "grouped" ? groupedRows() : sortedPapers.map(row)}</tbody>
                </table>
                <p className="table-foot">{sortedPapers.length} 篇{sortedPapers.length !== props.papers.length ? ` · 共 ${props.papers.length} 篇` : ""}</p>
              </>}
    {selected.size > 0 && <LibrarySelectionBar paperIds={selected} onClear={() => setSelected(new Set())}
      onDone={async () => { setSelected(new Set()); await props.onChanged(); }} />}
  </main>;
}

// Bulk decisions reuse the recoverable organization batch: only safe pending suggestions of the selected Papers are sent.
function LibrarySelectionBar(props: { paperIds: Set<string>; onClear(): void; onDone(): Promise<void> }) {
  const [queue, setQueue] = useState<OrganizationQueueItem[] | null>(null);
  useEffect(() => {
    let active = true;
    void fetch("/api/paper-organization/queue?view=pending").then(async (response) => {
      if (!response.ok) throw new Error("queue-unavailable");
      return (await response.json() as OrganizationQueueModel).items;
    }).then((items) => { if (active) setQueue(items); }).catch(() => { if (active) setQueue([]); });
    return () => { active = false; };
  }, []);
  const proposalIds = queue ? safeOrganizationProposalIds(queue.filter((item) => props.paperIds.has(item.paper.id))) : [];
  return <div className="selection-bar" role="region" aria-label="批量操作">
    <strong>已选 {props.paperIds.size} 篇</strong>
    <span className="muted">{queue === null ? "正在检查整理建议…" : proposalIds.length > 0
      ? `${proposalIds.length} 条别名与方向建议可批量处理` : "所选论文没有可批量处理的整理建议"}</span>
    {proposalIds.length > 0 && <OrganizationBatchTray key={proposalIds.join("|")} proposalIds={proposalIds} onDone={props.onDone} />}
    <span className="grow" />
    <button type="button" className="button ghost" onClick={props.onClear}>清除选择</button>
  </div>;
}
