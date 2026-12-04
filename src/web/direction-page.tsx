import React, { useEffect, useState } from "react";
import { CodeIcon } from "@phosphor-icons/react/dist/icons/Code";
import { FileTextIcon } from "@phosphor-icons/react/dist/icons/FileText";
import { HashIcon } from "@phosphor-icons/react/dist/icons/Hash";
import { PencilSimpleIcon } from "@phosphor-icons/react/dist/icons/PencilSimple";
import { StarIcon } from "@phosphor-icons/react/dist/icons/Star";
import { XIcon } from "@phosphor-icons/react/dist/icons/X";

import { isPlainClick } from "./app-shell.js";
import { directionHref, paperHref, papersHref, type DirectionTab } from "./browser-navigation.js";
import { paperDisplayName, primaryDirection } from "./library-page.js";
import type { DirectionHierarchyModel, Paper, ResearchDirection, TopicKnowledgeModel } from "./models.js";
import { SummaryMarkdown } from "./summary-markdown.js";

export const topicKnowledgeLabels: Record<string, string> = {
  "Map of concepts": "概念图",
  "Schools of thought and disagreements": "流派与分歧",
  "Open questions": "开放问题",
  "Syntheses": "综合认识",
  "Suggested reading path": "建议阅读路径",
};

// Direction Scope is Markdown whose "### Excludes" heading separates inclusion from exclusion.
export function splitDirectionScope(scope: string): { includes: string; excludes: string } {
  const [includes = "", ...rest] = scope.split(/^#{2,4}\s*Excludes\s*$/im);
  return { includes: includes.trim(), excludes: rest.join("\n").trim() };
}

function Markdown({ markdown }: { markdown: string }) {
  return <SummaryMarkdown markdown={markdown} pageCount={0} onOpenEvidence={() => undefined} />;
}

export function DirectionPage(props: {
  topicId: string;
  tab: DirectionTab;
  directions: ResearchDirection[];
  directionsLoaded: boolean;
  hierarchy: DirectionHierarchyModel;
  papers: Paper[];
  onNavigate(href: string, replace?: boolean): void;
  onToggleStar(paperId: string, starred: boolean): Promise<void>;
  renderManager(direction: ResearchDirection): React.ReactNode;
  renderKnowledgeEditor(direction: ResearchDirection, onClose: () => void): React.ReactNode;
}) {
  const direction = props.directions.find((candidate) => candidate.id === props.topicId) ?? null;
  const [managerOpen, setManagerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [missing, setMissing] = useState(false);
  useEffect(() => { setManagerOpen(false); setEditorOpen(false); setMissing(false); }, [props.topicId]);
  useEffect(() => {
    if (!managerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !editorOpen) setManagerOpen(false); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [managerOpen, editorOpen]);
  useEffect(() => {
    if (direction || !props.directionsLoaded) return;
    let active = true;
    void fetch(`/api/directions/${encodeURIComponent(props.topicId)}/resolve`).then(async (response) => {
      if (!response.ok) throw new Error("direction-not-found");
      return response.json() as Promise<{ canonicalId: string }>;
    }).then((resolved) => {
      if (!active) return;
      if (resolved.canonicalId !== props.topicId) props.onNavigate(directionHref(resolved.canonicalId, props.tab), true);
      else setMissing(true);
    }).catch(() => { if (active) setMissing(true); });
    return () => { active = false; };
  }, [direction?.id, props.directionsLoaded, props.topicId]);

  if (!direction) {
    return <main className="page narrow">{missing
      ? <div className="card empty-state"><p>找不到这个研究方向，它可能已被合并或停用。</p>
        <button className="button" onClick={() => props.onNavigate("/papers?layout=grouped")}>按方向浏览论文库</button></div>
      : <div className="card empty-state" aria-live="polite"><p>正在载入研究方向…</p></div>}</main>;
  }

  const assigned = props.papers.filter((paper) => paper.directions.some((item) => item.topicId === direction.id));
  const primary = assigned.filter((paper) => primaryDirection(paper)?.topicId === direction.id);
  const secondary = assigned.filter((paper) => primaryDirection(paper)?.topicId !== direction.id);
  const scope = splitDirectionScope(direction.scope);
  const lead = scope.includes.split(/\n\s*\n/)[0] ?? "";
  const domain = props.hierarchy.enabled
    ? props.hierarchy.domains.find((candidate) => candidate.id === direction.parentDomainId) ?? null : null;
  const tab = (key: DirectionTab, label: string, count?: number) => <a key={key} href={directionHref(direction.id, key)}
    aria-current={props.tab === key ? "page" : undefined}
    onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); props.onNavigate(directionHref(direction.id, key), true); }}>
    {label}{count !== undefined && <span className="count">{count}</span>}</a>;
  const paperRow = (paper: Paper) => {
    const target = paperHref(paper.id);
    return <div key={paper.id} className="list-row">
      <span className="row-icon"><FileTextIcon size={16} /></span>
      <a className="row-main" href={target}
        onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); props.onNavigate(target); }}>
        <span className="row-title">{paperDisplayName(paper)}</span>
        <span className="row-sub">{paper.preferredAlias ? `${paper.title} · ` : ""}{paper.authors.slice(0, 2).join(", ")}
          {paper.authors.length > 2 ? " 等" : ""} · {paper.year}</span></a>
      {paper.codeStatus === "ready" && <span className="tag desktop-only"><CodeIcon size={13} />代码</span>}
      <button type="button" className={`star-toggle${paper.starred ? " on" : ""}`} aria-pressed={paper.starred}
        aria-label={paper.starred ? `取消星标：${paperDisplayName(paper)}` : `加星标：${paperDisplayName(paper)}`}
        onClick={() => void props.onToggleStar(paper.id, !paper.starred).catch(() => undefined)}>
        <StarIcon size={16} weight={paper.starred ? "fill" : "regular"} /></button>
    </div>;
  };

  return <main className="page direction-page">
    <header className="direction-head">
      <span className="direction-icon" aria-hidden="true"><HashIcon size={22} /></span>
      <div className="direction-title">
        <h1>{direction.title}</h1>
        <div className="tag-row">
          {domain && <span className="tag">Domain · {domain.title}</span>}
          {direction.usageLevel === "knowledge-ready" && <span className="tag ok">知识可检索</span>}
          {direction.aliases.map((alias) => <span key={alias} className="tag">{alias}</span>)}
        </div>
      </div>
      <div className="head-actions">
        <a className="button ghost" href={papersHref({ view: "all", direction: direction.id, relation: "all", pending: false,
          query: "", sort: "recent" })} onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          props.onNavigate(papersHref({ view: "all", direction: direction.id, relation: "all", pending: false, query: "", sort: "recent" }));
        }}>在论文库中筛选</a>
        <button type="button" className="button" onClick={() => setManagerOpen(true)}><PencilSimpleIcon size={15} />管理方向</button>
      </div>
    </header>
    {lead && <div className="direction-lead"><Markdown markdown={lead} /></div>}
    <nav className="tabs" aria-label="方向内容">
      {tab("papers", "论文", assigned.length)}{tab("knowledge", "主题知识")}{tab("scope", "范围与边界")}
    </nav>
    {props.tab === "papers" && (assigned.length === 0
      ? <div className="card empty-state"><p>这个方向还没有论文。可以在论文页的“别名与方向”中把论文归入这里。</p></div>
      : <>
        <section className="direction-section"><div className="section-title"><h2>Primary · {primary.length}</h2></div>
          {primary.length ? <div className="card list">{primary.map(paperRow)}</div>
            : <p className="muted">没有以此为 Primary 的论文。</p>}</section>
        {secondary.length > 0 && <section className="direction-section"><div className="section-title"><h2>Secondary · {secondary.length}</h2></div>
          <div className="card list">{secondary.map(paperRow)}</div></section>}
      </>)}
    {props.tab === "knowledge" && <TopicKnowledgeView direction={direction} onEdit={() => setEditorOpen(true)} />}
    {props.tab === "scope" && <section className="card padded prose-card">
      <h2>包含</h2><Markdown markdown={scope.includes || "未填写"} />
      {scope.excludes && <><h2>排除边界</h2><Markdown markdown={scope.excludes} /></>}
    </section>}
    {managerOpen && <div className="sheet-backdrop" role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) setManagerOpen(false); }}>
      <aside className="side-sheet" role="dialog" aria-modal="true" aria-label={`管理方向：${direction.title}`}>
        <header><h2>管理方向</h2><button type="button" className="icon-button" aria-label="关闭"
          onClick={() => setManagerOpen(false)}><XIcon size={17} /></button></header>
        <div className="side-sheet-body">{props.renderManager(direction)}</div>
      </aside>
    </div>}
    {editorOpen && props.renderKnowledgeEditor(direction, () => setEditorOpen(false))}
  </main>;
}

