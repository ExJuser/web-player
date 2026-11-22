import {
  ClipboardCheck,
  Copy,
  ExternalLink,
  FolderOpen,
  Link,
  Play,
  Search,
} from "lucide-react";

import { clipboardIntentVisibleAvidRows, type ClipboardIntentController } from "./useClipboardIntentController";
import { formatFileSize } from "./playerFormatUtils";

type ClipboardIntentPanelProps = {
  controller: ClipboardIntentController;
  mediaRootLabels: Record<string, string>;
  /** 方向键高亮的番号行要能被输入框的 aria-activedescendant 指到。 */
  listboxId?: string;
  optionIdPrefix?: string;
};

const kindLabels: Record<string, string> = {
  avid: "番号",
  path: "文件路径",
  url: "网页链接",
  keyword: "关键词",
};

function rootLabel(rootId: string | undefined, labels: Record<string, string>) {
  if (!rootId) return "未归属媒体库";
  return labels[rootId] || rootId;
}

function AvidPanel({ controller, mediaRootLabels, listboxId, optionIdPrefix }: {
  controller: ClipboardIntentController;
  mediaRootLabels: Record<string, string>;
  listboxId?: string;
  optionIdPrefix?: string;
}) {
  const { analysis, avidItems } = controller;
  const avid = analysis.avid;
  if (!avid) return null;
  const visibleItems = avidItems.slice(0, clipboardIntentVisibleAvidRows);
  const hiddenCount = Math.max(0, avidItems.length - visibleItems.length);
  // 缺失清单最多 200 个；全量 chips 会把面板主操作推到很下面，这里只展示前 12 个，
  // “复制缺失番号”仍然复制全部。
  const visibleMissing = avid.missing.slice(0, 12);
  const hiddenMissingCount = Math.max(0, avid.missing.length - visibleMissing.length);

  return (
    <div className="clipboard-intent-body">
      <div className="clipboard-intent-stats">
        <span className="is-found"><strong>{avid.found.length}</strong> 已在库</span>
        <span className="is-missing"><strong>{avid.missing.length}</strong> 缺失</span>
        {avid.unrecognized.length ? <span className="is-muted"><strong>{avid.unrecognized.length}</strong> 未识别</span> : null}
        {avid.duplicateCount ? <span className="is-muted">已忽略 {avid.duplicateCount} 个重复</span> : null}
      </div>

      {visibleItems.length ? (
        <div
          className="clipboard-intent-avid-list"
          id={listboxId}
          role={listboxId ? "listbox" : undefined}
          aria-label={listboxId ? "番号命中的影片" : undefined}
        >
          {visibleItems.map((item, index) => (
            <button
              key={`${item.entry.key}-${item.match.videoId}`}
              id={optionIdPrefix ? `${optionIdPrefix}-${index}` : undefined}
              type="button"
              role={optionIdPrefix ? "option" : undefined}
              aria-selected={optionIdPrefix ? index === controller.activeIndex : undefined}
              className={`clipboard-intent-video${index === controller.activeIndex ? " is-active" : ""}`}
              onClick={() => controller.openAvidVideo(item.match.videoId)}
              title={`打开 ${item.match.name}`}
            >
              <span className="clipboard-intent-video-copy">
                <strong>{item.entry.avid} · {item.match.name}</strong>
                <small>
                  {rootLabel(item.match.mediaRootId, mediaRootLabels)} · {formatFileSize(item.match.size)}
                  {item.match.relativePath ? ` · ${item.match.relativePath}` : ""}
                </small>
              </span>
              <Play size={15} aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : (
        <p className="clipboard-intent-empty">库里没有找到这些番号。</p>
      )}

      {hiddenCount ? (
        <button className="text-button clipboard-intent-more" type="button" onClick={controller.showAvidResults}>
          还有 {hiddenCount} 个文件，查看全部
        </button>
      ) : null}

      {avid.missing.length ? (
        <div className="clipboard-intent-missing">
          <div className="clipboard-intent-missing-head">
            <span>缺失番号</span>
            <button className="text-button" type="button" onClick={() => void controller.copyMissingAvids()}>
              <Copy size={14} />
              {`复制缺失番号（${avid.missing.length}）`}
            </button>
          </div>
          <div className="clipboard-intent-chips">
            {visibleMissing.map((entry) => <code key={entry.key}>{entry.avid}</code>)}
            {hiddenMissingCount ? <span className="clipboard-intent-muted">还有 {hiddenMissingCount} 个</span> : null}
          </div>
        </div>
      ) : null}

      {avid.truncated ? <p className="clipboard-intent-muted">内容较多，只处理了前 200 个番号 / 前 50 行未识别。</p> : null}

      {avid.unrecognized.length ? (
        <details className="clipboard-intent-unrecognized">
          <summary>未识别（{avid.unrecognized.length} 行）</summary>
          <div className="clipboard-intent-chips">
            {avid.unrecognized.map((line, index) => <code key={`${index}-${line}`}>{line}</code>)}
          </div>
        </details>
      ) : null}

      <div className="clipboard-intent-actions">
        <button className="secondary-button" type="button" onClick={controller.showAvidResults}>
          <ClipboardCheck size={15} />
          查看全部
        </button>
        <button className="secondary-button" type="button" onClick={controller.editAvidText}>
          编辑原文
        </button>
      </div>
    </div>
  );
}

function PathPanel({ controller, mediaRootLabels }: { controller: ClipboardIntentController; mediaRootLabels: Record<string, string> }) {
  const path = controller.analysis.path;
  if (!path) return null;
  const canReveal = Boolean(path.rootId && path.relativePath);
  return (
    <div className="clipboard-intent-body">
      <code className="clipboard-intent-path">{path.absolutePath}</code>
      <p className="clipboard-intent-meta">
        {path.inLibraryRoot
          ? `属于媒体库「${mediaRootLabels[path.rootId ?? ""] || path.rootLabel || path.rootId}」${path.videoName ? ` · 已在库：${path.videoName}` : " · 不在当前扫描结果中"}`
          : "不在已配置媒体库内，无法直接定位。"}
      </p>
      <div className="clipboard-intent-actions">
        {path.videoId ? (
          <button className="primary-button" type="button" onClick={controller.openPathVideo}>
            <Play size={16} />
            播放
          </button>
        ) : null}
        {canReveal ? (
          <button className="secondary-button" type="button" onClick={() => void controller.revealPath()}>
            <FolderOpen size={15} />
            打开所在位置
          </button>
        ) : null}
        <button className="secondary-button" type="button" onClick={() => void controller.copyPath()}>
          <Copy size={15} />
          复制路径
        </button>
        <button className="secondary-button" type="button" onClick={controller.searchPathFileName}>
          <Search size={15} />
          按文件名搜索
        </button>
      </div>
    </div>
  );
}

function UrlPanel({ controller }: { controller: ClipboardIntentController }) {
  const url = controller.analysis.url;
  if (!url) return null;
  return (
    <div className="clipboard-intent-body">
      <div className="clipboard-intent-url">
        <Link size={17} aria-hidden="true" />
        <span>
          <strong>{url.host || "本应用路由"}</strong>
          <small>{url.path || url.href}</small>
        </span>
      </div>
      <div className="clipboard-intent-actions">
        <button className="primary-button" type="button" onClick={controller.openUrl}>
          <ExternalLink size={16} />
          在浏览器打开
        </button>
        <button className="secondary-button" type="button" onClick={() => void controller.copyUrl()}>
          <Copy size={15} />
          复制链接
        </button>
        <button className="secondary-button" type="button" onClick={controller.searchText}>
          <Search size={15} />
          按文本搜索
        </button>
      </div>
    </div>
  );
}

export function ClipboardIntentPanel({ controller, mediaRootLabels, listboxId, optionIdPrefix }: ClipboardIntentPanelProps) {
  const { analysis } = controller;
  if (analysis.primaryKind === "empty" || analysis.primaryKind === "keyword") return null;

  const label = kindLabels[analysis.primaryKind] || "内容";
  // 番号的“已在库 / 缺失”由下面的 stats 行展示（还带未识别与重复数），
  // header 再写一份就是同一屏重复两次。
  const summary = analysis.primaryKind === "avid"
    ? ""
    : analysis.primaryKind === "path"
      ? analysis.path?.videoName || "已识别"
      : analysis.primaryKind === "url"
        ? analysis.url?.host || ""
        : "";

  return (
    <section className="clipboard-intent" aria-label="剪贴板识别结果">
      <div className="clipboard-intent-head">
        <span className={`clipboard-intent-badge is-${analysis.primaryKind}`}>
          {analysis.primaryKind === "avid" ? <ClipboardCheck size={15} /> : null}
          {analysis.primaryKind === "path" ? <FolderOpen size={15} /> : null}
          {analysis.primaryKind === "url" ? <Link size={15} /> : null}
          识别为：{label}
        </span>
        {summary ? <span className="clipboard-intent-summary">{summary}</span> : null}
        <button className="text-button clipboard-intent-switch" type="button" onClick={controller.showKeywordResults}>
          按关键词搜索
        </button>
      </div>

      {/* 意图面板展开时，全局提示条不渲染（结果区接管了浮层）：这里给就地回执一个出口，
          否则“按回车时定位不到文件”这类 hint 在界面上完全看不见。 */}
      {controller.hint ? <p className="clipboard-intent-muted" role="status">{controller.hint}</p> : null}

      {analysis.isTruncated ? <p className="clipboard-intent-muted">{analysis.warnings[0]}</p> : null}

      {analysis.primaryKind === "avid" ? (
        <AvidPanel
          controller={controller}
          mediaRootLabels={mediaRootLabels}
          listboxId={listboxId}
          optionIdPrefix={optionIdPrefix}
        />
      ) : null}
      {analysis.primaryKind === "path" ? <PathPanel controller={controller} mediaRootLabels={mediaRootLabels} /> : null}
      {analysis.primaryKind === "url" ? <UrlPanel controller={controller} /> : null}

      {analysis.secondary ? (
        <button className="clipboard-intent-secondary" type="button" onClick={controller.showAvidResults}>
          <ClipboardCheck size={15} />
          {analysis.secondary.label}
        </button>
      ) : null}
    </section>
  );
}

/** 关键词搜索时只显示“发现番号”的窄建议条，不抢走正常结果。 */
export function ClipboardIntentBanner({ controller }: { controller: ClipboardIntentController }) {
  if (!controller.analysis.secondary) return null;
  return (
    <div className="clipboard-intent-banner" role="note">
      <span>{controller.analysis.secondary.label}</span>
      <button className="text-button" type="button" onClick={controller.showAvidResults}>
        核对番号
      </button>
    </div>
  );
}
