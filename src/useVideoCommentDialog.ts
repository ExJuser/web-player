import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";

import { savePlayerVideoComment } from "./playerStorage";
import type { VideoCommentStore, VideoItem } from "./playerTypes";
import { getVideoScore, maxVideoScore } from "./videoScore";

type UseVideoCommentDialogParams = {
  /**
   * 渲染期要用的影片列表（state 本身）。
   * `videosRef` 里是同一份数据，但 ref 是"给回调读最新值"用的，不是渲染期数据源——
   * 在渲染期读它会让"把 ref 同步搬进 effect"这类改动产生一帧旧值（审计文档 E-2）。
   */
  videos: VideoItem[];
  videosRef: MutableRefObject<VideoItem[]>;
  videoCommentsRef: MutableRefObject<VideoCommentStore>;
  setVideoComments: Dispatch<SetStateAction<VideoCommentStore>>;
};

/**
 * 影片备注弹窗。
 *
 * 评分不再是用户输入项：Amane 刮削写进 NFO 的站点评分由 `videoScores` 只读派生，
 * 这里只在弹窗里展示，能编辑的只有备注（`videoComments`）。
 */
export function useVideoCommentDialog({
  videos,
  videosRef,
  videoCommentsRef,
  setVideoComments,
}: UseVideoCommentDialogParams) {
  const [commentDialogVideoId, setCommentDialogVideoId] = useState<string | null>(null);
  const [commentInput, setCommentInput] = useState("");
  const [commentInitialInput, setCommentInitialInput] = useState("");
  const [commentMessage, setCommentMessage] = useState("");
  const [commentIsSaving, setCommentIsSaving] = useState(false);

  const commentIsDirty = commentInput !== commentInitialInput;

  const commentDialogVideo = videos.find((video) => video.id === commentDialogVideoId);
  const commentDialogVideoName = commentDialogVideo?.name ?? "未选择视频";
  const commentDialogVideoScore = commentDialogVideo ? getVideoScore(commentDialogVideo.nfoMetadata) : undefined;

  const closeCommentDialog = useCallback(() => {
    if (commentIsSaving) return;
    setCommentDialogVideoId(null);
    setCommentMessage("");
  }, [commentIsSaving]);

  const openVideoCommentDialog = useCallback(
    (video: VideoItem) => {
      const comment = videoCommentsRef.current[video.id] ?? "";
      setCommentDialogVideoId(video.id);
      setCommentInput(comment);
      setCommentInitialInput(comment);
      setCommentMessage("");
      setCommentIsSaving(false);
    },
    [videoCommentsRef],
  );

  const saveVideoCommentValue = useCallback(async () => {
    if (!commentDialogVideoId) return;
    if (commentIsSaving || !commentIsDirty) return;
    const video = videosRef.current.find((item) => item.id === commentDialogVideoId);
    if (!video) return;

    const comment = commentInput.trim();
    setCommentIsSaving(true);
    setCommentMessage("");
    try {
      await savePlayerVideoComment(video.id, comment);
      const nextVideoComments = { ...videoCommentsRef.current };
      if (comment) {
        nextVideoComments[video.id] = comment;
      } else {
        delete nextVideoComments[video.id];
      }
      videoCommentsRef.current = nextVideoComments;
      setVideoComments(nextVideoComments);
      setCommentDialogVideoId(null);
    } catch {
      setCommentMessage("保存失败，请确认通过 npm run dev 或 npm run preview 启动后重试。");
    } finally {
      setCommentIsSaving(false);
    }
  }, [
    commentDialogVideoId,
    commentInput,
    commentIsDirty,
    commentIsSaving,
    setVideoComments,
    videoCommentsRef,
    videosRef,
  ]);

  const clearVideoCommentValue = useCallback(() => {
    setCommentInput("");
    setCommentMessage("");
  }, []);

  const resetVideoCommentValue = useCallback(() => {
    setCommentInput(commentInitialInput);
    setCommentMessage("");
  }, [commentInitialInput]);

  return {
    clearVideoCommentValue,
    closeCommentDialog,
    commentDialogVideoName,
    commentDialogVideoScore,
    commentInput,
    commentIsDirty,
    commentIsSaving,
    commentMessage,
    isCommentDialogOpen: Boolean(commentDialogVideoId),
    maxVideoScore,
    openVideoCommentDialog,
    resetVideoCommentValue,
    saveVideoCommentValue,
    setCommentMessage,
    setCommentInput,
  };
}
