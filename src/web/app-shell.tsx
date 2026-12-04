import React, { useEffect, useMemo, useRef, useState } from "react";
import { BooksIcon } from "@phosphor-icons/react/dist/icons/Books";
import { CaretDownIcon } from "@phosphor-icons/react/dist/icons/CaretDown";
import { CaretRightIcon } from "@phosphor-icons/react/dist/icons/CaretRight";
import { ChatCircleTextIcon } from "@phosphor-icons/react/dist/icons/ChatCircleText";
import { CircleNotchIcon } from "@phosphor-icons/react/dist/icons/CircleNotch";
import { FileTextIcon } from "@phosphor-icons/react/dist/icons/FileText";
import { GearIcon } from "@phosphor-icons/react/dist/icons/Gear";
import { HashIcon } from "@phosphor-icons/react/dist/icons/Hash";
import { HouseIcon } from "@phosphor-icons/react/dist/icons/House";
import { ListIcon } from "@phosphor-icons/react/dist/icons/List";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/icons/MagnifyingGlass";
import { PlusIcon } from "@phosphor-icons/react/dist/icons/Plus";
import { SidebarSimpleIcon } from "@phosphor-icons/react/dist/icons/SidebarSimple";
import { StackIcon } from "@phosphor-icons/react/dist/icons/Stack";
import { TrayIcon } from "@phosphor-icons/react/dist/icons/Tray";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/icons/WarningCircle";
import { XIcon } from "@phosphor-icons/react/dist/icons/X";

import { directionHref, paperHref, type BrowserRoute } from "./browser-navigation.js";

export type ShellPaper = {
  id: string;
  title: string;
  authors: string[];
  year: number;
  arxivId?: string;
  preferredAlias: string | null;
  aliases: Array<{ name: string }>;
  starred: boolean;
  updatedAt?: string;
  directions: Array<{ topicId: string; title: string; role: "primary" | "secondary" }>;
};
export type ShellDirection = { id: string; title: string; aliases: string[]; primaryCount: number; parentDomainId: string | null };
export type ShellDomain = { id: string; title: string; primaryCount: number };
export type Crumb = { label: string; href?: string };

const collapsedDirectionCount = 7;
const starredLimit = 10;

export function isPlainClick(event: React.MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function ShellLink({ href, onNavigate, className, title, children }: { href: string; onNavigate(href: string): void;
  className?: string; title?: string; children: React.ReactNode }) {
  return <a href={href} className={className} title={title}
    onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); onNavigate(href); }}>{children}</a>;
}

export function sortDirections<T extends ShellDirection>(directions: T[]): T[] {
  return directions.toSorted((left, right) => right.primaryCount - left.primaryCount ||
    left.title.localeCompare(right.title, "zh-CN"));
}

