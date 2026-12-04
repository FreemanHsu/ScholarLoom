import React, { useEffect, useState } from "react";
import { ArrowUpIcon } from "@phosphor-icons/react/dist/icons/ArrowUp";
import { ChatCircleTextIcon } from "@phosphor-icons/react/dist/icons/ChatCircleText";
import { CircleNotchIcon } from "@phosphor-icons/react/dist/icons/CircleNotch";
import { FileTextIcon } from "@phosphor-icons/react/dist/icons/FileText";
import { GitBranchIcon } from "@phosphor-icons/react/dist/icons/GitBranch";
import { SparkleIcon } from "@phosphor-icons/react/dist/icons/Sparkle";
import { TagIcon } from "@phosphor-icons/react/dist/icons/Tag";
import { TrayIcon } from "@phosphor-icons/react/dist/icons/Tray";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/icons/WarningCircle";

import { isPlainClick, sortDirections } from "./app-shell.js";
import { directionHref, paperHref } from "./browser-navigation.js";
import { paperDisplayName, primaryDirection, relativeTime } from "./library-page.js";
import type { Paper, ResearchDirection } from "./models.js";

export type HomeReviewItem = {
  id: string;
  kind: "organization" | "takeaway" | "version" | "other";
  title: string;
  detail: string;
  href: string;
};

const reviewIcons: Record<HomeReviewItem["kind"], React.ReactNode> = {
  organization: <TagIcon size={16} />,
  takeaway: <SparkleIcon size={16} />,
  version: <GitBranchIcon size={16} />,
  other: <TrayIcon size={16} />,
};

function Link({ href, onNavigate, className, children }: { href: string; onNavigate(href: string): void;
  className?: string; children: React.ReactNode }) {
  return <a href={href} className={className}
    onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); onNavigate(href); }}>{children}</a>;
}

function greeting(now: Date): string {
  const hour = now.getHours();
  return hour < 5 ? "夜深了" : hour < 11 ? "早上好" : hour < 13 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
}

