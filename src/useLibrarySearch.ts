import { useEffect, useMemo, useRef, useState } from "react";

import type {
  PlaylistSearchDocument,
  PlaylistSearchMatch,
  PlaylistSearchRecord,
  PlaylistSearchToken,
} from "./playerPlaylistSearch";
import type { LibraryWorkerRequest, LibraryWorkerResponse } from "./libraryWorkerTypes";

type SearchResult = {
  matchesByVideoId: Map<string, PlaylistSearchMatch>;
  query: string;
  tokens: PlaylistSearchToken[];
  videoIds: string[];
};

const emptyResult: SearchResult = {
  matchesByVideoId: new Map(),
  query: "",
  tokens: [],
  videoIds: [],
};

export function useLibrarySearch<Video extends { id: string }>(
  videos: Video[],
  records: PlaylistSearchRecord[],
  query: string,
) {
  const workerRef = useRef<Worker | null>(null);
  const revisionRef = useRef(0);
  const requestIdRef = useRef(0);
  const latestRequestIdRef = useRef(0);
  const workerFailedRef = useRef(false);
  const pendingQueryRef = useRef("");
  const recordsRef = useRef(records);
  const videosRef = useRef(videos);
  // Worker 不可用时的主线程降级路径：文档构建（20k 记录约 200ms）按 records 身份缓存，
  // 避免每次输入都重新构建（records 只在激活搜索/依赖变化时更换身份）。
  const fallbackDocumentsRef = useRef<{ records: PlaylistSearchRecord[]; documents: Map<string, PlaylistSearchDocument> } | null>(null);
  const [backendRevision, setBackendRevision] = useState(0);
  const [result, setResult] = useState<SearchResult>(emptyResult);
  const [isPending, setIsPending] = useState(false);

  recordsRef.current = records;
  videosRef.current = videos;

  useEffect(() => {
    if (!query.trim() || typeof Worker === "undefined" || workerRef.current || workerFailedRef.current) return;
    const worker = new Worker(new URL("./libraryWorker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<LibraryWorkerResponse>) => {
      const response = event.data;
      if (response.type === "ready") {
        performance.measure("library-search:index", {
          start: performance.now() - response.buildMs,
          end: performance.now(),
        });
        return;
      }
      if (response.type === "error") {
        if (response.requestId && response.requestId !== latestRequestIdRef.current) return;
        // 丢了结果就得重新武装 pending，否则这一次查询会一直停在"没有结果"的旧值上。
        pendingQueryRef.current = "";
        setIsPending(false);
        return;
      }
      if (response.requestId !== latestRequestIdRef.current) return;
      performance.measure("library-search:query", {
        start: performance.now() - response.elapsedMs,
        end: performance.now(),
      });
      setResult({
        matchesByVideoId: new Map(response.matches),
        query: response.query,
        tokens: response.tokens,
        videoIds: response.videoIds,
      });
      setIsPending(false);
    };
    worker.onerror = () => {
      worker.terminate();
      workerRef.current = null;
      workerFailedRef.current = true;
      setBackendRevision((revision) => revision + 1);
    };
    setBackendRevision((revision) => revision + 1);
  }, [query]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const revision = revisionRef.current + 1;
    revisionRef.current = revision;
    workerRef.current?.postMessage({
      type: "initialize",
      revision,
      records,
    } satisfies LibraryWorkerRequest);
  }, [backendRevision, records]);

  useEffect(() => {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) {
      latestRequestIdRef.current = requestIdRef.current + 1;
      requestIdRef.current = latestRequestIdRef.current;
      pendingQueryRef.current = "";
      setIsPending(false);
      setResult(emptyResult);
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    latestRequestIdRef.current = requestId;
    // pending 只表示"用户新输入的查询还没有结果"：记录集在播放中周期性重算时同样会走到这里，
    // 但那是后台重查，跟着置 true 会让整个结果列表和分页换成 loading（表现就是每隔几秒闪一次）。
    if (pendingQueryRef.current !== normalizedQuery) {
      pendingQueryRef.current = normalizedQuery;
      setIsPending(true);
    }
    const worker = workerRef.current;
    if (worker) {
      worker.postMessage({
        type: "search",
        requestId,
        revision: revisionRef.current,
        query: normalizedQuery,
      } satisfies LibraryWorkerRequest);
      return;
    }

    let cancelled = false;
    void import("./playerPlaylistSearch").then((search) => {
      if (cancelled || latestRequestIdRef.current !== requestId) return;
      let documents = fallbackDocumentsRef.current?.documents;
      if (!documents || fallbackDocumentsRef.current?.records !== recordsRef.current) {
        documents = search.createPlaylistSearchDocuments(recordsRef.current);
        fallbackDocumentsRef.current = { records: recordsRef.current, documents };
      }
      const fallbackResult = search.searchPlaylistVideos(videosRef.current, documents, normalizedQuery);
      setResult({
        matchesByVideoId: fallbackResult.matchesByVideoId,
        query: normalizedQuery,
        tokens: fallbackResult.tokens,
        videoIds: fallbackResult.videos.map((video) => video.id),
      });
      setIsPending(false);
    }).catch(() => {
      if (!cancelled && latestRequestIdRef.current === requestId) setIsPending(false);
    });
    return () => {
      cancelled = true;
    };
  }, [backendRevision, query, records]);

  const videosById = useMemo(() => new Map(videos.map((video) => [video.id, video])), [videos]);
  const visibleVideos = useMemo(() => {
    if (!query.trim()) return videos;
    return result.videoIds.flatMap((videoId) => {
      const video = videosById.get(videoId);
      return video ? [video] : [];
    });
  }, [query, result.videoIds, videos, videosById]);

  return {
    /**
     * 只有"当前查询还没有对应结果"才算 pending。
     *
     * 记录集变化（例如播放中周期性重算）也会触发一次搜索回包，但那是后台重查，
     * 不是用户发起的查询：这里若跟着置 true，`VideoSearchView` 会把整个结果列表
     * 和分页换成 loading，表现就是播放中右侧列表每隔几秒闪一次。结果没到之前
     * 继续展示上一份结果，不把列表清空重建。
     */
    isPending: isPending || Boolean(query.trim() && result.query !== query.trim()),
    matchesByVideoId: result.matchesByVideoId,
    tokens: result.tokens,
    videos: visibleVideos,
  };
}
