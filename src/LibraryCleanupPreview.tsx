import { useEffect, useRef, useState } from "react";
import { Copy, Film, FolderOpen, Maximize2, TriangleAlert, X } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import { fetchLocalJson } from "./localApiClient";
import { isUsableCachedPlayability } from "./mediaPlayabilityCache";
import {
  formatCleanupBytes,
  formatCleanupTimestamp,
  cleanupCategoryLabel,
  cleanupCategoryRiskNote,
  type CleanupItem,
} from "./libraryCleanup";
import type { MediaProbeResponse } from "./appTypes";
import type { VideoPlayability } from "./playerTypes";
import { getCleanupPreviewKind } from "./libraryCleanupCore.mjs";

type LibraryCleanupPreviewProps = {
  item: CleanupItem | null;
  /** 磁盘完整路径；媒体库没配置本机路径时为空串。 */
  absolutePath: string;
  onCopyPath: (item: { rootId: string; relativePath: string }) => void;
  /** 「打开所在文件夹」：服务端拉起系统文件管理器定位这个文件。 */
  onRevealInFolder: (item: { rootId: string; relativePath: string }) => void;
  /** 当前条目所在媒体库能不能定位（没有本机路径时只能退回复制路径）。 */
  canReveal: boolean;
  revealDisabledReason?: string;
};

