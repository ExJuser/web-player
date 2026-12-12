import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MessageSquareText,
  RefreshCw,
  Star,
  ThumbsUp,
} from "lucide-react";

import { fetchJavdbReviews, type JavdbReviewsResponse } from "./javdbReviewsClient";

const DEFAULT_VISIBLE_REVIEWS = 3;
const LONG_REVIEW_CHAR_THRESHOLD = 140;

type LibraryReviewsSectionProps = {
  avid: string | null;
};

function ReviewStars({ stars }: { stars: number }) {
  if (!stars || stars <= 0) return null;
  const clamped = Math.min(5, Math.max(0, Math.round(stars)));
  return (
    <span className="library-review-stars" aria-label={`${clamped} 星`}>
      {[1, 2, 3, 4, 5].map((index) => (
        <Star
          key={index}
          size={11}
          aria-hidden="true"
          className={index <= clamped ? "is-filled" : "is-empty"}
        />
      ))}
    </span>
  );
}

function formatReviewMetaDate(value: string) {
  return value.trim();
}

export function LibraryReviewsSection({ avid }: LibraryReviewsSectionProps) {
  const [data, setData] = useState<JavdbReviewsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [isExpanded, setIsExpanded] = useState(false);
  const [expandedItemIds, setExpandedItemIds] = useState<Record<string, boolean>>({});
  const runIdRef = useRef(0);

  const queryReviews = useCallback(
    async (options: { cacheOnly?: boolean; force?: boolean }) => {
      if (!avid) return;
      const runId = runIdRef.current + 1;
      runIdRef.current = runId;
      if (!options.cacheOnly) setIsLoading(true);
      setErrorMessage("");
      try {
        const result = await fetchJavdbReviews({
          avid,
          cacheOnly: options.cacheOnly,
          force: options.force,
          convertToSimplified: true,
        });
        if (runIdRef.current !== runId) return;
        setData(result);
      } catch (error) {
        if (runIdRef.current !== runId) return;
        if (!options.cacheOnly) {
          setErrorMessage(error instanceof Error ? error.message : "请求短评失败，请稍后重试。");
        }
      } finally {
        if (runIdRef.current === runId && !options.cacheOnly) {
          setIsLoading(false);
        }
      }
    },
    [avid],
  );

  useEffect(() => {
    setData(null);
    setErrorMessage("");
    setIsLoading(false);
    setIsExpanded(false);
    setExpandedItemIds({});
    if (!avid) {
      runIdRef.current += 1;
      return;
    }
    void queryReviews({ cacheOnly: true });
    return () => {
      runIdRef.current += 1;
    };
  }, [avid, queryReviews]);

  if (!avid) return null;

  const reviews = data?.reviews ?? [];
  const visibleReviews = isExpanded ? reviews : reviews.slice(0, DEFAULT_VISIBLE_REVIEWS);
  const hiddenCount = Math.max(0, reviews.length - DEFAULT_VISIBLE_REVIEWS);
  const detailUrl = data?.detailUrl || `https://javdb.com/search?q=${encodeURIComponent(avid)}&f=all`;
  const hasCachedResult = data?.status === "ok" || data?.status === "not_found";
  const ratingBadge =
    data?.rating !== null && data?.rating !== undefined
      ? `${data.rating.toFixed(1)}${data.votes ? ` · ${data.votes.toLocaleString("zh-CN")} 人` : ""}`
      : "";

  const toggleItemExpanded = (id: string) => {
    setExpandedItemIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <section className="library-detail-section library-reviews-section" aria-labelledby="library-detail-reviews-title">
      <div className="library-reviews-header">
        <h3 id="library-detail-reviews-title">
          <MessageSquareText size={15} aria-hidden="true" />
          <span>社区短评</span>
          {ratingBadge ? <span className="library-reviews-score">{ratingBadge}</span> : null}
          {data?.cached && data.stale ? <span className="library-reviews-stale">已过期</span> : null}
        </h3>
        <div className="library-reviews-header-actions">
          {hasCachedResult || data?.status === "login_required" || data?.status === "error" ? (
            <button
              className="library-reviews-icon-action"
              type="button"
              disabled={isLoading}
              onClick={() => void queryReviews({ force: true })}
              title="刷新短评"
            >
              <RefreshCw size={12} className={isLoading ? "is-spinning" : ""} aria-hidden="true" />
              <span>{isLoading ? "拉取中" : "刷新"}</span>
            </button>
          ) : null}
          <a
            className="library-reviews-icon-action"
            href={detailUrl}
            target="_blank"
            rel="noreferrer"
            title="在 JavDB 打开"
          >
            <span>JavDB</span>
            <ExternalLink size={11} aria-hidden="true" />
          </a>
        </div>
      </div>

      {errorMessage ? (
        <div className="library-reviews-notice is-danger">
          <p>{errorMessage}</p>
          <button
            className="library-reviews-action-button"
            type="button"
            disabled={isLoading}
            onClick={() => void queryReviews({ force: true })}
          >
            重试
          </button>
        </div>
      ) : null}

      {!errorMessage && (!data || data.status === "idle") ? (
        <div className="library-reviews-idle">
          <p>
            {data?.configured === false
              ? "尚未配置 JAVDB_COOKIE，可在 .env.local 中配置后按需拉取短评。"
              : "按需拉取 JavDB 高赞短评（结果缓存 7 天，不自动批量请求）。"}
          </p>
          {data?.configured !== false ? (
            <button
              className="library-reviews-action-button is-primary"
              type="button"
              disabled={isLoading}
              onClick={() => void queryReviews({ force: false })}
            >
              {isLoading ? "拉取中..." : "加载短评"}
            </button>
          ) : null}
        </div>
      ) : null}

      {!errorMessage && (data?.status === "missing_cookie" || data?.status === "login_required") ? (
        <div className="library-reviews-notice is-warning">
          <p>{data.message}</p>
        </div>
      ) : null}

      {!errorMessage && data?.status === "error" ? (
        <div className="library-reviews-notice is-danger">
          <p>{data.message}</p>
          <button
            className="library-reviews-action-button"
            type="button"
            disabled={isLoading}
            onClick={() => void queryReviews({ force: true })}
          >
            重试
          </button>
        </div>
      ) : null}

      {!errorMessage && data?.status === "not_found" ? (
        <p className="library-detail-empty">{data.message || `在 JavDB 上未找到 ${avid}。`}</p>
      ) : null}

      {!errorMessage && data?.status === "ok" && !reviews.length ? (
        <p className="library-detail-empty">这部影片暂时还没有公开短评。</p>
      ) : null}

      {visibleReviews.length > 0 ? (
        <div className="library-reviews-list" role="list">
          {visibleReviews.map((review) => {
            const isLong = review.content.length > LONG_REVIEW_CHAR_THRESHOLD || review.content.split("\n").length > 3;
            const isItemExpanded = Boolean(expandedItemIds[review.id]);
            const dateLabel = formatReviewMetaDate(review.date);
            return (
              <article className="library-review-card" role="listitem" key={review.id}>
                <div className="library-review-meta">
                  <div className="library-review-meta-left">
                    <ReviewStars stars={review.stars} />
                    {dateLabel ? <span className="library-review-date">{dateLabel}</span> : null}
                  </div>
                  <span className="library-review-likes" title="点赞数">
                    <ThumbsUp size={11} aria-hidden="true" />
                    <span>{review.likes}</span>
                  </span>
                </div>
                <p className={`library-review-body${isLong && !isItemExpanded ? " is-clamped" : ""}`}>
                  {review.content}
                </p>
                {isLong ? (
                  <button
                    className="library-review-expand-inline"
                    type="button"
                    onClick={() => toggleItemExpanded(review.id)}
                  >
                    {isItemExpanded ? "收起" : "全文"}
                  </button>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : null}

      {hiddenCount > 0 || (isExpanded && data?.hasMore) ? (
        <div className="library-reviews-footer">
          {hiddenCount > 0 ? (
            <button
              className="library-reviews-toggle-more"
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
            >
              {isExpanded ? (
                <>
                  <ChevronUp size={13} aria-hidden="true" />
                  <span>收起短评</span>
                </>
              ) : (
                <>
                  <ChevronDown size={13} aria-hidden="true" />
                  <span>展开其余 {hiddenCount} 条短评</span>
                </>
              )}
            </button>
          ) : <span />}
          {isExpanded && data?.hasMore ? (
            <a className="library-reviews-more-link" href={detailUrl} target="_blank" rel="noreferrer">
              去 JavDB 查看全部
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
