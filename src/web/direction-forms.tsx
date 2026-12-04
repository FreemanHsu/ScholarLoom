import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { createBrowserRequestId } from "./browser-request-id.js";
import { topicKnowledgeLabels } from "./direction-page.js";
import type { DirectionHierarchyModel, ResearchDirection, ResearchDomain, TopicKnowledgeModel } from "./models.js";

export function DirectionManagerPanel(props: { direction: ResearchDirection; directions: ResearchDirection[];
  hierarchy: DirectionHierarchyModel; onChanged(): Promise<void> }) {
  const [status, setStatus] = useState<string | null>(null);
  return <div className="direction-lifecycle direction-manager-panel">
    <DirectionLifecycleForms direction={props.direction} directions={props.directions} hierarchy={props.hierarchy}
      onChanged={props.onChanged} onStatus={setStatus} openKnowledge={false} />
    {status && <p className="notice" role="status">{status}</p>}
  </div>;
}

export function DirectionLifecycleForms({ direction: selected, directions, hierarchy, onChanged: onCreated, onStatus: setStatus,
  openKnowledge }: {
  direction: ResearchDirection;
  directions: ResearchDirection[];
  hierarchy: DirectionHierarchyModel;
  onChanged(): Promise<void>;
  onStatus(status: string): void;
  openKnowledge: boolean;
}) {
  const [editTitle, setEditTitle] = useState(selected.title);
  const [editAliases, setEditAliases] = useState(selected.aliases.join(", "));
  const [editScope, setEditScope] = useState(selected.scope);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [mergePreview, setMergePreview] = useState<{ affectedPaperCount: number } | null>(null);
  const [knowledgeOpen, setKnowledgeOpen] = useState(openKnowledge);
  useEffect(() => {
    setEditTitle(selected.title);
    setEditAliases(selected.aliases.join(", "));
    setEditScope(selected.scope);
    setMergeTargetId("");
    setMergePreview(null);
  }, [selected.id, selected.revisionId]);
  useEffect(() => setKnowledgeOpen(openKnowledge), [selected.id, openKnowledge]);
  return <>
        <h3 className="lifecycle-heading">名称、别名与范围</h3>
        {selected.usageLevel === "knowledge-ready" ? <p className="inline-alert">
          该方向已进入 Curated。名称、Alias、Scope 与知识正文必须在 Topic 知识编辑器中作为同一个 revision 确认。
        </p> : <form onSubmit={async (event) => {
          event.preventDefault();
          setStatus("正在保存新 revision…");
          const response = await fetch(`/api/directions/${encodeURIComponent(selected.id)}/rename`, {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
            body: JSON.stringify({
              title: editTitle,
              aliases: editAliases.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
              scope: editScope,
              scopeMeaningUnchanged: editScope === selected.scope,
              expectedRevisionId: selected.revisionId,
              expectedMarkdownHash: selected.markdownHash,
            }),
          });
          const result = await response.json() as { code?: string };
          if (!response.ok) {
            setStatus(result.code === "direction-rename-attestation-required"
              ? "请确认 Scope 含义未改变，或明确编辑 Scope。" : result.code ?? "方向更新失败。");
            return;
          }
          setStatus("方向 revision 已更新");
          await onCreated();
        }}>
          <label>新名称<input value={editTitle}
            onChange={(event) => setEditTitle(event.target.value)} required /></label>
          <label>Aliases<input value={editAliases}
            onChange={(event) => setEditAliases(event.target.value)} /></label>
          <label>Scope<textarea value={editScope}
            onChange={(event) => setEditScope(event.target.value)} required /></label>
          <small>{editScope === selected.scope
            ? "提交即确认：本次仅调整显示名称，Scope 含义不变。"
            : "Scope 已变化；相关待确认分类建议会变为 stale。"}</small>
          <button>保存新 revision</button>
        </form>}
        {hierarchy.enabled && (selected.usageLevel === "knowledge-ready"
          ? <p className="inline-alert">当前 Domain：{hierarchy.domains.find((domain) => domain.id === selected.parentDomainId)?.title ?? "Ungrouped"}。
            请在 Topic 知识编辑器中与新 revision 一起修改。</p>
          : <label>Parent Domain<select value={selected.parentDomainId ?? ""} onChange={async (event) => {
            const parentDomainId = event.target.value || null;
            const parent = hierarchy.domains.find((domain) => domain.id === parentDomainId);
            const response = await fetch(`/api/directions/${encodeURIComponent(selected.id)}/domain`, { method: "POST",
              headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
              body: JSON.stringify({ parentDomainId, expectedRevisionId: selected.revisionId,
                expectedMarkdownHash: selected.markdownHash, expectedParentRevisionId: parent?.revisionId,
                expectedParentMarkdownHash: parent?.markdownHash }) });
            const result = await response.json() as { code?: string };
            setStatus(response.ok ? "Parent Domain 已更新" : result.code ?? "Parent Domain 更新失败");
            if (response.ok) await onCreated();
          }}><option value="">Ungrouped</option>{hierarchy.domains.map((domain) =>
            <option value={domain.id} key={domain.id}>{domain.title}</option>)}</select></label>)}
        <h3 className="lifecycle-heading">主题知识</h3>
        <button type="button" className="direction-knowledge-open" onClick={() => setKnowledgeOpen(true)}>
          编辑 Topic 知识
        </button>
        {knowledgeOpen && <div id="topic-knowledge"><TopicKnowledgeEditor direction={selected}
          domains={hierarchy.domains} onChanged={onCreated}
          onClose={() => setKnowledgeOpen(false)} />
        </div>}
        <h3 className="lifecycle-heading">合并到其他方向</h3>
        <form className="direction-merge-form" onSubmit={async (event) => {
          event.preventDefault();
          if (!mergeTargetId) return;
          if (!mergePreview) {
            const response = await fetch(`/api/directions/${encodeURIComponent(selected.id)}/merge/preview`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ targetTopicId: mergeTargetId }),
            });
            const result = await response.json() as { affectedPaperCount?: number; code?: string };
            if (!response.ok || result.affectedPaperCount === undefined) {
              setStatus(result.code ?? "Merge 预览失败。");
              return;
            }
            setMergePreview({ affectedPaperCount: result.affectedPaperCount });
            return;
          }
          const response = await fetch(`/api/directions/${encodeURIComponent(selected.id)}/merge`, {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
            body: JSON.stringify({ targetTopicId: mergeTargetId }),
          });
          const result = await response.json() as { mergeId?: string; code?: string };
          if (!response.ok || !result.mergeId) {
            setStatus(result.code ?? "Merge 启动失败。");
            return;
          }
          setStatus("Merge 已启动；旧方向会先建立 redirect，再逐篇迁移。");
          let state = "reserved";
          while (["reserved", "superseding", "migrating"].includes(state)) {
            await new Promise((resolve) => window.setTimeout(resolve, 500));
            const current = await fetch(`/api/direction-merges/${encodeURIComponent(result.mergeId)}`);
            if (!current.ok) break;
            state = ((await current.json()) as { merge: { state: string } }).merge.state;
          }
          setStatus(state === "complete" ? "Merge 已完成"
            : state === "complete-with-exceptions" ? "Merge 完成，但有 Paper 需要 reconciliation。"
              : `Merge 状态：${state}`);
          await onCreated();
        }}>
          <label>Merge 到<select value={mergeTargetId} onChange={(event) => {
            setMergeTargetId(event.target.value);
            setMergePreview(null);
          }} required>
            <option value="">选择目标方向</option>
            {directions.filter((direction) => direction.id !== selected.id).map((direction) =>
              <option key={direction.id} value={direction.id}>{direction.title}</option>)}
          </select></label>
          {mergePreview && <p className="inline-alert">将影响 {mergePreview.affectedPaperCount} 篇 Paper。
            Merge 提交后 forward-only，不合并 Scope 或知识正文。</p>}
          <button className={mergePreview ? "danger" : ""}>
            {mergePreview ? "确认 forward-only Merge" : "预览 Merge"}
          </button>
        </form>
  </>;
}