function encodeCleanupMediaUrl(rootId: string, relativePath: string) {
  return `/api/media/${encodeURIComponent(rootId)}/${relativePath
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

/**
 * 就地预览。
 *
 * 视频可播性**不按扩展名猜**：首次试看按需调用 /api/media/probe（单文件、结果进 media_probe_cache），
 * 按返回的 containerUndemuxable / unsupported / canRemux 给文案，口径与播放器画面区提示卡一致。
 * 常见图片直接复用 /api/media 显示，不做无意义的 ffprobe。
 */
export function LibraryCleanupPreview({ item, absolutePath, onCopyPath, onRevealInFolder, canReveal, revealDisabledReason }: LibraryCleanupPreviewProps) {
  const [playability, setPlayability] = useState<VideoPlayability | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  // 面板本身很窄（右侧一列），所以另给一个整屏放大：图片按原比例 contain，视频带控件。
  const [isZoomed, setIsZoomed] = useState(false);
  const stageVideoRef = useRef<HTMLVideoElement | null>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    setPlayability(null);
    setProbeError(null);
    setMediaError(false);
    setIsZoomed(false);
    if (!item || getCleanupPreviewKind({ name: item.name }) !== "video") {
      setIsProbing(false);
      return undefined;
    }
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setIsProbing(true);
    void fetchLocalJson<MediaProbeResponse>("/api/media/probe", {
      method: "POST",
      body: JSON.stringify({ rootId: item.rootId, relativePath: item.relativePath }),
    }).then((payload) => {
      if (requestSeq.current !== seq) return;
      setPlayability(payload.playability ?? null);
      setProbeError(null);
    }).catch((error) => {
      if (requestSeq.current !== seq) return;
      setProbeError(error instanceof Error ? error.message : "媒体探测失败。");
    }).finally(() => {
      if (requestSeq.current === seq) setIsProbing(false);
    });
    return () => {
      requestSeq.current += 1;
    };
  }, [item]);

  if (!item) {
    return (
      <aside className="library-cleanup-preview" aria-label="预览">
        <div className="library-cleanup-preview-empty">
          <Film size={28} aria-hidden="true" />
          <strong>点击左侧清单里的文件即可在这里预览</strong>
          <span>支持媒体库白名单内的视频和常见图片；其他文件只提供复制路径。</span>
        </div>
      </aside>
    );
  }

  const usablePlayability = isUsableCachedPlayability(playability) ? playability : null;
  const previewKind = getCleanupPreviewKind({ name: item.name });
  const isUndemuxable = usablePlayability?.containerUndemuxable === true;
  const isUnsupported = usablePlayability?.status === "unsupported";
  const canRemux = usablePlayability?.canRemux === true;
  const mediaUrl = encodeCleanupMediaUrl(item.rootId, item.relativePath);
  // 面板里正在显示的就是媒体本身时，才提供「放大」。
  const showsImage = previewKind === "image" && !mediaError;
  const showsVideo = previewKind === "video" && !isUndemuxable && !mediaError;
  const canShowMedia = showsImage || showsVideo;
  const openZoom = () => {
    // 放大后画面搬进浮层：面板里那个视频先停下，免得两个 <video> 同时出声。
    stageVideoRef.current?.pause();
    setIsZoomed(true);
  };

  return (
    <aside className="library-cleanup-preview" aria-label="预览">
      <div className="library-cleanup-preview-head">
        <strong title={item.relativePath}>{item.name}</strong>
        <span className="library-cleanup-badge">{cleanupCategoryLabel(item.category)}</span>
      </div>
      <div className="library-cleanup-preview-stage">
        {showsImage ? (
          <img
            key={`${item.rootId}|${item.relativePath}`}
            className="library-cleanup-preview-image"
            src={mediaUrl}
            alt={item.name}
            onError={() => setMediaError(true)}
          />
        ) : showsVideo ? (
          <video
            key={`${item.rootId}|${item.relativePath}`}
            ref={stageVideoRef}
            className="library-cleanup-preview-video"
            controls
            preload="metadata"
            src={mediaUrl}
            onError={() => setMediaError(true)}
          />
        ) : (
          <div className="library-cleanup-preview-notice" role="status">
            {isProbing ? (
              <span>正在探测这个文件能不能在浏览器里播放…</span>
            ) : probeError ? (
              <>
                <TriangleAlert size={18} aria-hidden="true" />
                <span>探测失败：{probeError}</span>
                <span className="library-cleanup-preview-hint">可以点「复制路径」后确认文件，或稍后重试。</span>
              </>
            ) : isUndemuxable ? (
              <>
                <TriangleAlert size={18} aria-hidden="true" />
                <span>浏览器不解封装这个容器，无法直接预览。</span>
                {canRemux ? (
                  <span className="library-cleanup-preview-hint">可以在播放器里对它使用「生成兼容 MP4」后再播放。</span>
                ) : null}
              </>
            ) : isUnsupported ? (
              <>
                <TriangleAlert size={18} aria-hidden="true" />
                <span>这个文件的编码可能无法在浏览器里解码。</span>
                <span className="library-cleanup-preview-hint">如果本机有硬解，播放器里仍可能播放；试看面板只能给出复制路径。</span>
              </>
            ) : previewKind === null ? (
              <>
                <Film size={18} aria-hidden="true" />
                <span>这个格式不在预览范围内。</span>
              </>
            ) : mediaError ? (
              <>
                <TriangleAlert size={18} aria-hidden="true" />
                <span>浏览器无法显示这个文件。</span>
                <span className="library-cleanup-preview-hint">文件可能已损坏，或浏览器不支持它的实际编码，请确认后再清理。</span>
              </>
            ) : null}
          </div>
        )}
      </div>
      <dl className="library-cleanup-preview-meta">
        <div><dt>大小</dt><dd>{formatCleanupBytes(item.size)}</dd></div>
        <div><dt>修改时间</dt><dd>{formatCleanupTimestamp(item.lastModified)}</dd></div>
        <div>
          <dt>完整路径</dt>
          <dd title={absolutePath || undefined}>
            {absolutePath || "（这个媒体库没有配置本机路径，只有相对路径）"}
          </dd>
        </div>
        <div><dt>相对路径</dt><dd title={item.relativePath}>{item.relativePath}</dd></div>
        <div><dt>风险提示</dt><dd>{cleanupCategoryRiskNote(item.category)}</dd></div>
      </dl>
      <div className="library-cleanup-preview-actions">
        {canShowMedia ? (
          <button className="secondary-button library-cleanup-preview-zoom" type="button" onClick={openZoom}>
            <Maximize2 size={16} />
            放大预览
          </button>
        ) : null}
        {/* 「打开所在文件夹」是主入口（复制路径的下一个动作本来就是去文件管理器定位），
            复制路径留作兜底：媒体库没有本机路径时只有它能用。 */}
        <div className="library-cleanup-preview-row-actions">
          <button
            className="text-button library-cleanup-reveal-button"
            type="button"
            disabled={!canReveal}
            title={revealDisabledReason ?? `在文件管理器中打开所在文件夹：${absolutePath || item.relativePath}`}
            onClick={() => onRevealInFolder({ rootId: item.rootId, relativePath: item.relativePath })}
          >
            <FolderOpen size={15} />
            打开所在文件夹
          </button>
          <button
            className="text-button library-cleanup-preview-copy"
            type="button"
            onClick={() => onCopyPath({ rootId: item.rootId, relativePath: item.relativePath })}
          >
            <Copy size={15} />
            复制路径
          </button>
        </div>
      </div>
      <p className="library-cleanup-preview-footnote">
        预览不会写播放进度、不进播放队列、也不写刷片曝光。
      </p>

      {/* 放大预览：右侧一列再宽也有限，整屏浮层里按原比例显示，图片能看细节、视频能正常播放。 */}
      <ModalDialog
        open={isZoomed && canShowMedia}
        onClose={() => setIsZoomed(false)}
        ariaLabel="放大预览"
        className="library-cleanup-zoom-dialog"
      >
        <div className="library-cleanup-zoom-head">
          <strong title={item.relativePath}>{item.name}</strong>
          <button className="icon-button" type="button" aria-label="关闭放大预览" onClick={() => setIsZoomed(false)}>
            <X size={16} />
          </button>
        </div>
        {showsImage ? (
          <img className="library-cleanup-zoom-media" src={mediaUrl} alt={item.name} onError={() => setMediaError(true)} />
        ) : showsVideo ? (
          <video className="library-cleanup-zoom-media" controls preload="metadata" src={mediaUrl} onError={() => setMediaError(true)} />
        ) : null}
        <p className="library-cleanup-zoom-path">{absolutePath || item.relativePath}</p>
      </ModalDialog>
    </aside>
  );
}