export function ResearchHome(props: {
  papers: Paper[];
  papersLoading: boolean;
  papersError: string | null;
  directions: ResearchDirection[];
  processingPapers: Paper[];
  attentionPapers: Paper[];
  reviewItems: HomeReviewItem[];
  pendingReviewCount: number;
  entryQuestion: string;
  onEntryQuestion(value: string): void;
  onAskEntry(event: React.FormEvent): void;
  onNavigate(href: string): void;
  onImport(): void;
}) {
  const [recentQuestions, setRecentQuestions] = useState<Array<{ id: string; title: string }>>([]);
  useEffect(() => {
    let active = true;
    void fetch("/api/knowledge-conversations?view=active").then(async (response) => {
      if (!response.ok) return;
      const body = await response.json() as { conversations: Array<{ id: string; title: string }> };
      if (active) setRecentQuestions(body.conversations.slice(0, 3));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const now = new Date();
  const recent = props.papers.toSorted((left, right) =>
    String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? ""))).slice(0, 6);
  const directions = sortDirections(props.directions).slice(0, 8);
  const maxCount = Math.max(1, ...directions.map((direction) => direction.primaryCount));
  const codeCount = props.papers.filter((paper) => paper.codeStatus === "ready").length;
  return <main className="page home-page">
    <header className="home-greeting">
      <p className="muted">{now.toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })}</p>
      <h1>{greeting(now)}，今天从哪里继续？</h1>
      {props.papers.length > 0 && <p className="home-stats">
        <span><b>{props.papers.length}</b> 篇论文</span>
        <span><b>{props.directions.length}</b> 个研究方向</span>
        <span><b>{codeCount}</b> 个关联代码库</span>
        <span><b>{props.pendingReviewCount}</b> 项待审核</span>
      </p>}
    </header>

    <form className="ask-box" onSubmit={props.onAskEntry}>
      <ChatCircleTextIcon size={19} aria-hidden="true" />
      <input aria-label="向知识库提问" value={props.entryQuestion} onChange={(event) => props.onEntryQuestion(event.target.value)}
        placeholder="向知识库提问，例如：仿真数据能否替代真实机器人数据训练操作策略？" />
      <button className="button primary" disabled={!props.entryQuestion.trim()}><ArrowUpIcon size={15} />提问</button>
    </form>
    {recentQuestions.length > 0 && <div className="recent-questions" aria-label="最近的问答">
      {recentQuestions.map((question) => <Link key={question.id} className="chip-link"
        href={`/questions/${encodeURIComponent(question.id)}`} onNavigate={props.onNavigate}>{question.title}</Link>)}
    </div>}

    {props.papersError && props.papers.length > 0 && <p className="notice warn">{props.papersError}，正在显示上次成功载入的列表。</p>}

    <div className="home-grid">
      <div className="home-main">
        {props.processingPapers.length > 0 && <section className="home-section">
          <div className="section-title"><h2>后台处理中</h2></div>
          <div className="card list">{props.processingPapers.slice(0, 4).map((paper) =>
            <Link key={paper.id} className="list-row" href={paperHref(paper.id)} onNavigate={props.onNavigate}>
              <span className="row-icon tone-info"><CircleNotchIcon size={16} className="spin" /></span>
              <span className="row-main"><span className="row-title">{paperDisplayName(paper)}</span>
                <span className="row-sub">{Math.round((paper.processing?.progress ?? 0) * 100)}% · 精读生成中</span></span>
            </Link>)}</div>
        </section>}
        <section className="home-section">
          <div className="section-title"><h2>最近更新</h2>
            <Link href="/papers" onNavigate={props.onNavigate}>全部论文 →</Link></div>
          {props.papersError && props.papers.length === 0 ? <div className="card empty-state"><p>{props.papersError}</p></div>
            : props.papersLoading && props.papers.length === 0 ? <div className="card empty-state"><p>正在载入论文…</p></div>
              : props.papers.length === 0 ? <div className="card empty-state"><p>还没有论文。</p>
                <button className="button primary" onClick={props.onImport}>导入第一篇</button></div>
                : <div className="card list">{recent.map((paper) => {
                  const primary = primaryDirection(paper);
                  return <Link key={paper.id} className="list-row" href={paperHref(paper.id)} onNavigate={props.onNavigate}>
                    <span className="row-icon"><FileTextIcon size={16} /></span>
                    <span className="row-main"><span className="row-title">{paperDisplayName(paper)}</span>
                      <span className="row-sub">{paper.preferredAlias ? `${paper.title} · ` : ""}{paper.authors.slice(0, 2).join(", ")}
                        {paper.authors.length > 2 ? " 等" : ""}</span></span>
                    {primary ? <span className="tag direction desktop-only">{primary.title}</span>
                      : <span className="tag desktop-only">未归入方向</span>}
                    <span className="row-meta desktop-only">{relativeTime(paper.updatedAt, now)}</span>
                  </Link>;
                })}</div>}
        </section>
      </div>
      <aside className="home-side">
        <section className="home-section">
          <div className="section-title"><h2>需要你判断</h2>
            {props.pendingReviewCount > 0 && <Link href="/reviews" onNavigate={props.onNavigate}>打开审核 →</Link>}</div>
          {props.reviewItems.length === 0 && props.attentionPapers.length === 0
            ? <div className="card empty-state compact"><p>当前没有待审核事项。</p></div>
            : <div className="card list">
              {props.attentionPapers.slice(0, 2).map((paper) =>
                <Link key={`attention:${paper.id}`} className="list-row" href={paperHref(paper.id)} onNavigate={props.onNavigate}>
                  <span className="row-icon tone-danger"><WarningCircleIcon size={16} /></span>
                  <span className="row-main"><span className="row-title">{paperDisplayName(paper)}</span>
                    <span className="row-sub">{paper.processing?.error?.message ?? "处理失败或中断，需要恢复"}</span></span>
                </Link>)}
              {props.reviewItems.slice(0, 5).map((item) =>
                <Link key={item.id} className="list-row" href={item.href} onNavigate={props.onNavigate}>
                  <span className={`row-icon tone-${item.kind}`}>{reviewIcons[item.kind]}</span>
                  <span className="row-main"><span className="row-title">{item.title}</span>
                    <span className="row-sub">{item.detail}</span></span>
                </Link>)}
            </div>}
        </section>
        {directions.length > 0 && <section className="home-section">
          <div className="section-title"><h2>研究方向</h2>
            <Link href="/papers?layout=grouped" onNavigate={props.onNavigate}>按方向浏览 →</Link></div>
          <div className="card direction-bars">{directions.map((direction) =>
            <Link key={direction.id} className="direction-bar" href={directionHref(direction.id)} onNavigate={props.onNavigate}>
              <span className="label">{direction.title}</span>
              <span className="bar" aria-hidden="true"><i style={{ width: `${Math.round(direction.primaryCount / maxCount * 100)}%` }} /></span>
              <span className="count">{direction.primaryCount}</span>
            </Link>)}</div>
        </section>}
      </aside>
    </div>
  </main>;
}
