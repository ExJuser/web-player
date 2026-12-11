import { Film, ImagePlus, Upload, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from "react";

import type { ActorCoverAnchor } from "./actorCoverImage";
import { ModalDialog } from "./ModalDialog";
import { readAmaneActorCoverCandidates, type AmaneActorCoverCandidate } from "./playerStorage";
import type { VideoItem } from "./playerTypes";
import { useVideoThumbnail } from "./useVideoThumbnail";

/** 弹窗里最多陈列多少部库内作品；再多就该去下面的影片列表里找。 */
const maxVideoCandidates = 8;

type ActorCoverPickerActor = {
  id: string;
  name: string;
  amaneActorId?: number;
  updatedAt?: number;
};

export type ActorCoverPickerProps = {
  isOpen: boolean;
  actor: ActorCoverPickerActor;
  /** 该演员名下的影片，按"最近"排好序后传进来；内部只取前几部。 */
  videos: VideoItem[];
  /** 与 `actorCoverPendingAction` 同源；非空时整窗禁用，避免重复点选。 */
  pendingAction: string | null;
  onClose: () => void;
  onPickAmaneCover: (index: number, anchor: ActorCoverAnchor) => void;
  onPickVideoCover: (video: VideoItem, anchor: ActorCoverAnchor) => void;
  onUploadCover: (file: File, anchor: ActorCoverAnchor) => void;
};

/**
 * 封面锚点：横图/方图默认偏上，竖图裁切时两者差别很小。
 * 这个选择只影响"接下来选中的那张图"，不回溯已保存的封面。
 */
function AnchorSwitcher({ anchor, onChange, disabled }: { anchor: ActorCoverAnchor; onChange: (anchor: ActorCoverAnchor) => void; disabled: boolean }) {
  const options: Array<{ value: ActorCoverAnchor; label: string; hint: string }> = [
    { value: "top", label: "偏上取景", hint: "横图和方图把人物头部留在画面里" },
    { value: "center", label: "居中取景", hint: "竖图居中裁切，与本地上传一致" },
  ];
  return (
    <div className="actor-cover-anchor" role="group" aria-label="裁切取景">
      <span className="actor-cover-picker-label">裁切</span>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`actor-cover-anchor-option${anchor === option.value ? " is-active" : ""}`}
          aria-pressed={anchor === option.value}
          title={option.hint}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Amane 候选图的一张：加载失败时明确标记，不静默留白。 */
function AmaneCoverCandidateTile({
  candidate,
  isPending,
  disabled,
  onPick,
}: {
  candidate: AmaneActorCoverCandidate;
  isPending: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      className={`actor-cover-candidate${failed ? " is-unavailable" : ""}`}
      disabled={disabled || failed}
      aria-label={failed ? `第 ${candidate.index + 1} 张候选图不可用` : `使用第 ${candidate.index + 1} 张 Amane 候选图`}
      onClick={onPick}
    >
      {failed
        ? <span className="actor-cover-candidate-empty"><Film size={22} /><small>该图不可用</small></span>
        : <img src={candidate.url} alt="" decoding="async" loading="lazy" draggable={false} onError={() => setFailed(true)} />}
      {isPending ? <span className="actor-cover-candidate-pending">保存中…</span> : null}
    </button>
  );
}

/** 库内作品的一张剧照缩略图（走项目统一的缩略图调度）。 */
function VideoCoverCandidateTile({
  video,
  isPending,
  disabled,
  onPick,
}: {
  video: VideoItem;
  isPending: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const { url } = useVideoThumbnail(video);
  return (
    <button
      type="button"
      className={`actor-cover-candidate is-video${url ? " has-image" : ""}`}
      disabled={disabled}
      title={video.name}
      aria-label={`用《${video.name}》的剧照作为封面`}
      onClick={onPick}
    >
      {url ? <img src={url} alt="" decoding="async" loading="lazy" draggable={false} /> : <Film size={22} />}
      {isPending ? <span className="actor-cover-candidate-pending">保存中…</span> : null}
    </button>
  );
}

/**
 * 演员封面选择弹窗。
 *
 * 图源按"零外部依赖 → 库内已有素材 → 本地上传"排列：Amane 的 `image_urls` 往往有
 * 好几张不同时期的宣发照，先让人把手头已有的候选图用起来，再考虑外部图库。
 * 所有候选图都是本机代理地址（`/api/player-data/actor-images/...`），浏览器不直连外部站点。
 */
export function ActorCoverPicker({
  isOpen,
  actor,
  videos,
  pendingAction,
  onClose,
  onPickAmaneCover,
  onPickVideoCover,
  onUploadCover,
}: ActorCoverPickerProps) {
  const titleId = useId();
  const descriptionId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [anchor, setAnchor] = useState<ActorCoverAnchor>("top");
  const [candidates, setCandidates] = useState<AmaneActorCoverCandidate[]>([]);
  const [candidatesState, setCandidatesState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [candidatesMessage, setCandidatesMessage] = useState("");
  const amaneActorId = Number(actor.amaneActorId) || 0;
  const isBusy = Boolean(pendingAction);

  useEffect(() => {
    if (!isOpen) return undefined;
    if (!amaneActorId) {
      setCandidates([]);
      setCandidatesState("ready");
      setCandidatesMessage("");
      return undefined;
    }
    let isCancelled = false;
    setCandidatesState("loading");
    setCandidatesMessage("");
    readAmaneActorCoverCandidates(amaneActorId, actor.updatedAt ?? 0)
      .then((list) => {
        if (isCancelled) return;
        setCandidates(list);
        // 拉到了但只有一张时也算 ready：那说明这位演员在 Amane 就一张图。
        setCandidatesState("ready");
      })
      .catch((error) => {
        if (isCancelled) return;
        setCandidates([]);
        setCandidatesState("error");
        setCandidatesMessage(error instanceof Error ? error.message : "Amane 候选图读取失败。");
      });
    return () => {
      isCancelled = true;
    };
  }, [amaneActorId, actor.updatedAt, isOpen]);

  // 换人时把上一次的取景选择和候选图状态清掉，避免把 A 的选择带到 B 身上。
  useEffect(() => {
    setAnchor("top");
  }, [actor.id]);

  const recentVideos = useMemo(() => videos.slice(0, maxVideoCandidates), [videos]);

  const handleFileChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    onUploadCover(file, anchor);
    // 选完就关窗：保存进度与结果统一由页面顶部的提示条反馈，弹窗不抢焦点。
    onClose();
  }, [anchor, onClose, onUploadCover]);

  // 三个分区共用同一个"选完即关"的口径，避免每处各写一遍关闭时机。
  const pickAndClose = useCallback((action: () => void) => {
    action();
    onClose();
  }, [onClose]);

  return (
    <ModalDialog
      open={isOpen}
      labelledBy={titleId}
      describedBy={descriptionId}
      onClose={onClose}
      busy={isBusy}
      closeOnBackdrop={!isBusy}
      className="actor-cover-picker"
      portal
    >
      <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose} disabled={isBusy}>
        <X size={18} />
      </button>
      <div className="dialog-copy">
        <h2 id={titleId}>选择演员封面</h2>
        <p id={descriptionId}>为「{actor.name}」挑一张 2:3 竖幅封面，选中后会立即保存并替换当前封面。</p>
      </div>

      <AnchorSwitcher anchor={anchor} onChange={setAnchor} disabled={isBusy} />

      <div className="actor-cover-picker-groups">
        <section className="actor-cover-picker-group" aria-label="Amane 候选图">
          <div className="actor-cover-picker-group-head">
            <span className="actor-cover-picker-label">Amane 候选图</span>
            {candidatesState === "ready" && candidates.length > 1 ? <small>共 {candidates.length} 张</small> : null}
          </div>
          {candidatesState === "loading" ? <p className="actor-cover-picker-hint is-loading">正在读取 Amane 候选图…</p> : null}
          {candidatesState === "error" ? (
            <p className="actor-cover-picker-hint is-error">{candidatesMessage || "Amane 候选图读取失败。"}</p>
          ) : null}
          {candidatesState === "ready" && !candidates.length ? (
            <p className="actor-cover-picker-hint">{amaneActorId ? "Amane 上没有这位演员的可用图片。" : "这位演员还没有关联 Amane 档案。"}</p>
          ) : null}
          {candidates.length ? (
            <div className="actor-cover-candidate-grid">
              {candidates.map((candidate) => (
                <AmaneCoverCandidateTile
                  key={candidate.index}
                  candidate={candidate}
                  isPending={pendingAction === `cover:amane:${candidate.index}`}
                  disabled={isBusy}
                  onPick={() => pickAndClose(() => onPickAmaneCover(candidate.index, anchor))}
                />
              ))}
            </div>
          ) : null}
        </section>

        {recentVideos.length ? (
          <section className="actor-cover-picker-group" aria-label="库内作品剧照">
            <div className="actor-cover-picker-group-head">
              <span className="actor-cover-picker-label">库内作品剧照</span>
              <small>最近 {recentVideos.length} 部</small>
            </div>
            <div className="actor-cover-candidate-grid is-video">
              {recentVideos.map((video) => (
                <VideoCoverCandidateTile
                  key={video.id}
                  video={video}
                  isPending={pendingAction === `set:${video.id}`}
                  disabled={isBusy}
                  onPick={() => pickAndClose(() => onPickVideoCover(video, anchor))}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section className="actor-cover-picker-group" aria-label="本地上传">
          <div className="actor-cover-picker-group-head">
            <span className="actor-cover-picker-label">本地上传</span>
          </div>
          <div className="actor-cover-picker-upload">
            <input ref={fileInputRef} type="file" accept="image/*" hidden onChange={handleFileChange} />
            <button
              className="secondary-button"
              type="button"
              disabled={isBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              {pendingAction === `upload:${actor.id}` ? <><ImagePlus size={15} /> 上传中…</> : <><Upload size={15} /> 选择本地图片</>}
            </button>
            <small>支持 JPG / PNG / WebP，不超过 20 MB，会按当前取景裁成 2:3。</small>
          </div>
        </section>
      </div>

      <div className="dialog-actions">
        <button className="secondary-button" type="button" onClick={onClose} disabled={isBusy} data-dialog-initial-focus>
          关闭
        </button>
      </div>
    </ModalDialog>
  );
}