export function AppSidebar(props: {
  route: BrowserRoute;
  papers: ShellPaper[];
  directions: ShellDirection[];
  domains: ShellDomain[];
  hierarchyEnabled: boolean;
  pendingReviewCount: number;
  processingCount: number;
  attentionCount: number;
  onNavigate(href: string): void;
  onOpenPalette(): void;
  onImport(): void;
  onCollapse(): void;
  onCloseDrawer(): void;
  onCreateDirection(): void;
}) {
  const { route } = props;
  const [showAllDirections, setShowAllDirections] = useState(() =>
    window.localStorage.getItem("scholarloom:sidebar:all-directions") === "1");
  const toggleDirections = () => setShowAllDirections((value) => {
    window.localStorage.setItem("scholarloom:sidebar:all-directions", value ? "0" : "1");
    return !value;
  });
  const sorted = sortDirections(props.directions);
  const currentDirectionId = route.name === "direction" ? route.topicId : null;
  const visibleDirections = showAllDirections ? sorted : sorted.filter((direction, index) =>
    index < collapsedDirectionCount || direction.id === currentDirectionId);
  const unclassifiedCount = props.papers.filter((paper) =>
    !paper.directions.some((direction) => direction.role === "primary")).length;
  const starred = props.papers.filter((paper) => paper.starred)
    .toSorted((left, right) => String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? "")));
  const currentPaperId = route.name === "paper" ? route.paperId : null;
  const top = (name: BrowserRoute["name"], ...aliases: Array<BrowserRoute["name"]>) =>
    route.name === name || aliases.includes(route.name) ? " active" : "";
  const libraryFilter = route.name === "papers" ? route.view : null;
  const directionLink = (direction: ShellDirection, nested = false) =>
    <ShellLink key={direction.id} href={directionHref(direction.id)} onNavigate={props.onNavigate} title={direction.title}
      className={`sidebar-item sub${nested ? " nested" : ""}${currentDirectionId === direction.id ? " active" : ""}`}>
      <HashIcon size={14} /><span className="label">{direction.title}</span><span className="count">{direction.primaryCount}</span>
    </ShellLink>;

  return <aside className="app-sidebar" aria-label="ScholarLoom 导航">
    <div className="sidebar-head">
      <ShellLink href="/" onNavigate={props.onNavigate} className="sidebar-brand"><span className="brand-mark">S</span>ScholarLoom</ShellLink>
      <button type="button" className="icon-button desktop-only" aria-label="收起侧栏" title="收起侧栏 ( [ )"
        onClick={props.onCollapse}><SidebarSimpleIcon size={17} /></button>
      <button type="button" className="icon-button mobile-only" aria-label="关闭导航" onClick={props.onCloseDrawer}>
        <XIcon size={17} /></button>
    </div>
    <div className="sidebar-tools">
      <button type="button" className="sidebar-search" onClick={props.onOpenPalette}>
        <MagnifyingGlassIcon size={15} /><span>搜索</span><kbd>⌘K</kbd></button>
      <button type="button" className="sidebar-import" aria-label="导入论文" title="导入论文" onClick={props.onImport}>
        <PlusIcon size={16} /></button>
    </div>
    <div className="sidebar-scroll">
      <nav className="sidebar-nav" aria-label="主要导航">
        <ShellLink href="/" onNavigate={props.onNavigate} className={`sidebar-item${top("home")}`}>
          <HouseIcon size={17} /><span className="label">首页</span></ShellLink>
        <ShellLink href="/questions" onNavigate={props.onNavigate} className={`sidebar-item${top("questions")}`}>
          <ChatCircleTextIcon size={17} /><span className="label">知识问答</span></ShellLink>
        <ShellLink href="/papers" onNavigate={props.onNavigate}
          className={`sidebar-item${libraryFilter === "all" ? " active" : ""}`}>
          <BooksIcon size={17} /><span className="label">论文库</span><span className="count">{props.papers.length}</span></ShellLink>
        <ShellLink href="/reviews" onNavigate={props.onNavigate} className={`sidebar-item${top("reviews", "paper-organization")}`}>
          <TrayIcon size={17} /><span className="label">审核</span>
          {props.pendingReviewCount > 0 && <span className="badge-count">{props.pendingReviewCount}</span>}</ShellLink>
      </nav>

      <section className="sidebar-section" aria-label="研究方向">
        <div className="sidebar-section-title"><span>研究方向</span>
          <button type="button" className="icon-button small" aria-label="新建研究方向" title="新建研究方向"
            onClick={props.onCreateDirection}><PlusIcon size={13} /></button></div>
        {props.hierarchyEnabled && props.domains.length > 0
          ? props.domains.map((domain) => {
            const children = sorted.filter((direction) => direction.parentDomainId === domain.id);
            return <div key={domain.id} className="sidebar-domain">
              <div className="sidebar-domain-title"><span className="label">{domain.title}</span>
                <span className="count">{domain.primaryCount}</span></div>
              {children.map((direction) => directionLink(direction, true))}
            </div>;
          }).concat(sorted.some((direction) => !direction.parentDomainId)
            ? [<div key="ungrouped" className="sidebar-domain"><div className="sidebar-domain-title"><span className="label">未分组</span></div>
              {sorted.filter((direction) => !direction.parentDomainId).map((direction) => directionLink(direction, true))}</div>]
            : [])
          : <>
            {visibleDirections.map((direction) => directionLink(direction))}
            {sorted.length > collapsedDirectionCount && <button type="button" className="sidebar-item sub muted"
              aria-expanded={showAllDirections} onClick={toggleDirections}>
              {showAllDirections ? <CaretDownIcon size={13} /> : <CaretRightIcon size={13} />}
              <span className="label">{showAllDirections ? "收起" : `全部 ${sorted.length} 个方向`}</span></button>}
          </>}
        <ShellLink href="/papers?view=unclassified" onNavigate={props.onNavigate}
          className={`sidebar-item sub${libraryFilter === "unclassified" ? " active" : ""}`}>
          <StackIcon size={14} /><span className="label">未归入方向</span><span className="count">{unclassifiedCount}</span></ShellLink>
      </section>

      {starred.length > 0 && <section className="sidebar-section" aria-label="星标论文">
        <div className="sidebar-section-title"><span>星标</span></div>
        {starred.slice(0, starredLimit).map((paper) => <ShellLink key={paper.id} href={paperHref(paper.id)}
          onNavigate={props.onNavigate} title={paper.title}
          className={`sidebar-item sub${currentPaperId === paper.id ? " active" : ""}`}>
          <FileTextIcon size={14} /><span className="label">{paper.preferredAlias ?? paper.title}</span></ShellLink>)}
        {starred.length > starredLimit && <ShellLink href="/papers?view=starred" onNavigate={props.onNavigate}
          className={`sidebar-item sub muted${libraryFilter === "starred" ? " active" : ""}`}>
          <CaretRightIcon size={13} /><span className="label">全部 {starred.length} 篇星标</span></ShellLink>}
      </section>}
    </div>
    <div className="sidebar-foot">
      {props.attentionCount > 0
        ? <ShellLink href="/papers?pending=true" onNavigate={props.onNavigate} className="sidebar-item attention">
          <WarningCircleIcon size={16} /><span className="label">{props.attentionCount} 项需要处理</span></ShellLink>
        : props.processingCount > 0
          ? <ShellLink href="/papers" onNavigate={props.onNavigate} className="sidebar-item">
            <CircleNotchIcon size={16} className="spin" /><span className="label">后台处理中</span>
            <span className="count">{props.processingCount}</span></ShellLink>
          : <div className="sidebar-item static"><span className="status-dot" aria-hidden="true" /><span className="label">后台任务空闲</span></div>}
      <ShellLink href="/settings" onNavigate={props.onNavigate} className={`sidebar-item${top("settings")}`}>
        <GearIcon size={17} /><span className="label">设置</span></ShellLink>
    </div>
  </aside>;
}

