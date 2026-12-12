import { useEffect, useState } from "react";

import { encodeMediaUrl } from "../shared/mediaUrl.mjs";
import type { VideoItem } from "./playerTypes";

export type VideoFanartItem = {
  name: string;
  url: string;
};

export type VideoFanartsState = {
  status: "idle" | "loading" | "ready";
  urls: string[];
  items: VideoFanartItem[];
};

const emptyPaths: string[] = [];
const idleState: VideoFanartsState = { status: "idle", urls: [], items: [] };

function fanartFileName(path: string) {
  return path.split(/[\\/]/u).pop() ?? path;
}

/**
 * 把 `video.fanarts`（媒体库根相对路径）解析成能直接放进 `<img src>` 的 URL。
 *
 * 服务端来源同步就能算（`encodeMediaUrl` 与扫描时同一份实现）；
 * 浏览器来源要按 `parentDirectory` 里的文件句柄懒读成 Object URL ——
 * 扫描阶段不读剧照文件，否则几百部影片一次性 getFile 会把扫描拖慢几分钟。
 */
export function useVideoFanarts(video: VideoItem | null | undefined): VideoFanartsState {
  const paths = video?.fanarts ?? emptyPaths;
  const rootId = video?.mediaRootId ?? "";
  const isBrowserSource = video?.playbackSource === "browser";
  const parentDirectory = video?.parentDirectory ?? null;
  // 只有路径内容变化才需要重算；video 对象每次渲染都是新引用，直接进依赖会无限重算。
  const pathsKey = paths.join("\u0000");
  const [state, setState] = useState<VideoFanartsState>(idleState);

  useEffect(() => {
    if (!paths.length) {
      setState(idleState);
      return undefined;
    }
    if (!isBrowserSource || !parentDirectory) {
      const items = paths.map((path) => ({
        name: fanartFileName(path),
        url: /^([a-z][a-z0-9+.-]*:|\/)/iu.test(path) ? path : encodeMediaUrl(rootId, path),
      }));
      setState({
        status: "ready",
        urls: items.map((item) => item.url),
        items,
      });
      return undefined;
    }

    let isCancelled = false;
    const objectUrls: string[] = [];
    setState({ status: "loading", urls: [], items: [] });
    void (async () => {
      const items: VideoFanartItem[] = [];
      for (const path of paths) {
        const segments = path.split("/").filter(Boolean);
        const fileName = segments.at(-1);
        const directoryName = segments.at(-2);
        if (!fileName || !directoryName) continue;
        try {
          const directory = await parentDirectory.getDirectoryHandle(directoryName);
          const file = await (await directory.getFileHandle(fileName)).getFile();
          const objectUrl = URL.createObjectURL(file);
          objectUrls.push(objectUrl);
          items.push({ name: fileName, url: objectUrl });
        } catch {
          // 单张失败就跳过：可能存在权限过期或文件已被删，不能让整条剧照条消失。
        }
        if (isCancelled) return;
      }
      if (isCancelled) return;
      setState(
        items.length
          ? { status: "ready", urls: items.map((item) => item.url), items }
          : idleState,
      );
    })();

    return () => {
      isCancelled = true;
      for (const objectUrl of objectUrls) URL.revokeObjectURL(objectUrl);
    };
    // paths 用 pathsKey 代表内容；parentDirectory / rootId / 来源变化都要重算。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBrowserSource, parentDirectory, pathsKey, rootId]);

  return state;
}
