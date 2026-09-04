import { LoaderCircle, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";
import type { PlaylistThumbnailStore } from "./playlistThumbnailStore";
import { formatVideoSearchScopeLabel, VIDEO_SEARCH_PAGE_SIZE, type VideoSearchResultViewModel, type VideoSearchScope } from "./videoSearchModel";
import { VideoSearchPagination } from "./VideoSearchPagination";
import { VideoSearchResultItem } from "./VideoSearchResultItem";

type VideoSearchViewProps = {
  className?: string;
  currentVideoId: string | null;
  isPending: boolean;
  isPopup?: boolean;
  isVisible: boolean;
  page: number;
  pageCount: number;
  pageSize?: number;
  onChangePageSize?: (pageSize: number) => void;
  query: string;
  resultCount: number;
  results: readonly VideoSearchResultViewModel[];
  scope: VideoSearchScope;
  playlistThumbnailStore: PlaylistThumbnailStore;
  onChangeQuery: (query: string) => void;
  onClear: () => void;
  onOpenResult: (videoId: string) => void;
  onRequestPage: (page: number) => void;
  onThumbnailError: (videoId: string) => void;
};

export function VideoSearchView({
  className,
  currentVideoId,
  isPending,
  isPopup = false,
  isVisible,
  page,
  pageCount,
  pageSize = VIDEO_SEARCH_PAGE_SIZE,
  onChangePageSize,
  query,
  resultCount,
  results,
  scope,
  playlistThumbnailStore,
  onChangeQuery,
  onClear,
  onOpenResult,
  onRequestPage,
  onThumbnailError,
}: VideoSearchViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultListRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const [isFocused, setIsFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const optionIdPrefix = `video-search-option-${useId().replace(/:/g, "")}`;
  const resultsId = `${optionIdPrefix}-results`;
  const hasQuery = Boolean(query.trim());
  const shouldShowResults = Boolean(isVisible && hasQuery && (!isPopup || isFocused));
  const activeOptionId = !isPending && activeIndex >= 0 && activeIndex < results.length
    ? `${optionIdPrefix}-${activeIndex}`
    : undefined;
  const resultIds = results.map((result) => result.video.id).join("\u0000");

  useEffect(() => {
    const list = resultListRef.current;
    const thumbnail = list?.querySelector<HTMLElement>(".video-search-thumbnail");
    const card = list?.querySelector<HTMLElement>(".video-search-result");
    if (isPopup || !shouldShowResults || !list || !thumbnail || !card || !onChangePageSize) return;
    const updatePageSize = () => {
      const style = getComputedStyle(card);
      // Use the stable thumbnail footprint so varying tags do not make pagination oscillate.
      const rowHeight = thumbnail.getBoundingClientRect().height
        + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      if (list.clientHeight > 0 && rowHeight > 0) {
        onChangePageSize(Math.max(1, Math.ceil(list.clientHeight / rowHeight)));
      }
    };
    const observer = new ResizeObserver(updatePageSize);
    observer.observe(list);
    observer.observe(thumbnail);
    updatePageSize();
    return () => observer.disconnect();
  }, [isPopup, shouldShowResults, isPending, resultIds, onChangePageSize]);

  useEffect(() => {
    setActiveIndex(-1);
    if (resultListRef.current) resultListRef.current.scrollTop = 0;
  }, [page, query, resultCount, resultIds]);

  useEffect(() => {
    if (!activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView({ block: "nearest" });
  }, [activeOptionId]);

  const isComposing = (event: KeyboardEvent<HTMLInputElement>) => (
    event.nativeEvent.isComposing || isComposingRef.current || event.key === "Process"
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(event)) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!isPending && results.length) {
        event.preventDefault();
        setActiveIndex(moveListboxIndex(activeIndex, results.length, event.key as ListboxNavigationKey));
      }
      return;
    }
    if ((event.key === "Home" || event.key === "End") && activeIndex >= 0 && results.length) {
      event.preventDefault();
      setActiveIndex(moveListboxIndex(activeIndex, results.length, event.key as ListboxNavigationKey));
      return;
    }
    if (event.key === "Enter") {
      if (isPending) return;
      const result = results[activeIndex] ?? results[0];
      if (!result) return;
      event.preventDefault();
      onOpenResult(result.video.id);
      return;
    }
    if (event.key === "Escape") {
      if (!hasQuery) {
        event.currentTarget.blur();
        return;
      }
      event.preventDefault();
      onClear();
      setActiveIndex(-1);
      inputRef.current?.focus();
    }
  };

  return (
    <section className={`video-search ${isPopup ? "video-search-popup" : "video-search-inline"}${shouldShowResults ? " has-results" : ""}${className ? ` ${className}` : ""}`} aria-label="影片搜索">
      <form
        className={`video-search-form ${hasQuery ? "has-query" : ""}`}
        role="search"
        onFocus={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setIsFocused(true);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setIsFocused(false);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (isComposingRef.current || isPending) return;
          const result = results[activeIndex] ?? results[0];
          if (result) onOpenResult(result.video.id);
        }}
      >
        <Search className="video-search-icon" size={17} aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => onChangeQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => { isComposingRef.current = true; }}
          onCompositionEnd={() => { isComposingRef.current = false; }}
          placeholder="搜索片名、演员、标签或路径"
          aria-label="搜索影片"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={resultsId}
          aria-expanded={shouldShowResults}
          aria-activedescendant={activeOptionId}
          aria-busy={isPending}
        />
        {hasQuery ? (
          <span className="video-search-actions">
            {isPending ? <LoaderCircle className="video-search-loading" size={15} aria-hidden="true" /> : <span className="video-search-count">{resultCount}</span>}
            <button type="button" onClick={() => { onClear(); inputRef.current?.focus(); }} title="清空搜索" aria-label="清空搜索">
              <X size={15} />
            </button>
          </span>
        ) : null}
      </form>

      {shouldShowResults ? (
        <div className="video-search-results" id={resultsId} role="listbox" aria-label="影片搜索结果">
          <div className="video-search-summary">
            <span>{formatVideoSearchScopeLabel(scope)}</span>
            <span role="status" aria-live="polite">{isPending ? "正在搜索…" : `找到 ${resultCount} 个结果`}</span>
          </div>
          <div className="video-search-result-list" ref={resultListRef}>
            {isPending ? null : results.length ? (
              results.map((result, index) => (
                <VideoSearchResultItem
                  key={result.video.id}
                  optionId={`${optionIdPrefix}-${index}`}
                  result={result}
                  isActive={index === activeIndex}
                  isCurrent={result.video.id === currentVideoId}
                  playlistThumbnailStore={playlistThumbnailStore}
                  onMouseEnter={() => setActiveIndex(index)}
                  onOpen={onOpenResult}
                  onThumbnailError={onThumbnailError}
                />
              ))
            ) : (
              <div className="video-search-status" role="note">在“{scope.label}”的 {scope.totalCount} 部影片中没有找到匹配“{query.trim()}”的结果。</div>
            )}
          </div>
          {!isPending ? (
            <VideoSearchPagination
              page={page}
              pageCount={pageCount}
              startLabel={resultCount ? (page - 1) * pageSize + 1 : 0}
              endLabel={resultCount ? Math.min(resultCount, page * pageSize) : 0}
              total={resultCount}
              onRequestPage={onRequestPage}
            />
          ) : null}
        </div>
      ) : null}
      {!isPopup && !hasQuery ? (
        <p className="video-search-inline-summary">
          <span>{formatVideoSearchScopeLabel(scope)}</span>
        </p>
      ) : null}
    </section>
  );
}