export function AppTopbar(props: {
  crumbs: Crumb[];
  actions?: React.ReactNode;
  // Pages with their own commands render them into this element through a portal.
  actionsRef?(element: HTMLDivElement | null): void;
  sidebarCollapsed: boolean;
  onExpandSidebar(): void;
  onOpenDrawer(): void;
  onNavigate(href: string): void;
}) {
  return <header className="app-topbar">
    <button type="button" className="icon-button mobile-only" aria-label="打开导航" onClick={props.onOpenDrawer}>
      <ListIcon size={18} /></button>
    {props.sidebarCollapsed && <button type="button" className="icon-button desktop-only" aria-label="展开侧栏"
      title="展开侧栏 ( [ )" onClick={props.onExpandSidebar}><SidebarSimpleIcon size={17} /></button>}
    <nav className="breadcrumbs" aria-label="当前位置">
      {props.crumbs.map((crumb, index) => {
        const last = index === props.crumbs.length - 1;
        return <React.Fragment key={`${index}:${crumb.label}`}>
          {index > 0 && <span className="crumb-separator" aria-hidden="true">/</span>}
          {crumb.href && !last
            ? <ShellLink href={crumb.href} onNavigate={props.onNavigate} className="crumb">{crumb.label}</ShellLink>
            : <span className={`crumb${last ? " current" : ""}`} aria-current={last ? "page" : undefined}>{crumb.label}</span>}
        </React.Fragment>;
      })}
    </nav>
    <div className="topbar-actions" ref={props.actionsRef}>{props.actions}</div>
  </header>;
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase();
}

