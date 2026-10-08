import { useCallback, useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import { fetchLocalJson as fetchJson } from "./localApiClient";
import { revokeObjectUrl } from "./appResourceCleanup";
import type { ExtractedEmbeddedSubtitle } from "./subtitleMedia";
import { createSubtitleUrl } from "./subtitleMedia";
import { isObjectUrl } from "./playerLibraryUtils";
import type { EmbeddedSubtitleTrack, PlayerDataStore, SubtitleItem, VideoItem } from "./playerTypes";
import {
  createPersistedEmbeddedSubtitles,
  resolveRestoredEmbeddedSubtitleSelection,
} from "./playerUiState";

type UseEmbeddedSubtitleControllerOptions = {
  autoSubtitleSelectionVideoIdRef: MutableRefObject<string | null>;
  cachedEmbeddedSubtitleLookupKeysRef: MutableRefObject<Set<string>>;
  canUseEmbeddedSubtitles: boolean;
  currentMediaRootId: string | null;
  currentVideo: VideoItem | null;
  currentVideoSubtitles: SubtitleItem[];
  saveCurrentPlayerDataStore: (overrides?: Partial<PlayerDataStore>) => Promise<void>;
  selectedSubtitleIdRef: MutableRefObject<string>;
  setMessage: (message: string, tone?: "info" | "warning" | "error") => void;
  setSubtitles: Dispatch<SetStateAction<SubtitleItem[]>>;
  subtitlesRef: MutableRefObject<SubtitleItem[]>;
  updateSelectedSubtitleId: (nextSubtitleId: string) => void;
};

export function useEmbeddedSubtitleController({
  autoSubtitleSelectionVideoIdRef,
  cachedEmbeddedSubtitleLookupKeysRef,
  canUseEmbeddedSubtitles,
  currentMediaRootId,
  currentVideo,
  currentVideoSubtitles,
  saveCurrentPlayerDataStore,
  selectedSubtitleIdRef,
  setMessage,
  setSubtitles,
  subtitlesRef,
  updateSelectedSubtitleId,
}: UseEmbeddedSubtitleControllerOptions) {
  const probeEmbeddedSubtitleTracksForVideo = useCallback(async (video: VideoItem, rootId: string) => {
    const payload = await fetchJson<{ tracks: EmbeddedSubtitleTrack[] }>("/api/subtitles/embedded/probe", {
      method: "POST",
      body: JSON.stringify({
        rootId,
        relativePath: video.relativePath,
      }),
    });
    return payload.tracks;
  }, []);

  const loadCachedEmbeddedSubtitlesForVideo = useCallback(
    async (video: VideoItem, rootId: string) => {
      const tracks = await probeEmbeddedSubtitleTracksForVideo(video, rootId);
      const restoredSubtitles = (
        await Promise.all(
          tracks
            .filter((track) => track.extractable)
            .map(async (track) => {
              try {
                const payload = await fetchJson<ExtractedEmbeddedSubtitle>("/api/subtitles/embedded/cached", {
                  method: "POST",
                  body: JSON.stringify({
                    rootId,
                    relativePath: video.relativePath,
                    streamIndex: track.streamIndex,
                  }),
                });
                if (!payload.text.trim()) return null;

                const language = track.language ? ` ${track.language}` : "";
                const title = track.title ? ` ${track.title}` : "";
                const subtitle: SubtitleItem = {
                  id: `embedded:${video.id}:${payload.id}`,
                  name: `内封字幕${language}${title}`.trim(),
                  relativePath: `${video.relativePath}#subtitle-${track.streamIndex}`,
                  url: "",
                  source: "embedded",
                  rawText: payload.text,
                  format: payload.format,
                  videoId: video.id,
                  embeddedTrack: track,
                };
                return {
                  ...subtitle,
                  url: await createSubtitleUrl(subtitle),
                };
              } catch {
                return null;
              }
            }),
        )
      ).filter((subtitle): subtitle is SubtitleItem => Boolean(subtitle));

      if (!restoredSubtitles.length) return;
      const restoredIds = new Set(restoredSubtitles.map((subtitle) => subtitle.id));
      subtitlesRef.current
        .filter((subtitle) => restoredIds.has(subtitle.id) && subtitle.url && isObjectUrl(subtitle.url))
        .forEach((subtitle) => revokeObjectUrl(subtitle.url));
      const nextSubtitles = [
        ...subtitlesRef.current.filter((subtitle) => !restoredIds.has(subtitle.id)),
        ...restoredSubtitles,
      ];
      subtitlesRef.current = nextSubtitles;
      setSubtitles(nextSubtitles);
      const nextSelection = resolveRestoredEmbeddedSubtitleSelection(
        selectedSubtitleIdRef.current,
        restoredSubtitles,
        video.id,
        autoSubtitleSelectionVideoIdRef.current,
      );
      if (nextSelection !== selectedSubtitleIdRef.current) {
        autoSubtitleSelectionVideoIdRef.current = null;
        updateSelectedSubtitleId(nextSelection);
      }
      void saveCurrentPlayerDataStore({
        embeddedSubtitles: createPersistedEmbeddedSubtitles(nextSubtitles),
      });
    },
    [
      autoSubtitleSelectionVideoIdRef,
      probeEmbeddedSubtitleTracksForVideo,
      saveCurrentPlayerDataStore,
      selectedSubtitleIdRef,
      setSubtitles,
      subtitlesRef,
      updateSelectedSubtitleId,
    ],
  );

  const loadEmbeddedSubtitleForVideo = useCallback(
    async (video: VideoItem, rootId: string, track: EmbeddedSubtitleTrack, options?: { select?: boolean }) => {
      if (!track.extractable) return null;
      const existing = subtitlesRef.current.find(
        (subtitle) =>
          subtitle.source === "embedded" &&
          subtitle.videoId === video.id &&
          subtitle.embeddedTrack?.streamIndex === track.streamIndex,
      );
      if (existing) {
        if (options?.select) updateSelectedSubtitleId(existing.id);
        return existing;
      }

      const payload = await fetchJson<ExtractedEmbeddedSubtitle>("/api/subtitles/embedded/extract", {
        method: "POST",
        body: JSON.stringify({
          rootId,
          relativePath: video.relativePath,
          streamIndex: track.streamIndex,
        }),
      });
      const language = track.language ? ` ${track.language}` : "";
      const title = track.title ? ` ${track.title}` : "";
      const subtitle: SubtitleItem = {
        id: `embedded:${video.id}:${payload.id}`,
        name: `内封字幕${language}${title}`.trim(),
        relativePath: `${video.relativePath}#subtitle-${track.streamIndex}`,
        url: "",
        source: "embedded",
        rawText: payload.text,
        format: payload.format,
        videoId: video.id,
        embeddedTrack: track,
      };
      const subtitleWithUrl = {
        ...subtitle,
        url: await createSubtitleUrl(subtitle),
      };
      const nextPersistedEmbeddedSubtitles = createPersistedEmbeddedSubtitles([
        ...subtitlesRef.current.filter((item) => item.id !== subtitleWithUrl.id),
        subtitleWithUrl,
      ]);
      // 同一 id 的旧字幕先收掉旧 objectURL，再从 ref 算好下一份 setState：
      // updater 必须是纯函数（AGENTS / 审计文档 E-3）。
      subtitlesRef.current
        .filter((item) => item.id === subtitleWithUrl.id)
        .forEach((item) => revokeObjectUrl(item.url));
      const nextSubtitles = [...subtitlesRef.current.filter((item) => item.id !== subtitleWithUrl.id), subtitleWithUrl];
      subtitlesRef.current = nextSubtitles;
      setSubtitles(nextSubtitles);
      void saveCurrentPlayerDataStore({
        embeddedSubtitles: nextPersistedEmbeddedSubtitles,
      });
      if (options?.select) updateSelectedSubtitleId(subtitleWithUrl.id);
      return subtitleWithUrl;
    },
    [saveCurrentPlayerDataStore, setSubtitles, subtitlesRef, updateSelectedSubtitleId],
  );

  useEffect(() => {
    if (!currentVideo || !currentMediaRootId || !canUseEmbeddedSubtitles) return;
    if (currentVideoSubtitles.some((subtitle) => subtitle.source === "embedded")) return;

    const lookupKey = `${currentMediaRootId}:${currentVideo.id}`;
    if (cachedEmbeddedSubtitleLookupKeysRef.current.has(lookupKey)) return;
    cachedEmbeddedSubtitleLookupKeysRef.current.add(lookupKey);
    void loadCachedEmbeddedSubtitlesForVideo(currentVideo, currentMediaRootId).catch((error) => {
      // 探测失败不能一直记着"这条已经查过"：否则切走再切回来也不会重试，
      // 用户唯一的出路变成整页刷新。
      cachedEmbeddedSubtitleLookupKeysRef.current.delete(lookupKey);
      setMessage(
        `内封字幕探测失败：${error instanceof Error ? error.message : "请求失败"}`,
        "warning",
      );
    });
  }, [
    cachedEmbeddedSubtitleLookupKeysRef,
    canUseEmbeddedSubtitles,
    currentMediaRootId,
    currentVideo,
    currentVideoSubtitles,
    loadCachedEmbeddedSubtitlesForVideo,
    setMessage,
  ]);

  return {
    loadEmbeddedSubtitleForVideo,
    probeEmbeddedSubtitleTracksForVideo,
  };
}
