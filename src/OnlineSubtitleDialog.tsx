import { useCallback, useEffect, useRef, useState } from "react";
import { Download, ExternalLink, RefreshCw, Search, Subtitles, X } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import { formatTime } from "./playerFormatUtils";
import type { SubtitleItem, VideoItem } from "./playerTypes";
import {
  downloadOnlineSubtitle,
  searchOnlineSubtitles,
  type OnlineSubtitleCandidate,
  type OnlineSubtitleFallbackLink,
  type OnlineSubtitleProviderStatus,
} from "./subtitleClient";
import { baseNameWithoutExtension, extractFilenameAvid } from "./videoAvidCore.mjs";

type OnlineSubtitleDialogProps = {
  isOpen: boolean;
  video: VideoItem | null;
  videoDurationSeconds: number | null;
  canSaveToServerDirectory: boolean;
  onClose: () => void;
  onApplySavedSubtitle: (subtitle: SubtitleItem) => void;
  onApplyDownloadedContent: (input: {
    content: string;
    format: "srt" | "ass" | "ssa" | "vtt";
    suggestedName: string;
  }) => Promise<void>;
};

type OverwritePrompt = {
  candidate: OnlineSubtitleCandidate;
  existingFileName: string;
};

function defaultSubtitleSearchQuery(video: VideoItem | null) {
  if (!video) return "";
  return extractFilenameAvid(video.name) || extractFilenameAvid(video.relativePath) || baseNameWithoutExtension(video.name);
}

function formatDurationMatchBadge(candidate: OnlineSubtitleCandidate) {
  if (candidate.durationDiffSeconds !== null) {
    if (candidate.durationDiffSeconds <= 15) return "时长吻合";
    if (candidate.durationDiffSeconds < 60) return `时长差 ${candidate.durationDiffSeconds}s`;
    const diffMinutes = Math.round(candidate.durationDiffSeconds / 60);
    return `时长差约 ${diffMinutes} 分`;
  }
  if (candidate.durationMs && candidate.durationMs > 0) {
    return formatTime(candidate.durationMs / 1000);
  }
  return "";
}

