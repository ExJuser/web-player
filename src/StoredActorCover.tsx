import { UserRound } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { createAmaneActorCoverUrl, readActorCover } from "./playerStorage";
import type { ActorProfile, VideoItem } from "./playerTypes";
import { useVideoThumbnail } from "./useVideoThumbnail";

export function hasNamedVideoArtwork(video: VideoItem) {
  return Boolean(video.posterFile || video.posterUrl || video.fanartFile || video.fanartUrl || video.thumbFile || video.thumbUrl);
}

type StoredActorCoverProps = {
  actor: Pick<ActorProfile, "id" | "name" | "amaneActorId" | "amaneHasImage" | "updatedAt">;
  fallbackVideo: VideoItem;
  libraryId: string | null;
  onAvailabilityChange?: (actorId: string, isAvailable: boolean) => void;
  onThumbnailError: (videoId: string) => void;
  version: number;
  showSourceBadge?: boolean;
  overlay?: ReactNode;
};

/**
 * 演员封面（2:3 竖幅优先）：依次尝试本地独立封面 → Amane 头像代理 → 代表作品缩略图。
 * 演员页与首页发现条共用同一份封面解析与错误回退逻辑。
 */
export function StoredActorCover({
  actor,
  fallbackVideo,
  libraryId,
  onAvailabilityChange,
  onThumbnailError,
  version,
  showSourceBadge = true,
  overlay,
}: StoredActorCoverProps) {
  const actorId = actor.id;
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [hasResolvedCover, setHasResolvedCover] = useState(false);
  const [amaneImageFailed, setAmaneImageFailed] = useState(false);
  const amaneCoverUrl = actor.amaneHasImage ? createAmaneActorCoverUrl(actor.amaneActorId ?? 0, actor.updatedAt) : null;
  const useAmaneCover = Boolean(amaneCoverUrl && !amaneImageFailed);
  const { url: fallbackThumbnailUrl } = useVideoThumbnail(useAmaneCover ? null : fallbackVideo);

  useEffect(() => {
    let isCancelled = false;
    let nextUrl: string | null = null;
    setCoverUrl(null);
    setHasResolvedCover(false);
    void readActorCover(libraryId, actorId).then((cover) => {
      if (isCancelled) return;
      onAvailabilityChange?.(actorId, Boolean(cover));
      setHasResolvedCover(true);
      if (!cover) return;
      nextUrl = URL.createObjectURL(cover);
      setCoverUrl(nextUrl);
    }).catch(() => {
      if (!isCancelled) {
        onAvailabilityChange?.(actorId, false);
        setHasResolvedCover(true);
      }
    });
    return () => {
      isCancelled = true;
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [actorId, libraryId, onAvailabilityChange, version]);

  // 演员资料刷新或换成另一个演员时，允许重新尝试之前失败过的 Amane 头像。
  useEffect(() => {
    setAmaneImageFailed(false);
  }, [actorId, actor.amaneActorId, actor.amaneHasImage, actor.updatedAt]);

  const source: "stored" | "amane" | "artwork" | "generated" | null = coverUrl
    ? "stored"
    : useAmaneCover
      ? "amane"
      : fallbackThumbnailUrl
        ? hasNamedVideoArtwork(fallbackVideo) ? "artwork" : "generated"
        : null;
  const visibleCoverUrl = source === "stored"
    ? coverUrl
    : source === "amane"
      ? amaneCoverUrl
      : fallbackThumbnailUrl;
  const sourceLabel = source === "stored" ? "独立封面" : source === "amane" ? "Amane 封面" : "自动封面";

  return (
    <span className={`actor-cover ${visibleCoverUrl ? "has-image" : ""} ${source ? `source-${source}` : ""} ${source === "generated" ? "generated-thumbnail" : ""}`}>
      {visibleCoverUrl ? (
        <img
          src={visibleCoverUrl}
          alt=""
          decoding="async"
          loading="lazy"
          draggable={false}
          onError={() => {
            if (source === "stored") {
              setCoverUrl(null);
              onAvailabilityChange?.(actorId, false);
            } else if (source === "amane") {
              // Amane 头像加载失败时回到影片缩略图，不能把影片缩略图也记成失败。
              setAmaneImageFailed(true);
            } else {
              onThumbnailError(fallbackVideo.id);
            }
          }}
        />
      ) : (
        <UserRound size={32} aria-label={`${actor.name}暂无封面`} />
      )}
      {showSourceBadge && visibleCoverUrl && (hasResolvedCover || source === "amane") ? (
        <small className={`actor-cover-source${source === "stored" ? " stored" : source === "amane" ? " amane" : " automatic"}`}>
          {sourceLabel}
        </small>
      ) : null}
      {overlay}
    </span>
  );
}