function TopicKnowledgeView({ direction, onEdit }: { direction: ResearchDirection; onEdit(): void }) {
  const [model, setModel] = useState<TopicKnowledgeModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setModel(null);
    setError(null);
    void fetch(`/api/directions/${encodeURIComponent(direction.id)}/knowledge`).then(async (response) => {
      if (!response.ok) throw new Error("主题知识暂时不可用。");
      return response.json() as Promise<TopicKnowledgeModel>;
    }).then((knowledge) => { if (active) setModel(knowledge); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "主题知识暂时不可用。"); });
    return () => { active = false; };
  }, [direction.id, direction.revisionId]);
  if (error) return <div className="card empty-state"><p>{error}</p></div>;
  if (!model) return <div className="card empty-state" aria-live="polite"><p>正在载入主题知识…</p></div>;
  const sections = Object.entries(topicKnowledgeLabels).filter(([heading]) => model.sections[heading]?.trim());
  return <section className="topic-knowledge-view">
    <div className="knowledge-status">
      <span className={`tag ${model.usageLevel === "knowledge-ready" ? "ok" : ""}`}>
        {model.usageLevel === "knowledge-ready" ? "已进入知识问答检索" : "仅用于分类"}</span>
      {model.usageLevel === "knowledge-ready" && !model.indexed && <span className="tag warn">索引更新中</span>}
      {model.drifted && <span className="tag warn">检测到外部编辑，需重新确认</span>}
      <span className="muted">来源 {model.provenance.length} 条已确认内容</span>
      <span className="grow" />
      <button type="button" className="button" onClick={onEdit}><PencilSimpleIcon size={15} />编辑主题知识</button>
    </div>
    {sections.length === 0
      ? <div className="card empty-state"><p>还没有整理主题知识。可以基于本方向论文的精读与已确认 Takeaway 编写概念图、分歧与开放问题。</p></div>
      : sections.map(([heading, label]) => <article key={heading} className="card padded prose-card">
        <h2>{label}</h2><Markdown markdown={model.sections[heading]!} /></article>)}
  </section>;
}
