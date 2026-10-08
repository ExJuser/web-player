import { removeVideoVersionRelationVideoId } from "./videoVersionRelations";
import type {
  ProgressStore,
  SubtitleItem,
  VideoActorOverrideStore,
  VideoCommentStore,
  VideoEditSegmentStore,
  VideoHighlightStore,
  VideoItem,
  VideoRatingStore,
  VideoStatsStore,
  VideoTagStore,
  VideoVersionRelationGroup,
  WatchActivityStore,
} from "./playerTypes";

/**
 * 从"所有按影片存的数据"里摘掉一部影片（审计文档 F-2）。
 *
 * 原先这段逻辑直接写在 `App.tsx` 的 `removeDeletedVideoFromState` 里：14 个 store 逐个
 * `{ ...ref }` + `delete`，跟着一串 ref 赋值与 setState。抽出来的价值不在省行数，而在于
 * **"哪些 store 带影片维度"变成一处可测的清单**——漏一个的后果是残留孤儿数据（例如删片后
 * 观看记录里还留着它的行），而这种漏法在 200 行的命令式代码里几乎看不出来。
 *
 * 纯函数：不改输入，也不碰 ref / URL / state，调用方负责写回与释放 object URL。
 */

export type VideoRemovalInput = {
  videoId: string;
  /** 该影片在统计表里的键（`createVideoStatsKey`，不是影片 id）。 */
  statsKey: string;
  videos: readonly VideoItem[];
  progress: ProgressStore;
  videoTags: VideoTagStore;
  videoActorOverrides: VideoActorOverrideStore;
  videoRatings: VideoRatingStore;
  videoComments: VideoCommentStore;
  videoStats: VideoStatsStore;
  watchActivity: WatchActivityStore;
  videoHighlights: VideoHighlightStore;
  videoEditSegments: VideoEditSegmentStore;
  favoriteVideoIds: ReadonlySet<string>;
  subtitles: readonly SubtitleItem[];
  videoVersionRelationGroups: readonly VideoVersionRelationGroup[];
};

/** 删除一部影片时要跟着摘掉的 store 清单：新增一类"按影片存"的数据时补在这里。 */
export const videoScopedStoreKinds = [
  "progress",
  "videoTags",
  "videoActorOverrides",
  "videoRatings",
  "videoComments",
  "videoStats",
  "watchActivity",
  "videoHighlights",
  "videoEditSegments",
  "favorites",
  "subtitles",
  "videoVersionRelationGroups",
] as const;

export function removeVideoFromPlayerStores(input: VideoRemovalInput) {
  const { videoId, statsKey } = input;
  const nextProgress = { ...input.progress };
  const nextVideoTags = { ...input.videoTags };
  const nextVideoActorOverrides = { ...input.videoActorOverrides };
  const nextVideoRatings = { ...input.videoRatings };
  const nextVideoComments = { ...input.videoComments };
  const nextVideoStats = { ...input.videoStats };
  const nextVideoHighlights = { ...input.videoHighlights };
  const nextVideoEditSegments = { ...input.videoEditSegments };
  const nextFavoriteVideoIds = new Set(input.favoriteVideoIds);
  const nextWatchActivity = Object.fromEntries(
    Object.entries(input.watchActivity).filter(([, activity]) => activity.videoId !== videoId),
  );

  delete nextProgress[videoId];
  delete nextVideoTags[videoId];
  delete nextVideoActorOverrides[videoId];
  delete nextVideoRatings[videoId];
  delete nextVideoComments[videoId];
  delete nextVideoStats[statsKey];
  delete nextVideoHighlights[videoId];
  delete nextVideoEditSegments[videoId];
  nextFavoriteVideoIds.delete(videoId);

  return {
    videos: input.videos.filter((item) => item.id !== videoId),
    progress: nextProgress,
    videoTags: nextVideoTags,
    videoActorOverrides: nextVideoActorOverrides,
    videoRatings: nextVideoRatings,
    videoComments: nextVideoComments,
    videoStats: nextVideoStats,
    watchActivity: nextWatchActivity,
    videoHighlights: nextVideoHighlights,
    videoEditSegments: nextVideoEditSegments,
    favoriteVideoIds: nextFavoriteVideoIds,
    subtitles: input.subtitles.filter((subtitle) => subtitle.videoId !== videoId),
    videoVersionRelationGroups: removeVideoVersionRelationVideoId([...input.videoVersionRelationGroups], videoId),
  };
}
