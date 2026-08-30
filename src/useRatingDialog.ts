import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";

import { savePlayerVideoComment, savePlayerVideoRating } from "./playerStorage";
import type {
  VideoCommentStore,
  VideoItem,
  VideoRatingStore,
} from "./playerTypes";

type UseRatingDialogParams = {
  videosRef: MutableRefObject<VideoItem[]>;
  videoRatingsRef: MutableRefObject<VideoRatingStore>;
  videoCommentsRef: MutableRefObject<VideoCommentStore>;
  setVideoRatings: Dispatch<SetStateAction<VideoRatingStore>>;
  setVideoComments: Dispatch<SetStateAction<VideoCommentStore>>;
};

export function useRatingDialog({
  videosRef,
  videoRatingsRef,
  videoCommentsRef,
  setVideoRatings,
  setVideoComments,
}: UseRatingDialogParams) {
  const [ratingDialogVideoId, setRatingDialogVideoId] = useState<string | null>(null);
  const [ratingInput, setRatingInput] = useState("");
  const [ratingCommentInput, setRatingCommentInput] = useState("");
  const [ratingInitialInput, setRatingInitialInput] = useState("");
  const [ratingInitialCommentInput, setRatingInitialCommentInput] = useState("");
  const [ratingHoverValue, setRatingHoverValue] = useState<number | null>(null);
  const [ratingMessage, setRatingMessage] = useState("");
  const [ratingIsSaving, setRatingIsSaving] = useState(false);

  const ratingIsDirty =
    ratingInput !== ratingInitialInput || ratingCommentInput !== ratingInitialCommentInput;

  const ratingDialogVideoName =
    videosRef.current.find((video) => video.id === ratingDialogVideoId)?.name ?? "未选择视频";

  const closeRatingDialog = useCallback(() => {
    if (ratingIsSaving) return;
    setRatingDialogVideoId(null);
    setRatingHoverValue(null);
    setRatingMessage("");
  }, [ratingIsSaving]);

  const openVideoRatingDialog = useCallback(
    (video: VideoItem) => {
      const rating = videoRatingsRef.current[video.id];
      setRatingDialogVideoId(video.id);
      setRatingInput(typeof rating === "number" ? String(rating) : "");
      setRatingCommentInput(videoCommentsRef.current[video.id] ?? "");
      setRatingInitialInput(typeof rating === "number" ? String(rating) : "");
      setRatingInitialCommentInput(videoCommentsRef.current[video.id] ?? "");
      setRatingHoverValue(null);
      setRatingMessage("");
      setRatingIsSaving(false);
    },
    [videoCommentsRef, videoRatingsRef],
  );

  const saveRatingDialogValue = useCallback(async () => {
    if (!ratingDialogVideoId) return;
    if (ratingIsSaving || !ratingIsDirty) return;
    const video = videosRef.current.find((item) => item.id === ratingDialogVideoId);
    if (!video) return;
    const trimmed = ratingInput.trim();
    const rating = trimmed ? Number(trimmed) : null;
    if (rating !== null && (!Number.isFinite(rating) || rating < 0 || rating > 10)) {
      setRatingMessage("评分必须是 0 到 10。");
      return;
    }
    if (rating !== null && !Number.isInteger(rating * 2)) {
      setRatingMessage("评分需要以 0.5 为步进。");
      return;
    }

    const comment = ratingCommentInput.trim();
    setRatingIsSaving(true);
    setRatingMessage("");
    try {
      await Promise.all([
        savePlayerVideoRating(video.id, rating),
        savePlayerVideoComment(video.id, comment),
      ]);

      const nextVideoRatings = { ...videoRatingsRef.current };
      if (rating === null) {
        delete nextVideoRatings[video.id];
      } else {
        nextVideoRatings[video.id] = rating;
      }
      videoRatingsRef.current = nextVideoRatings;
      setVideoRatings(nextVideoRatings);

      const nextVideoComments = { ...videoCommentsRef.current };
      if (comment) {
        nextVideoComments[video.id] = comment;
      } else {
        delete nextVideoComments[video.id];
      }
      videoCommentsRef.current = nextVideoComments;
      setVideoComments(nextVideoComments);
      setRatingDialogVideoId(null);
    } catch {
      setRatingMessage("保存失败，请确认通过 npm run dev 或 npm run preview 启动后重试。");
    } finally {
      setRatingIsSaving(false);
    }
  }, [
    ratingCommentInput,
    ratingDialogVideoId,
    ratingIsDirty,
    ratingIsSaving,
    ratingInput,
    setVideoComments,
    setVideoRatings,
    videoCommentsRef,
    videoRatingsRef,
    videosRef,
  ]);

  const clearRatingDialogValue = useCallback(() => {
    setRatingInput("");
    setRatingCommentInput("");
    setRatingHoverValue(null);
    setRatingMessage("");
  }, []);

  const resetRatingDialogValue = useCallback(() => {
    setRatingInput(ratingInitialInput);
    setRatingCommentInput(ratingInitialCommentInput);
    setRatingHoverValue(null);
    setRatingMessage("");
  }, [ratingInitialCommentInput, ratingInitialInput]);

  return {
    clearRatingDialogValue,
    closeRatingDialog,
    isRatingDialogOpen: Boolean(ratingDialogVideoId),
    openVideoRatingDialog,
    ratingCommentInput,
    ratingDialogVideoName,
    ratingHoverValue,
    ratingIsDirty,
    ratingIsSaving,
    ratingInput,
    ratingMessage,
    resetRatingDialogValue,
    saveRatingDialogValue,
    setRatingCommentInput,
    setRatingHoverValue,
    setRatingInput,
    setRatingMessage,
  };
}
