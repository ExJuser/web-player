import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import { revokeObjectUrl } from "./appResourceCleanup";
import { isSubtitleFile } from "./playerLibraryUtils";
import { createSubtitleUrl } from "./subtitleMedia";
import type { SubtitleItem, VideoItem } from "./playerTypes";

type UseManualSubtitleControllerOptions = {
  currentVideo: VideoItem | null;
  setMessage: (message: string) => void;
  setSubtitles: Dispatch<SetStateAction<SubtitleItem[]>>;
  /** 字幕列表的权威副本：从它算好下一份再 setState，不在 updater 里改外部状态。 */
  subtitlesRef: MutableRefObject<SubtitleItem[]>;
  updateSelectedSubtitleId: (nextSubtitleId: string) => void;
};

export function useManualSubtitleController({
  currentVideo,
  setMessage,
  setSubtitles,
  subtitlesRef,
  updateSelectedSubtitleId,
}: UseManualSubtitleControllerOptions) {
  const chooseSubtitleFile = useCallback(async () => {
    if (!currentVideo) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".srt,.vtt,.ass,.ssa,text/vtt,application/x-subrip,text/x-ssa,application/x-ass";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file || !isSubtitleFile(file.name)) return;
      try {
        const subtitle: SubtitleItem = {
          id: `manual:${currentVideo.id}:${file.name}|${file.size}|${file.lastModified}`,
          name: file.name,
          relativePath: file.name,
          file,
          url: "",
          isManual: true,
          source: "manual",
          videoId: currentVideo.id,
        };
        const subtitleWithUrl = {
          ...subtitle,
          url: await createSubtitleUrl(subtitle),
        };
        // 手动字幕按影片互相覆盖：从 ref 算好下一份再 setState。
        // 以前写在 updater 里（还顺手 revoke 了旧 URL），StrictMode 会把 updater 跑两遍
        // ——第二次执行时 previous 里已经没有那条了，虽然结果一样，但副作用次数不受控。
        const isReplacedManualSubtitle = (item: SubtitleItem) =>
          Boolean(item.isManual) && item.id.startsWith(`manual:${currentVideo.id}:`);
        subtitlesRef.current
          .filter(isReplacedManualSubtitle)
          .forEach((item) => revokeObjectUrl(item.url));
        const nextSubtitles = [
          ...subtitlesRef.current.filter((item) => !isReplacedManualSubtitle(item)),
          subtitleWithUrl,
        ];
        subtitlesRef.current = nextSubtitles;
        setSubtitles(nextSubtitles);
        updateSelectedSubtitleId(subtitleWithUrl.id);
      } catch {
        setMessage("无法读取字幕文件，请确认字幕格式后重试。");
      }
    };
    input.click();
  }, [currentVideo, setMessage, setSubtitles, subtitlesRef, updateSelectedSubtitleId]);

  return { chooseSubtitleFile };
}
