import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpIcon } from "@phosphor-icons/react/dist/icons/ArrowUp";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/icons/CheckCircle";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/dist/icons/ClockCounterClockwise";
import { InfoIcon } from "@phosphor-icons/react/dist/icons/Info";
import { PlusIcon } from "@phosphor-icons/react/dist/icons/Plus";
import { WarningIcon } from "@phosphor-icons/react/dist/icons/Warning";

import { isPlainClick } from "./app-shell.js";
import { ConversationMessageBody } from "./conversation-message.js";
import { relativeTime } from "./library-page.js";
import type { KnowledgeAttempt, KnowledgeConversationDetail, KnowledgeConversationSummary } from "./models.js";

type KnowledgeMessage = KnowledgeConversationDetail["messages"][number];
type EvidenceReceipt = KnowledgeMessage["evidenceReceipts"][number];

export function KnowledgeQuestionPage(props: {
  conversations: KnowledgeConversationSummary[];
  conversation: KnowledgeConversationDetail | null;
  selectedConversationId: string | null;
  question: string;
  attempt: KnowledgeAttempt | null;
  error: string | null;
  actionsSlot: HTMLElement | null;
  onQuestion(value: string): void;
  onSubmit(event: React.FormEvent): void;
  onCancel(): void;
  onNavigate(href: string): void;
  onNew(): void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sourceMessageId, setSourceMessageId] = useState<string | null>(null);
  const [openReceiptId, setOpenReceiptId] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const attemptMatchesRoute = props.selectedConversationId
    ? props.attempt?.conversationId === props.selectedConversationId
    : props.attempt?.conversationId === null;
  const running = props.attempt?.state === "running" && attemptMatchesRoute;
  const messages = props.conversation?.messages ?? [];
  const answered = messages.filter((message) => message.role === "assistant");
  const sourceMessage = answered.find((message) => message.id === sourceMessageId) ?? answered.at(-1) ?? null;
  const receipts = sourceMessage?.evidenceReceipts ?? [];
  useEffect(() => { setSourceMessageId(null); setOpenReceiptId(null); }, [props.conversation?.id]);
  useEffect(() => {
    const thread = threadRef.current?.closest(".app-content");
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [props.conversation?.id, messages.length, running]);
  const openHref = (event: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    setHistoryOpen(false);
    props.onNavigate(href);
  };
  const showReceipt = (message: KnowledgeMessage, receipt: EvidenceReceipt) => {
    setSourceMessageId(message.id);
    setOpenReceiptId(receipt.id);
    document.getElementById(`receipt-${receipt.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const now = new Date();
  const empty = messages.length === 0 && !running && !props.error;
  const actions = <>
    <span className="history-anchor">
      <button type="button" className={`button ghost${historyOpen ? " on" : ""}`} aria-expanded={historyOpen}
        onClick={() => setHistoryOpen((open) => !open)}><ClockCounterClockwiseIcon size={15} />历史</button>
      {historyOpen && <>
        <button type="button" className="popover-scrim" aria-label="关闭历史" onClick={() => setHistoryOpen(false)} />
        <nav className="popover history-popover" aria-label="Knowledge Conversations">
          {props.conversations.length === 0 ? <p className="faint">成功回答后，对话会保存在这里。</p>
            : props.conversations.map((conversation) => {
              const href = `/questions/${encodeURIComponent(conversation.id)}`;
              return <a key={conversation.id} href={href}
                aria-current={props.selectedConversationId === conversation.id ? "page" : undefined}
                onClick={(event) => openHref(event, href)}>
                <span className="label">{conversation.title}</span>
                <small>{Math.max(1, Math.round(conversation.messageCount / 2))} 轮 · {relativeTime(conversation.updatedAt, now)}</small>
              </a>;
            })}
        </nav>
      </>}
    </span>
    <button type="button" className="button" disabled={running} onClick={() => { setHistoryOpen(false); props.onNew(); }}>
      <PlusIcon size={15} />新问题</button>
  </>;
  const composer = <form className="question-composer" onSubmit={props.onSubmit}>
    <textarea aria-label="继续提问" value={props.question} disabled={running} rows={props.conversation ? 2 : 3}
      onChange={(event) => props.onQuestion(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }
      }}
      placeholder={props.conversation ? "继续追问，或提出新的研究问题…" : "向你的研究知识提出问题…"} />
    <div className="composer-foot"><span className="faint">回答会标明是否有知识库证据 · <kbd>⌘</kbd><kbd>↵</kbd> 发送</span>
      <button className="button primary small" disabled={running || !props.question.trim()}>
        <ArrowUpIcon size={14} />{running ? "回答中" : "提问"}</button></div>
  </form>;

  return <div className={`question-page${receipts.length > 0 ? " has-sources" : ""}`}>
    {props.actionsSlot && createPortal(actions, props.actionsSlot)}
    <div className={`question-main${empty ? " empty" : ""}`} ref={threadRef}>
      {!props.conversation && !running && <header className="question-hero">
        <h1>向知识库提问</h1>
        <p className="muted">问题会先在已确认的精读、Takeaway 与主题知识中检索；没有证据时会明确说明是通用回答。</p>
      </header>}
      {props.conversation && <header className="question-title"><h1>{props.conversation.title}</h1>
        <p className="faint">{relativeTime(props.conversation.updatedAt, now)} · {answered.length} 轮问答</p></header>}
      <div className="question-thread" aria-live="polite">
        {messages.map((message) => message.role === "user"
          ? <div key={message.id} className="question-turn"><p>{message.content}</p></div>
          : <AnswerMessage key={message.id} message={message} active={sourceMessage?.id === message.id}
            onShowReceipt={(receipt) => showReceipt(message, receipt)}
            onSelect={() => { setSourceMessageId(message.id); setOpenReceiptId(null); }} />)}
        {running && <div className="answer running">
          <p className="answer-basis info"><span className="spinner" aria-hidden="true" />Codex 正在检索并生成回答…</p>
          <p className="muted">本次问题尚未保存，取消后不会创建消息。
            <button type="button" className="text-link danger" onClick={props.onCancel}>取消</button></p>
        </div>}
        {props.error && <p className="notice warn" role="alert">{props.error}</p>}
      </div>
      {composer}
    </div>
    {receipts.length > 0 && <aside className="question-sources" aria-label="来源">
      <div className="sources-title">来源 · {receipts.length}{answered.length > 1 && sourceMessage
        ? <span className="faint">第 {answered.indexOf(sourceMessage) + 1} 轮</span> : null}</div>
      {receipts.map((receipt) => <SourceCard key={receipt.id} receipt={receipt} open={openReceiptId === receipt.id}
        onToggle={() => setOpenReceiptId((current) => current === receipt.id ? null : receipt.id)}
        onOpen={(event) => receipt.href && openHref(event, receipt.href)} />)}
    </aside>}
  </div>;
}

function AnswerMessage({ message, active, onShowReceipt, onSelect }: { message: KnowledgeMessage; active: boolean;
  onShowReceipt(receipt: EvidenceReceipt): void; onSelect(): void }) {
  const curated = message.answerBasis === "curated-evidence";
  const tone = curated ? (message.coverage === "supported" ? "ok" : "warn") : "muted";
  const basis = curated ? `有知识库证据 · ${knowledgeCoverageLabel(message.coverage)} · ${message.evidenceReceipts.length} 条来源`
    : message.answerBasis === "model-knowledge"
      ? message.answer?.retrievalSummary.searched ? "通用回答 · 知识库未找到可用证据" : "通用回答 · 未使用知识库证据"
      : "基于当前对话";
  return <article className={`answer${active ? " active" : ""}`} onClick={(event) => {
    if (!(event.target as HTMLElement).closest("a,button,details")) onSelect();
  }}>
    <p className={`answer-basis ${tone}`}>{curated && message.coverage === "supported" ? <CheckCircleIcon size={15} />
      : curated ? <WarningIcon size={15} /> : <InfoIcon size={15} />}{basis}</p>
    <ConversationMessageBody role="assistant" content={message.content} pageCount={0} onOpenEvidence={() => {}} />
    {message.answer?.claims.length ? <section className="answer-claims"><h3>关键判断</h3><ul>{message.answer.claims.map((claim, index) =>
      <li key={`${index}-${claim.text}`}><span className={`tag ${claim.status === "agent-inference" ? "violet"
        : claim.status === "insufficient-evidence" ? "warn" : "ok"}`}>{knowledgeClaimLabel(claim.status)}</span>
        {claim.text}{claim.citationOrdinals.map((ordinal) => {
          const receipt = message.evidenceReceipts.find((candidate) => candidate.ordinal === ordinal);
          return receipt ? <button type="button" key={ordinal} className="cite-marker" aria-label={`查看来源 ${ordinal}`}
            onClick={() => onShowReceipt(receipt)}>{ordinal}</button> : null;
        })}</li>)}</ul></section> : null}
    {message.answer && (message.answer.unknowns.length > 0 || message.answer.disagreements.length > 0) &&
      <details className="answer-details"><summary>边界与未知</summary>
        {message.answer.disagreements.map((item) => <p key={item}>{item}</p>)}
        {message.answer.unknowns.map((item) => <p key={item}>{item}</p>)}
      </details>}
    {message.answer?.retrievalSummary.searched && <details className="answer-details"><summary>检索详情</summary>
      <p>执行 {message.answer.retrievalSummary.queryCount} 次检索 · 召回 {message.answer.retrievalSummary.candidateCount} 个候选 ·
        打开 {message.answer.retrievalSummary.openedSourceCount} 个来源 · 使用 {message.answer.retrievalSummary.usedSourceCount} 个来源</p>
      {message.answer.retrievalSummary.budgetExhausted && <p>本轮已达到检索预算，回答按部分覆盖处理。</p>}
      {message.answer.retrievalSummary.projectionStale && <p>知识索引正在更新；当前结果基于上次成功索引
        {message.answer.retrievalSummary.lastSuccessfulAt ? `（${formatKnowledgeTime(message.answer.retrievalSummary.lastSuccessfulAt)}）` : ""}。</p>}
    </details>}
  </article>;
}

function SourceCard({ receipt, open, onToggle, onOpen }: { receipt: EvidenceReceipt; open: boolean;
  onToggle(): void; onOpen(event: React.MouseEvent<HTMLAnchorElement>): void }) {
  return <article id={`receipt-${receipt.id}`} className={`source-card${open ? " open" : ""}`}>
    <button type="button" className="source-card-head" aria-expanded={open} onClick={onToggle}>
      <span className="source-ordinal">{receipt.ordinal}</span>
      <span className="source-title">{receipt.title}</span>
    </button>
    <p className="source-quote">{receipt.quote}</p>
    <p className="source-meta">{knowledgeSourceTypeLabel(receipt.sourceType)} ·
      {receipt.trustLabel === "user-confirmed" ? " 用户已确认" : " 由原始论文生成"}</p>
    {open && <div className="source-detail">
      <p><b>为什么使用：</b>{receipt.whySelected}</p>
      <p className="faint">修订 <code>{receipt.revisionId}</code> · 第 {receipt.locator.lineStart}–{receipt.locator.lineEnd} 行</p>
      {receipt.available && receipt.href
        ? <a className="text-link" href={receipt.href} onClick={onOpen}>打开知识来源 →</a>
        : <span className="faint">来源当前不可跳转</span>}
    </div>}
  </article>;
}

function knowledgeCoverageLabel(coverage: KnowledgeMessage["coverage"]): string {
  return coverage === "supported" ? "证据覆盖" : coverage === "partial" ? "部分覆盖" :
    coverage === "conflicting" ? "来源存在分歧" : "无证据覆盖";
}

function knowledgeClaimLabel(status: string): string {
  return status === "source-supported" ? "来源支持" : status === "source-consensus" ? "来源一致" :
    status === "agent-inference" ? "Agent 推断" : "证据不足";
}

function knowledgeSourceTypeLabel(sourceType: "summary" | "takeaway" | "topic-knowledge"): string {
  return sourceType === "summary" ? "论文精读" : sourceType === "takeaway" ? "已确认 Takeaway" : "主题知识";
}

function formatKnowledgeTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}
