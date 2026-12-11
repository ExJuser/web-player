import { ArrowUpRight, ClipboardPaste, LoaderCircle, Search, UserRound, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";
import { formatRelativeTime } from "./playerFormatUtils";
import { formatVideoSearchScopeLabel, VIDEO_SEARCH_PAGE_SIZE, type VideoSearchResultViewModel, type VideoSearchScope } from "./videoSearchModel";
import type { VideoSearchHistoryEntry } from "./videoSearchHistory";
import { VideoSearchPagination } from "./VideoSearchPagination";
import { VideoSearchResultItem } from "./VideoSearchResultItem";

/**
 * 搜索框里的“非关键词意图”视图（番号 / 路径 / 网址）。
 *
 * `VideoSearchView` 同时被首页和播放器侧栏复用；只有首页会传这个对象，
 * 侧栏不传就仍然是原来的纯关键词搜索。
 */
export type VideoSearchIntentView = {
  /** true 时结果区改渲染 `panel`，不再渲染关键词结果与分页。 */
  isActive: boolean;
  panel: ReactNode;
  /** 关键词模式下仍要显示的建议条（例如“发现番号 ABP-123”）。 */
  banner?: ReactNode;
  /** 可被方向键/Enter 选中的结果数（目前是番号命中的影片数）。 */
  itemCount: number;
  activeIndex: number;
  isBusy: boolean;
  /**
   * Enter 的行为：可逆动作（打开番号命中 / 播放路径命中的影片）直接 activate；
   * 会离开应用的动作用（打开外部网址、定位文件夹）只把焦点送到主按钮，由用户再确认一次。
   */
  enterAction?: "activate" | "focusPrimary";
  /** 意图模式下方向键高亮的 listbox / option id，让读屏能跟上 ArrowUp/Down。 */
  listboxId?: string;
  optionIdPrefix?: string;
  onMoveActive: (delta: number) => void;
  onActivate: () => void;
};

type VideoSearchViewProps = {
  className?: string;
  currentVideoId: string | null;
  isPending: boolean;
  isPopup?: boolean;
  isVisible: boolean;
  page: number;
  pageCount: number;
  pageSize?: number;
  query: string;
  resultCount: number;
  results: readonly VideoSearchResultViewModel[];
  scope: VideoSearchScope;
  /** 最近搜索过的关键词，最新的在前；空数组时不展示历史面板。 */
  searchHistory: readonly VideoSearchHistoryEntry[];
  /**
   * 待处理的聚焦请求（0 表示没有）：命令面板 / AI 说"搜索某部片"时搜索框并没有焦点，
   * 而首页浮层只在聚焦时才展开结果，所以要由外部把焦点送回输入框。
   * 处理完必须回报一次（父级把 token 归零），否则之后无关的重新挂载会凭空抢焦点。
   */
  focusRequestToken?: number;
  /** 首页的统一剪贴板入口；侧栏不传。 */
  intent?: VideoSearchIntentView;
  clipboardHint?: string;
  isClipboardReading?: boolean;
  onChangeQuery: (query: string) => void;
  onClear: () => void;
  onClearClipboardHint?: () => void;
  /**
   * 临时浮层（播放器顶栏搜索）的收起请求：Escape 且没有关键词时由外部卸载浮层。
   * 首页浮层不传，行为和以前一样只把焦点交出去。
   */
  onDismiss?: () => void;
  onClearSearchHistory: () => void;
  onFocusRequestHandled: () => void;
  onOpenResult: (videoId: string) => void;
  onPasteImage?: () => void;
  onPasteText?: (text: string) => "handled" | void;
  onReadClipboard?: () => void;
  onRequestPage: (page: number) => void;
  onSelectSearchHistory: (query: string) => void;
  onThumbnailError: (videoId: string) => void;
  /**
   * 搜索词命中的演员：结果列表上方给一条直达档案的捷径。
   * 影视搜索只返回影片，想"顺着一个人看"必须先记住名字再去探索里搜一次。
   */
  actorMatch?: { actorId: string; name: string; videoCount: number } | null;
  onOpenActor?: (actorId: string) => void;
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
  query,
  resultCount,
  results,
  scope,
  searchHistory,
  focusRequestToken,
  intent,
  clipboardHint,
  isClipboardReading = false,
  onChangeQuery,
  onClear,
  onClearClipboardHint,
  onDismiss,
  onClearSearchHistory,
  onFocusRequestHandled,
  onOpenResult,
  onPasteImage,
  onPasteText,
  onReadClipboard,
  onRequestPage,
  onSelectSearchHistory,
  onThumbnailError,
  actorMatch,
  onOpenActor,
}: VideoSearchViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultListRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const [isFocused, setIsFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [isHistoryClearPending, setIsHistoryClearPending] = useState(false);
  const historyConfirmRef = useRef<HTMLButtonElement | null>(null);
  const optionIdPrefix = `video-search-option-${useId().replace(/:/g, "")}`;
  const resultsId = `${optionIdPrefix}-results`;
  const historyPanelId = `${optionIdPrefix}-history`;
  const emptyHintId = `${optionIdPrefix}-empty-hint`;
  const historyTitleId = `${optionIdPrefix}-history-title`;
  const hasQuery = Boolean(query.trim());
  const isIntentActive = Boolean(intent?.isActive && hasQuery);
  const shouldShowResults = Boolean(isVisible && hasQuery && (!isPopup || isFocused));
  // 还没输入关键词、输入框刚被点开时展示搜索历史：它就是"开始搜之前"的那一屏。
  const shouldShowHistory = Boolean(!hasQuery && isFocused && searchHistory.length);
  const activeKeywordOptionId = !isIntentActive && !isPending && activeIndex >= 0 && activeIndex < results.length
    ? `${optionIdPrefix}-${activeIndex}`
    : undefined;
  const activeIntentOptionId = isIntentActive
    && intent?.optionIdPrefix
    && intent.itemCount > 0
    && intent.activeIndex >= 0
    ? `${intent.optionIdPrefix}-${Math.min(intent.activeIndex, intent.itemCount - 1)}`
    : undefined;
  const activeOptionId = isIntentActive ? activeIntentOptionId : activeKeywordOptionId;
  const resultIds = results.map((result) => result.video.id).join("\u0000");

  useEffect(() => {
    setActiveIndex(-1);
    if (resultListRef.current) resultListRef.current.scrollTop = 0;
  }, [page, query, resultCount, resultIds, isIntentActive]);

  useEffect(() => {
    if (!activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView({ block: "nearest" });
  }, [activeOptionId]);

  // 关掉历史面板（输入了关键词 / 失焦）就收起"确认清空"，避免下次点开还停在上一次的确认态。
  useEffect(() => {
    if (!shouldShowHistory) setIsHistoryClearPending(false);
  }, [shouldShowHistory]);

  // 确认态会把触发按钮替换掉：不主动接管焦点，键盘用户按完 Enter 就掉到 body。
  useEffect(() => {
    if (isHistoryClearPending) historyConfirmRef.current?.focus();
  }, [isHistoryClearPending]);

  useEffect(() => {
    // token 是"一次待处理的请求"而不是单调递增的计数：处理完立刻归零，
    // 这样"命令先跑、搜索框随后才挂载"（例如从其他视图回首页）也能聚焦一次，
    // 而之后无关的重新挂载不会抢走焦点。
    if (!focusRequestToken) return;
    inputRef.current?.focus();
    onFocusRequestHandled();
  }, [focusRequestToken, onFocusRequestHandled]);

  const selectHistoryQuery = (historyQuery: string) => {
    // 回填关键词后面板会立刻消失：先把焦点交还输入框，
    // 否则焦点跟着被卸载的标签落到 body，首页浮层会连结果一起收起。
    inputRef.current?.focus();
    onSelectSearchHistory(historyQuery);
  };

  const confirmClearHistory = () => {
    setIsHistoryClearPending(false);
    inputRef.current?.focus();
    onClearSearchHistory();
  };

  const cancelClearHistory = () => {
    setIsHistoryClearPending(false);
    inputRef.current?.focus();
  };

  /**
   * 会离开应用的意图（打开外部网址 / 定位文件夹）不响应单次 Enter 直接执行：
   * 把焦点送到面板主按钮，第二次 Enter 或点击才真正打开浏览器或资源管理器。
   */
  const focusIntentPrimaryButton = () => {
    const root = inputRef.current?.closest(".video-search");
    const primary = root?.querySelector<HTMLButtonElement>(".clipboard-intent-actions .primary-button");
    const fallback = root?.querySelector<HTMLButtonElement>(".clipboard-intent-actions button");
    (primary ?? fallback)?.focus();
  };

  const runIntentPrimaryAction = () => {
    if (intent?.isBusy) return;
    if (intent?.enterAction === "focusPrimary") {
      focusIntentPrimaryButton();
      return;
    }
    intent?.onActivate();
  };

  // 首页有查询时也保留剪贴板入口：用户打完字后想改用剪贴板，不必先清空。
  // 侧栏不传 onReadClipboard，这里自然为 null，不会多挤一个图标。
  const clipboardAction = onReadClipboard ? (
    <button
      className="video-search-clipboard"
      type="button"
      onClick={onReadClipboard}
      disabled={isClipboardReading}
      title="从剪贴板粘贴并识别（Alt+V）"
      aria-label="从剪贴板粘贴并识别"
    >
      {isClipboardReading ? <LoaderCircle className="video-search-loading" size={15} /> : <ClipboardPaste size={15} />}
    </button>
  ) : null;

  const isComposing = (event: KeyboardEvent<HTMLInputElement>) => (
    event.nativeEvent.isComposing || isComposingRef.current || event.key === "Process"
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(event)) return;

    if (event.altKey && (event.code === "KeyV" || event.key === "v" || event.key === "V") && onReadClipboard) {
      event.preventDefault();
      if (!isClipboardReading) onReadClipboard();
      return;
    }

    if (isIntentActive) {
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && intent?.itemCount) {
        event.preventDefault();
        intent.onMoveActive(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        runIntentPrimaryAction();
        return;
      }
    }
    if (!isIntentActive && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      if (!isPending && results.length) {
        event.preventDefault();
        setActiveIndex(moveListboxIndex(activeIndex, results.length, event.key as ListboxNavigationKey));
      }
      return;
    }
    if (!isIntentActive && (event.key === "Home" || event.key === "End") && activeIndex >= 0 && results.length) {
      event.preventDefault();
      setActiveIndex(moveListboxIndex(activeIndex, results.length, event.key as ListboxNavigationKey));
      return;
    }
    if (!isIntentActive && event.key === "Enter") {
      if (isPending) return;
      const result = results[activeIndex] ?? results[0];
      if (!result) return;
      event.preventDefault();
      onOpenResult(result.video.id);
      return;
    }
    if (event.key === "Escape") {
      if (isHistoryClearPending) {
        // 正在确认清空历史时，Escape 只取消这一次确认，不顺手把搜索框也关掉。
        event.preventDefault();
        cancelClearHistory();
        return;
      }
      if (!hasQuery) {
        // 播放器顶栏的浮层是临时面板：空关键词时 Escape 直接收起，不必先失焦再点一次。
        onDismiss?.();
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
    <section
      className={`video-search ${isPopup ? "video-search-popup" : "video-search-inline"}${shouldShowResults ? " has-results" : ""}${className ? ` ${className}` : ""}`}
      aria-label="影片搜索"
      // 聚焦范围是整个搜索区而不是输入框本身：否则用 Tab 移到搜索历史标签或分页按钮时，
      // 输入框先失焦 → 浮层在焦点落进去之前就被卸载了（键盘用户永远点不到历史标签）。
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsFocused(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsFocused(false);
      }}
    >
      <form
        className={`video-search-form ${hasQuery ? "has-query" : ""}`}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (isComposingRef.current) return;
          if (isIntentActive) {
            runIntentPrimaryAction();
            return;
          }
          if (isPending) return;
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
          onPaste={(event) => {
            const text = event.clipboardData.getData("text");
            if (!text && event.clipboardData.files.length) {
              onPasteImage?.();
              return;
            }
            if (!text || !onPasteText) return;
            const result = onPasteText(text);
            if (result === "handled") event.preventDefault();
          }}
          onCompositionStart={() => { isComposingRef.current = true; }}
          onCompositionEnd={() => { isComposingRef.current = false; }}
          placeholder="搜索片名、演员、标签、路径…"
          aria-label="搜索影片；可搜索片名、演员、标签、路径、系列、备注或媒体库，也可粘贴番号、路径或网址"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={
            isIntentActive
              ? (intent?.itemCount ? intent.listboxId : undefined)
              : shouldShowResults
                ? resultsId
                : shouldShowHistory
                  ? historyPanelId
                  : undefined
          }
          aria-expanded={shouldShowResults || shouldShowHistory}
          aria-describedby={!hasQuery && isPopup && isFocused && !shouldShowHistory && !clipboardHint ? emptyHintId : undefined}
          aria-activedescendant={activeOptionId}
          aria-busy={isPending || Boolean(isIntentActive && intent?.isBusy)}
        />
        {hasQuery ? (
          <span className="video-search-actions">
            {isPending ? (
              <LoaderCircle className="video-search-loading" size={15} aria-hidden="true" />
            ) : isIntentActive ? null : (
              <span className="video-search-count" title={`${resultCount} 个结果`}>{resultCount}</span>
            )}
            {clipboardAction}
            <button type="button" onClick={() => { onClear(); inputRef.current?.focus(); }} title="清空搜索" aria-label="清空搜索">
              <X size={15} />
            </button>
          </span>
        ) : clipboardAction ? (
          <span className="video-search-actions">{clipboardAction}</span>
        ) : null}
      </form>

      {shouldShowResults ? (
        <div
          className={`video-search-results${isIntentActive ? " has-intent" : " is-keyword"}${isPending ? " is-pending" : ""}`}
          role="region"
          aria-label={isIntentActive ? "剪贴板识别结果" : "影片搜索结果"}
          aria-busy={isPending || Boolean(isIntentActive && intent?.isBusy)}
          onKeyDown={(event) => {
            // Enter 会把焦点送到意图面板的主按钮；此时 Escape 应先回到输入框，
            // 再由输入框决定清空查询，避免焦点停在按钮上时快捷键失联。
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            inputRef.current?.focus();
          }}
        >
          {clipboardHint ? (
            <div className="video-search-clipboard-hint is-inline" role="status">
              <span>{clipboardHint}</span>
              {onClearClipboardHint ? (
                <button type="button" aria-label="关闭剪贴板提示" onClick={onClearClipboardHint}>
                  <X size={13} />
                </button>
              ) : null}
            </div>
          ) : null}
          {isIntentActive ? (
            <>
              {intent?.banner}
              {intent?.panel}
            </>
          ) : (
            <div className="video-search-keyword-layout">
              {intent?.banner}
              <div className="video-search-summary">
                <span>{formatVideoSearchScopeLabel(scope)}</span>
                <span role="status" aria-live="polite">{isPending ? "正在搜索…" : `找到 ${resultCount} 个结果`}</span>
              </div>
              {actorMatch && onOpenActor ? (
                <button
                  className="video-search-actor-match"
                  type="button"
                  title={`打开 ${actorMatch.name} 的演员档案`}
                  onClick={() => onOpenActor(actorMatch.actorId)}
                >
                  <span className="video-search-actor-match-icon" aria-hidden="true"><UserRound size={16} /></span>
                  <span className="video-search-actor-match-copy">
                    <strong>演员：{actorMatch.name}</strong>
                    <small>{actorMatch.videoCount} 部作品 · 打开演员档案</small>
                  </span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </button>
              ) : null}
              <div
                className="video-search-result-list"
                id={resultsId}
                ref={resultListRef}
                role={results.length ? "listbox" : undefined}
                aria-label={results.length ? "影片搜索结果" : undefined}
              >
                {results.length ? (
                  results.map((result, index) => (
                    <VideoSearchResultItem
                      key={result.video.id}
                      optionId={`${optionIdPrefix}-${index}`}
                      result={result}
                      isActive={index === activeIndex}
                      isCurrent={result.video.id === currentVideoId}
                      isDisabled={isPending}
                      onMouseEnter={() => setActiveIndex(index)}
                      onOpen={onOpenResult}
                      onThumbnailError={onThumbnailError}
                    />
                  ))
                ) : isPending ? null : (
                  <div className="video-search-status" role="note">在“{scope.label}”的 {scope.totalCount} 部影片中没有找到匹配“{query.trim()}”的结果。</div>
                )}
              </div>
              {isPending ? (
                <div className="video-search-pagination is-pending" aria-hidden="true" />
              ) : (
                <VideoSearchPagination
                  page={page}
                  pageCount={pageCount}
                  startLabel={resultCount ? (page - 1) * pageSize + 1 : 0}
                  endLabel={resultCount ? Math.min(resultCount, page * pageSize) : 0}
                  total={resultCount}
                  onRequestPage={onRequestPage}
                />
              )}
            </div>
          )}
        </div>
      ) : null}
      {!shouldShowResults && clipboardHint ? (
        <div className="video-search-clipboard-hint" role="status">
          <span>{clipboardHint}</span>
          {onClearClipboardHint ? (
            <button type="button" aria-label="关闭剪贴板提示" onClick={onClearClipboardHint}>
              <X size={13} />
            </button>
          ) : null}
        </div>
      ) : null}
      {isPopup && isFocused && !hasQuery && !shouldShowHistory && !clipboardHint ? (
        <div className="video-search-history video-search-empty-hint" id={emptyHintId} role="note">
          <strong>搜索片名、演员、标签、路径…</strong>
          <span>还支持系列、备注、媒体库；用 -标签 排除，用 | 表示“或”。</span>
          <span>粘贴番号 / 路径 / 网址会自动识别；Alt+V 读取剪贴板。</span>
        </div>
      ) : null}
      {shouldShowHistory ? (
        <div className="video-search-history" id={historyPanelId} role="group" aria-labelledby={historyTitleId}>
          <div className="video-search-history-head">
            <span className="video-search-history-title" id={historyTitleId}>搜索历史</span>
            {isHistoryClearPending ? (
              <span
                className="video-search-history-actions"
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.preventDefault();
                  cancelClearHistory();
                }}
              >
                <span className="video-search-history-confirm-text">清空 {searchHistory.length} 条？</span>
                <button
                  ref={historyConfirmRef}
                  className="video-search-history-danger"
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={confirmClearHistory}
                >
                  确认清空
                </button>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={cancelClearHistory}
                >
                  取消
                </button>
              </span>
            ) : (
              <button
                className="video-search-history-clear"
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setIsHistoryClearPending(true)}
              >
                清空搜索历史
              </button>
            )}
          </div>
          <div className="video-search-history-chips">
            {searchHistory.map((entry) => (
              <button
                key={entry.query}
                className="video-search-history-chip"
                type="button"
                title={entry.searchedAt ? `最近搜索：${formatRelativeTime(entry.searchedAt)}` : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => selectHistoryQuery(entry.query)}
              >
                {entry.query}
              </button>
            ))}
          </div>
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