export function TopicKnowledgeEditor({ direction, domains, onChanged, onClose }: {
  direction: ResearchDirection;
  domains: ResearchDomain[];
  onChanged(): Promise<void>;
  onClose(): void;
}) {
  const [model, setModel] = useState<TopicKnowledgeModel | null>(null);
  const [sources, setSources] = useState<Array<{
    sourceType: "summary" | "takeaway"; sourceId: string; paperId: string; title: string;
  }>>([]);
  const [sections, setSections] = useState<Record<string, string>>({});
  const [title, setTitle] = useState(direction.title);
  const [aliases, setAliases] = useState(direction.aliases.join(", "));
  const [scope, setScope] = useState(direction.scope);
  const [parentDomainId, setParentDomainId] = useState<string | null>(direction.parentDomainId);
  const [selectedSources, setSelectedSources] = useState<Set<string>>(new Set());
  const [knowledgeReady, setKnowledgeReady] = useState(false);
  const [attested, setAttested] = useState(false);
  const [preview, setPreview] = useState<null | { eligible: boolean; errors: string[];
    indexedSections: string[]; projectionOperation: string }>(null);
  const [status, setStatus] = useState<string | null>(null);
  const load = async () => {
    const [knowledgeResponse, sourceResponse] = await Promise.all([
      fetch(`/api/directions/${encodeURIComponent(direction.id)}/knowledge`),
      fetch(`/api/directions/${encodeURIComponent(direction.id)}/knowledge/provenance-options`),
    ]);
    if (!knowledgeResponse.ok || !sourceResponse.ok) throw new Error("Topic 知识暂时不可用。");
    const knowledge = await knowledgeResponse.json() as TopicKnowledgeModel;
    const options = await sourceResponse.json() as { sources: typeof sources };
    setModel(knowledge);
    setTitle(knowledge.title);
    setAliases(knowledge.aliases.join(", "));
    setScope(knowledge.scope);
    setParentDomainId(knowledge.parentDomainId);
    setSources(options.sources);
    setSections(knowledge.sections);
    setSelectedSources(new Set(knowledge.provenance.map((item) => `${item.sourceType}:${item.sourceId}`)));
    setKnowledgeReady(knowledge.usageLevel === "knowledge-ready");
    setAttested(knowledge.ownerAttested);
    setPreview(null);
  };
  useEffect(() => { void load().catch((error) => setStatus(error instanceof Error ? error.message : "载入失败")); },
    [direction.id, direction.revisionId]);
  if (!model) return createPortal(<><button className="topic-knowledge-backdrop" aria-label="关闭 Topic 知识编辑器" onClick={onClose} />
    <section className="topic-knowledge-editor"><button className="topic-knowledge-close" onClick={onClose}>×</button>
      <p>{status ?? "正在载入 Topic 知识…"}</p></section></>, document.body);
  const body = {
    title,
    aliases: aliases.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
    scope,
    parentDomainId,
    ...(parentDomainId ? {
      expectedParentRevisionId: domains.find((domain) => domain.id === parentDomainId)?.revisionId,
      expectedParentMarkdownHash: domains.find((domain) => domain.id === parentDomainId)?.markdownHash,
    } : {}),
    usageLevel: knowledgeReady ? "knowledge-ready" : "classification",
    sections,
    provenance: [...selectedSources].map((key) => {
      const separator = key.indexOf(":");
      return { sourceType: key.slice(0, separator), sourceId: key.slice(separator + 1) };
    }),
    ownerAttested: knowledgeReady && attested,
    expectedRevisionId: model.revisionId,
    expectedMarkdownHash: model.markdownHash,
  };
  const previewAction = async () => {
    setStatus("正在校验…");
    const response = await fetch(`/api/directions/${encodeURIComponent(direction.id)}/knowledge/preview`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await response.json() as { eligible?: boolean; errors?: string[];
      indexedSections?: string[]; projectionOperation?: string; code?: string };
    if (!response.ok || result.eligible === undefined) {
      setStatus(result.code ?? "预览失败。"); return;
    }
    setPreview({ eligible: result.eligible, errors: result.errors ?? [],
      indexedSections: result.indexedSections ?? [], projectionOperation: result.projectionOperation ?? "delete" });
    setStatus(result.eligible ? "校验通过；请确认写入新 revision。" : "还不能标记为可检索知识。");
  };
  const save = async () => {
    setStatus("正在写入新 revision…");
    const response = await fetch(`/api/directions/${encodeURIComponent(direction.id)}/knowledge/revisions`, {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": createBrowserRequestId() },
      body: JSON.stringify(body),
    });
    const result = await response.json() as { code?: string };
    if (!response.ok) { setStatus(result.code ?? "Topic 知识写入失败。"); return; }
    setStatus("Topic 知识 revision 已确认");
    await Promise.all([load(), onChanged()]);
  };
  return createPortal(<><button className="topic-knowledge-backdrop" aria-label="关闭 Topic 知识编辑器" onClick={onClose} />
  <section className="topic-knowledge-editor" id="topic-knowledge" role="dialog" aria-label="编辑 Topic 知识">
    <button className="topic-knowledge-close" aria-label="关闭" onClick={onClose}>×</button>
    <div className="topic-knowledge-heading"><div>
      <h4>Topic 知识</h4></div><small>R{model.revisionId.split(":r").at(-1)} ·
        {model.indexed ? " 已进入 Curated" : " 未进入 Curated"}</small></div>
    {model.drifted && <p className="inline-alert">检测到外部编辑；知识正文需重新确认后才能检索。</p>}
    <div className="topic-knowledge-identity">
      <label>方向名称<input value={title} onChange={(event) => { setTitle(event.target.value); setPreview(null); }} required /></label>
      <label>Aliases<input value={aliases} onChange={(event) => { setAliases(event.target.value); setPreview(null); }}
        placeholder="以逗号分隔" /></label>
      <label>Scope<textarea value={scope} onChange={(event) => { setScope(event.target.value); setPreview(null); }}
        placeholder="这个方向包含什么、不包含什么？" required /></label>
      {domains.length > 0 && <label>Parent Domain<select value={parentDomainId ?? ""}
        onChange={(event) => { setParentDomainId(event.target.value || null); setPreview(null); }}>
        <option value="">Ungrouped</option>{domains.map((domain) =>
          <option value={domain.id} key={domain.id}>{domain.title}</option>)}</select></label>}
    </div>
    {Object.entries(topicKnowledgeLabels).map(([heading, label]) => <label key={heading}>{label}
      <textarea value={sections[heading] ?? ""} onChange={(event) => {
        setSections((current) => ({ ...current, [heading]: event.target.value })); setPreview(null);
      }} placeholder={`${label}（空白不会进入检索）`} /></label>)}
    <fieldset><legend>Provenance（来自该方向已分类 Paper 的已确认内容）</legend>
      {sources.length === 0 ? <small>当前没有可用的 active Summary 或 confirmed Takeaway。</small>
        : sources.map((source) => {
          const key = `${source.sourceType}:${source.sourceId}`;
          return <label className="topic-provenance-option" key={key}><input type="checkbox"
            checked={selectedSources.has(key)} onChange={(event) => {
              setSelectedSources((current) => { const next = new Set(current);
                if (event.target.checked) next.add(key); else next.delete(key); return next; });
              setPreview(null);
            }} /><span><b>{source.title}</b><small>{source.sourceType} · {source.paperId}</small></span></label>;
        })}
    </fieldset>
    <label className="organization-filter-check"><input type="checkbox" checked={knowledgeReady}
      onChange={(event) => { setKnowledgeReady(event.target.checked); setAttested(false); setPreview(null); }} />
      作为可复用 Topic 知识进入 Curated 检索</label>
    {knowledgeReady && <label className="organization-filter-check"><input type="checkbox" checked={attested}
      onChange={(event) => { setAttested(event.target.checked); setPreview(null); }} />
      我确认以上内容不只是分类元数据，并且可作为回答依据</label>}
    {preview && <div className={preview.eligible ? "topic-knowledge-preview" : "inline-alert"}>
      {preview.eligible ? <p>将索引：{preview.indexedSections.map((item) => topicKnowledgeLabels[item]).join("、") || "无（classification）"}</p>
        : <p>校验未通过：{preview.errors.join("、")}</p>}</div>}
    <div className="taxonomy-actions"><button type="button" className="ghost" onClick={() => void previewAction()}>预览与校验</button>
      <button type="button" disabled={!preview?.eligible} onClick={() => void save()}>确认新 revision</button></div>
    {status && <small role="status">{status}</small>}
  </section></>, document.body);
}