export function OnlineSubtitleDialog({
  isOpen,
  video,
  videoDurationSeconds,
  canSaveToServerDirectory,
  onClose,
  onApplySavedSubtitle,
  onApplyDownloadedContent,
}: OnlineSubtitleDialogProps) {
  const [query, setQuery] = useState("");
  const [convertToSimplified, setConvertToSimplified] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [results, setResults] = useState<OnlineSubtitleCandidate[]>([]);
  const [providerStatuses, setProviderStatuses] = useState<OnlineSubtitleProviderStatus[]>([]);
  const [fallbackLinks, setFallbackLinks] = useState<OnlineSubtitleFallbackLink[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [overwritePrompt, setOverwritePrompt] = useState<OverwritePrompt | null>(null);
  const searchRunIdRef = useRef(0);
  const lastVideoIdRef = useRef<string | null>(null);
  const isBusy = downloadingId !== null;

  const runSearch = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setError("请输入要搜索的番号或关键词。");
        return;
      }
      const runId = searchRunIdRef.current + 1;
      searchRunIdRef.current = runId;
      setIsSearching(true);
      setError("");
      setOverwritePrompt(null);
      try {
        const response = await searchOnlineSubtitles({
          query: trimmed,
          videoDurationSeconds,
          rootId: canSaveToServerDirectory ? video?.mediaRootId : undefined,
          relativePath: canSaveToServerDirectory ? video?.relativePath : undefined,
        });
        if (searchRunIdRef.current !== runId) return;
        setResults(response.results);
        setProviderStatuses(response.providerStatuses);
        setFallbackLinks(response.fallbackLinks);
        setHasSearched(true);
      } catch (searchError) {
        if (searchRunIdRef.current !== runId) return;
        setResults([]);
        setProviderStatuses([]);
        setHasSearched(true);
        setError(searchError instanceof Error ? searchError.message : "在线搜寻字幕失败，请稍后重试。");
      } finally {
        if (searchRunIdRef.current === runId) {
          setIsSearching(false);
        }
      }
    },
    [canSaveToServerDirectory, video, videoDurationSeconds],
  );

  useEffect(() => {
    if (!isOpen || !video) {
      searchRunIdRef.current += 1;
      lastVideoIdRef.current = null;
      return;
    }
    if (lastVideoIdRef.current === video.id) return;
    lastVideoIdRef.current = video.id;
    const initialQuery = defaultSubtitleSearchQuery(video);
    setQuery(initialQuery);
    setResults([]);
    setProviderStatuses([]);
    setFallbackLinks([]);
    setHasSearched(false);
    setError("");
    setOverwritePrompt(null);
    if (initialQuery) {
      void runSearch(initialQuery);
    }
  }, [isOpen, runSearch, video]);

  const executeDownload = useCallback(
    async (candidate: OnlineSubtitleCandidate, overwrite: boolean) => {
      if (!video) return;
      setDownloadingId(candidate.id);
      setError("");
      setOverwritePrompt(null);
      try {
        const response = await downloadOnlineSubtitle({
          downloadUrl: candidate.downloadUrl,
          format: candidate.format,
          convertToSimplified,
          rootId: canSaveToServerDirectory ? video.mediaRootId : undefined,
          relativePath: canSaveToServerDirectory ? video.relativePath : undefined,
          overwrite,
        });

        if (response.status === "exists") {
          setOverwritePrompt({
            candidate,
            existingFileName: response.existingFileName,
          });
          return;
        }

        if (response.status === "saved") {
          onApplySavedSubtitle({ ...response.subtitle, videoId: video.id });
          onClose();
          return;
        }

        const stem = baseNameWithoutExtension(video.name);
        await onApplyDownloadedContent({
          content: response.content,
          format: response.format,
          suggestedName: `${stem}.${response.format}`,
        });
        onClose();
      } catch (downloadError) {
        setError(downloadError instanceof Error ? downloadError.message : "下载字幕失败，请重试或换一条结果。");
      } finally {
        setDownloadingId(null);
      }
    },
    [canSaveToServerDirectory, convertToSimplified, onApplyDownloadedContent, onApplySavedSubtitle, onClose, video],
  );

  return (
    <ModalDialog
      open={isOpen}
      labelledBy="online-subtitle-title"
      describedBy="online-subtitle-description"
      onClose={onClose}
      busy={isBusy}
      closeOnBackdrop={!isBusy}
      className="online-subtitle-dialog"
    >
      <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose} disabled={isBusy}>
        <X size={18} />
      </button>
      <div className="dialog-icon">
        <Subtitles size={28} />
      </div>
      <div className="dialog-copy">
        <h2 id="online-subtitle-title">在线搜寻字幕</h2>
        <p id="online-subtitle-description">
          {canSaveToServerDirectory
            ? "下载后会直接保存为影片同目录同名字幕，并自动加载。"
            : "当前为浏览器本地句柄媒体库，下载后会立即尝试写入目录或临时挂载播放。"}
        </p>
      </div>

      <form
        className="online-subtitle-search-bar"
        onSubmit={(event) => {
          event.preventDefault();
          if (isBusy) return;
          void runSearch(query);
        }}
      >
        <input
          className="dialog-text-input online-subtitle-search-input"
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="输入番号或片名关键词，如 SONE-100"
          spellCheck={false}
          disabled={isBusy}
          data-dialog-initial-focus
        />
        <button className="primary-button online-subtitle-search-button" type="submit" disabled={isSearching || isBusy}>
          <Search size={15} />
          <span>{isSearching ? "搜索中..." : "搜索"}</span>
        </button>
      </form>

      <div className="online-subtitle-toolbar">
        <label className="online-subtitle-toggle">
          <input
            type="checkbox"
            checked={convertToSimplified}
            onChange={(event) => setConvertToSimplified(event.target.checked)}
            disabled={isBusy}
          />
          <span>下载时自动繁转简</span>
        </label>
        {providerStatuses.length ? (
          <div className="online-subtitle-providers" aria-label="字幕源状态">
            {providerStatuses.map((status) => (
              <span
                key={status.provider}
                className={`online-subtitle-provider-pill ${status.ok ? "is-ok" : "is-error"}`}
                title={status.error ?? undefined}
              >
                {status.label}：{status.ok ? `${status.count} 条` : status.error || "失败"}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {overwritePrompt ? (
        <div className="online-subtitle-overwrite" role="alert">
          <p>
            目录中已存在 <strong>{overwritePrompt.existingFileName}</strong>，是否覆盖现有字幕？
          </p>
          <div className="online-subtitle-overwrite-actions">
            <button
              className="secondary-button"
              type="button"
              onClick={() => setOverwritePrompt(null)}
              disabled={isBusy}
            >
              取消
            </button>
            <button
              className="primary-button"
              type="button"
              onClick={() => void executeDownload(overwritePrompt.candidate, true)}
              disabled={isBusy}
            >
              确认覆盖
            </button>
          </div>
        </div>
      ) : null}

      {error ? <div className="dialog-inline-error">{error}</div> : null}

      <div className="online-subtitle-list" role="list">
        {isSearching && !results.length ? (
          <div className="online-subtitle-empty">正在从字幕源检索，请稍候...</div>
        ) : null}
        {!isSearching && hasSearched && !results.length ? (
          <div className="online-subtitle-empty">
            <p>未找到匹配的在线字幕，可以调整番号写法重试，或直接打开网页搜索。</p>
          </div>
        ) : null}
        {results.map((candidate) => {
          const durationBadge = formatDurationMatchBadge(candidate);
          const isItemDownloading = downloadingId === candidate.id;
          return (
            <article className="online-subtitle-item" role="listitem" key={candidate.id}>
              <div className="online-subtitle-item-main">
                <div className="online-subtitle-item-title" title={candidate.title}>
                  {candidate.title}
                </div>
                <div className="online-subtitle-item-meta">
                  {candidate.exactHashMatch ? (
                    <span className="online-subtitle-badge is-exact">指纹精准匹配</span>
                  ) : null}
                  <span className="online-subtitle-badge is-provider">{candidate.providerLabel}</span>
                  <span className="online-subtitle-badge">{candidate.format.toUpperCase()}</span>
                  {candidate.languages.map((language) => (
                    <span className="online-subtitle-badge is-lang" key={language}>
                      {language}
                    </span>
                  ))}
                  {durationBadge ? (
                    <span
                      className={`online-subtitle-badge ${
                        candidate.durationDiffSeconds !== null && candidate.durationDiffSeconds <= 15 ? "is-match" : ""
                      }`}
                    >
                      {durationBadge}
                    </span>
                  ) : null}
                </div>
              </div>
              <button
                className="primary-button online-subtitle-download-button"
                type="button"
                disabled={isBusy}
                onClick={() => void executeDownload(candidate, false)}
              >
                <Download size={14} />
                <span>{isItemDownloading ? "下载中..." : "下载并加载"}</span>
              </button>
            </article>
          );
        })}
      </div>

      <div className="online-subtitle-footer">
        <div className="online-subtitle-fallbacks">
          {fallbackLinks.map((link) => (
            <a
              key={link.provider}
              className="secondary-button online-subtitle-fallback-link"
              href={link.url}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={14} />
              <span>{link.label}</span>
            </a>
          ))}
        </div>
        <div className="online-subtitle-footer-actions">
          <button
            className="secondary-button"
            type="button"
            disabled={isSearching || isBusy || !query.trim()}
            onClick={() => void runSearch(query)}
          >
            <RefreshCw size={14} />
            <span>重新搜索</span>
          </button>
          <button className="secondary-button" type="button" onClick={onClose} disabled={isBusy}>
            关闭
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