function paperScore(paper: ShellPaper, query: string): number {
  const names = [paper.preferredAlias ?? "", ...paper.aliases.map((alias) => alias.name)].map(normalize);
  const title = normalize(paper.title);
  if (names.some((name) => name === query)) return 0;
  if (names.some((name) => name.startsWith(query)) || title.startsWith(query)) return 1;
  if (names.some((name) => name.includes(query)) || title.includes(query)) return 2;
  if (normalize(paper.arxivId ?? "").includes(query)) return 2;
  if (paper.authors.some((author) => normalize(author).includes(query))) return 3;
  return -1;
}

function Highlight({ text, query }: { text: string; query: string }) {
  const index = query ? normalize(text).indexOf(query) : -1;
  if (index < 0) return <>{text}</>;
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + query.length)}</mark>{text.slice(index + query.length)}</>;
}

type PaletteOption = { key: string; group: string; icon: React.ReactNode; label: React.ReactNode; hint?: React.ReactNode; run(): void };

// A modal side sheet that closes on Escape, on the close button, or on a backdrop click.
export function SideSheet(props: { label: string; title: string; wide?: boolean; bodyClassName?: string;
  onClose(): void; children: React.ReactNode }) {
  const sheetRef = useRef<HTMLElement>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  useEffect(() => {
    sheetRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose.current(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return <div className="sheet-backdrop" role="presentation"
    onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}>
    <aside className={`side-sheet${props.wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={props.label}
      tabIndex={-1} ref={sheetRef}>
      <header><h2>{props.title}</h2><button type="button" className="icon-button" aria-label="关闭"
        onClick={props.onClose}><XIcon size={17} /></button></header>
      <div className={`side-sheet-body${props.bodyClassName ? ` ${props.bodyClassName}` : ""}`}>{props.children}</div>
    </aside>
  </div>;
}

export function CommandPalette(props: {
  papers: ShellPaper[];
  directions: ShellDirection[];
  onClose(): void;
  onNavigate(href: string): void;
  onAsk(question: string): void;
  onImport(): void;
}) {
  const [input, setInput] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const query = normalize(input.trim());
  const options = useMemo<PaletteOption[]>(() => {
    const go = (href: string) => () => { props.onClose(); props.onNavigate(href); };
    const result: PaletteOption[] = [];
    if (query) result.push({ key: "ask", group: "提问", icon: <ChatCircleTextIcon size={16} />,
      label: <>向知识库提问：“{input.trim()}”</>, hint: <kbd>⌘↵</kbd>,
      run: () => { props.onClose(); props.onAsk(input.trim()); } });
    const papers = query
      ? props.papers.map((paper) => ({ paper, score: paperScore(paper, query) })).filter((item) => item.score >= 0)
        .toSorted((left, right) => left.score - right.score).slice(0, 8).map((item) => item.paper)
      : props.papers.toSorted((left, right) => String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? ""))).slice(0, 5);
    for (const paper of papers) {
      result.push({ key: `paper:${paper.id}`, group: query ? "论文" : "最近", icon: <FileTextIcon size={16} />,
        label: <><Highlight text={paper.preferredAlias ?? paper.title} query={query} />
          {paper.preferredAlias && <small><Highlight text={paper.title} query={query} /></small>}</>,
        run: go(paperHref(paper.id)) });
    }
    if (query) {
      for (const direction of props.directions.filter((candidate) =>
        [candidate.title, ...candidate.aliases].some((name) => normalize(name).includes(query))).slice(0, 5)) {
        result.push({ key: `direction:${direction.id}`, group: "研究方向", icon: <HashIcon size={16} />,
          label: <><Highlight text={direction.title} query={query} /><small>{direction.primaryCount} 篇</small></>,
          run: go(directionHref(direction.id)) });
      }
    } else {
      result.push(
        { key: "import", group: "操作", icon: <PlusIcon size={16} />, label: "导入论文",
          run: () => { props.onClose(); props.onImport(); } },
        { key: "reviews", group: "操作", icon: <TrayIcon size={16} />, label: "打开审核", run: go("/reviews") },
        { key: "library", group: "操作", icon: <BooksIcon size={16} />, label: "打开论文库", run: go("/papers") },
        { key: "questions", group: "操作", icon: <ChatCircleTextIcon size={16} />, label: "打开知识问答", run: go("/questions") },
      );
    }
    return result;
  }, [query, input, props.papers, props.directions]);
  useEffect(() => setSelected(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-option-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); props.onClose(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); setSelected((value) => Math.min(options.length - 1, value + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setSelected((value) => Math.max(0, value - 1)); }
    else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const option = (event.metaKey || event.ctrlKey) && query ? options[0] : options[selected];
      option?.run();
    }
  };
  let previousGroup = "";
  return <div className="overlay-backdrop palette-backdrop" role="presentation"
    onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}>
    <div className="command-palette" role="dialog" aria-modal="true" aria-label="搜索与命令" onKeyDown={onKeyDown}>
      <div className="palette-input"><MagnifyingGlassIcon size={18} />
        <input ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)}
          placeholder="搜索论文、方向，或输入问题直接提问…" aria-label="搜索论文、方向或提问"
          role="combobox" aria-expanded="true" aria-controls="palette-results"
          aria-activedescendant={options[selected] ? `palette-option-${selected}` : undefined} />
        <kbd>Esc</kbd></div>
      <div className="palette-results" id="palette-results" role="listbox" ref={listRef}>
        {options.length === 0 && <p className="palette-empty">没有匹配的论文或方向</p>}
        {options.map((option, index) => {
          const header = option.group !== previousGroup ? <div className="palette-group">{option.group}</div> : null;
          previousGroup = option.group;
          return <React.Fragment key={option.key}>{header}
            <div id={`palette-option-${index}`} data-option-index={index} role="option" aria-selected={index === selected}
              className={`palette-option${index === selected ? " selected" : ""}`}
              onMouseMove={() => setSelected(index)} onClick={() => option.run()}>
              {option.icon}<span className="palette-label">{option.label}</span>{option.hint}
            </div></React.Fragment>;
        })}
      </div>
      <div className="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>↵</kbd> 打开</span>
        <span><kbd>⌘</kbd><kbd>↵</kbd> 向知识库提问</span></div>
    </div>
  </div>;
}

export function ImportDialog(props: {
  reference: string;
  busy: boolean;
  error: string | null;
  canRetrySource: boolean;
  status?: string | null;
  onReference(value: string): void;
  onSubmit(event: React.FormEvent): void;
  onRetrySource(): void;
  onClose(): void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  return <div className="overlay-backdrop" role="presentation"
    onMouseDown={(event) => { if (event.target === event.currentTarget && !props.busy) props.onClose(); }}>
    <form className="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-dialog-title"
      onSubmit={props.onSubmit} onKeyDown={(event) => { if (event.key === "Escape" && !props.busy) props.onClose(); }}>
      <h2 id="import-dialog-title">导入论文</h2>
      <p>粘贴 arXiv 链接、arXiv ID 或公开 PDF 直链。导入后会在后台生成精读，并提出别名与方向建议。</p>
      <label className="sr-only" htmlFor="global-paper-reference">arXiv 或 PDF 直链</label>
      <input ref={inputRef} id="global-paper-reference" value={props.reference}
        disabled={Boolean(props.status)}
        onChange={(event) => props.onReference(event.target.value)}
        placeholder="https://arxiv.org/abs/… 或 https://example.org/paper.pdf" />
      <small>已存在的论文会直接打开，不会重复导入。</small>
      {props.status && <p role="status">{props.status}</p>}
      {props.error && <p className="form-error" role="alert">{props.error}</p>}
      <div className="dialog-actions">
        {props.canRetrySource && <button type="button" className="button" disabled={props.busy}
          onClick={props.onRetrySource}>重试此来源</button>}
        <span className="grow" />
        <button type="button" className="button" disabled={props.busy} onClick={props.onClose}>{props.status ? "关闭" : "取消"}</button>
        {!props.status && <button type="submit" className="button primary" disabled={props.busy || !props.reference.trim()}>
          {props.busy ? "正在识别…" : "导入并阅读"}</button>}
      </div>
    </form>
  </div>;
}
