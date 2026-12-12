import * as OpenCC from "opencc-js";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const JAVDB_ORIGIN = "https://javdb.com";
const REQUEST_TIMEOUT_MS = 12_000;
export const JAVDB_REVIEWS_MAX_ITEMS = 10;
export const JAVDB_REVIEWS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let cachedTraditionalToSimplifiedConverter = null;

function getTraditionalToSimplifiedConverter() {
  if (!cachedTraditionalToSimplifiedConverter) {
    const createConverter = OpenCC.Converter ?? OpenCC.default?.Converter;
    if (typeof createConverter === "function") {
      cachedTraditionalToSimplifiedConverter = createConverter({ from: "t", to: "cn" });
    }
  }
  return cachedTraditionalToSimplifiedConverter;
}

export function normalizeJavdbCookie(raw) {
  let value = String(raw ?? "").trim();
  if (!value) return "";
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1).trim();
  }
  if (!value) return "";
  return value.includes("=") ? value : `_jdb_session=${value}`;
}

export function normalizeJavdbAvidKey(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, "");
}

function decodeHtmlEntities(value) {
  return String(value ?? "")
    .replace(/&amp;/gu, "&")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;|&apos;/gu, "'")
    .replace(/&nbsp;/gu, " ")
    .replace(/&#(\d+);/gu, (_, code) => {
      const n = Number.parseInt(code, 10);
      return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    })
    .replace(/&#x([\da-f]+);/giu, (_, hex) => {
      const n = Number.parseInt(hex, 16);
      return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    });
}

function stripTagsToPlainText(html) {
  return decodeHtmlEntities(
    String(html ?? "")
      .replace(/<br\s*\/?>/giu, "\n")
      .replace(/<\/p>\s*<p[^>]*>/giu, "\n")
      .replace(/<[^>]+>/gu, ""),
  )
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/gu, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function createTimeoutSignal(timeoutMs) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(timeoutMs);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (timer.unref) timer.unref();
  return controller.signal;
}

function formatNetworkError(error) {
  if (!error) return "网络请求失败";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "连接 JavDB 超时";
  const code = error.cause?.code || error.code || "";
  if (code === "ECONNRESET") return "连接被重置（可能需要代理）";
  if (code === "ENOTFOUND") return "无法解析 javdb.com 域名";
  if (code === "ECONNREFUSED") return "连接被拒绝";
  if (code === "ETIMEDOUT") return "连接 JavDB 超时";
  return error instanceof Error ? error.message : String(error);
}

export function buildJavdbSearchUrl(query) {
  return `${JAVDB_ORIGIN}/search?q=${encodeURIComponent(String(query ?? "").trim())}&f=all`;
}

export function parseJavdbSearchMovieId(html, query) {
  const source = String(html ?? "");
  const targetKey = normalizeJavdbAvidKey(query);
  const boxMatches = [...source.matchAll(/<a\b[^>]*href="\/v\/([A-Za-z0-9]+)"[^>]*class="box"[^>]*>([\s\S]*?)<\/a>/giu)];
  if (boxMatches.length > 0) {
    for (const match of boxMatches) {
      const movieId = match[1];
      const inner = match[2];
      const strongText = inner.match(/<strong>([\s\S]*?)<\/strong>/iu)?.[1] ?? "";
      if (targetKey && normalizeJavdbAvidKey(stripTagsToPlainText(strongText)) === targetKey) {
        return movieId;
      }
    }
    return boxMatches[0][1];
  }
  const fallback = source.match(/href="\/v\/([A-Za-z0-9]+)"/iu);
  return fallback?.[1] ?? null;
}

export function parseJavdbDetailSummary(html) {
  const source = String(html ?? "");
  const snippet = source.match(/class="score-stars"[\s\S]{0,400}/u)?.[0] ?? "";
  if (!snippet) return { rating: null, votes: null };
  const scoreMatch = snippet.match(/([\d.]+)\s*分/u);
  const votesMatch = snippet.match(/由\s*(\d+)\s*人/u);
  const rawScore = scoreMatch ? Number(scoreMatch[1]) : Number.NaN;
  const votes = votesMatch ? Number.parseInt(votesMatch[1], 10) : null;
  const rating = Number.isFinite(rawScore) && rawScore >= 0 && rawScore <= 5
    ? Math.round(rawScore * 20) / 10
    : null;
  return {
    rating,
    votes: Number.isInteger(votes) && votes > 0 ? votes : null,
  };
}

export function parseJavdbReviewsHtml(html, { convertToSimplified = true } = {}) {
  const source = String(html ?? "");
  const hasMore = /class="pagination-next"/iu.test(source);
  const converter = convertToSimplified ? getTraditionalToSimplifiedConverter() : null;
  const blocks = [...source.matchAll(/<dt\b[^>]*class="[^"]*\breview-item\b[^"]*"[^>]*id="review-item-(\d+)"[^>]*>([\s\S]*?)<\/dt>/giu)];

  const items = [];
  for (const [order, match] of blocks.entries()) {
    const id = match[1];
    const body = match[2];
    const likesRaw = body.match(/class="likes-count"[^>]*>\s*(\d+)/iu)?.[1] ?? "0";
    const likes = Number.parseInt(likesRaw, 10) || 0;
    const date = body.match(/class="time"[^>]*>\s*([^<]+?)\s*</iu)?.[1]?.trim() ?? "";
    const starsHtml = body.match(/class="score-stars"[^>]*>([\s\S]*?)<\/span>/iu)?.[1] ?? "";
    const stars = (starsHtml.match(/icon-star(?!\s+gray)(?:\s|")/giu) || []).length;
    const contentHtml = body.match(/<div\b[^>]*class="[^"]*\bcontent\b[^"]*"[^>]*>([\s\S]*?)<\/div>/iu)?.[1] ?? "";
    let content = stripTagsToPlainText(contentHtml);
    if (!content) continue;
    if (converter) {
      content = converter(content);
    }
    items.push({
      id,
      content,
      stars: Math.min(5, Math.max(0, stars)),
      likes,
      date,
      order,
    });
  }

  items.sort((left, right) => right.likes - left.likes || left.order - right.order);
  const reviews = items.slice(0, JAVDB_REVIEWS_MAX_ITEMS).map(({ order: _order, ...rest }) => rest);
  return {
    reviews,
    hasMore: hasMore || items.length > JAVDB_REVIEWS_MAX_ITEMS,
  };
}

export async function fetchJavdbReviews({
  avid,
  cookie,
  convertToSimplified = true,
  fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  const trimmedAvid = String(avid ?? "").trim();
  const fallbackSearchUrl = buildJavdbSearchUrl(trimmedAvid);
  if (!trimmedAvid) {
    return {
      status: "error",
      code: "invalid_avid",
      message: "未识别到当前影片的番号。",
      avid: "",
      detailUrl: fallbackSearchUrl,
      rating: null,
      votes: null,
      reviews: [],
      hasMore: false,
      fetchedAt: now(),
    };
  }

  const normalizedCookie = normalizeJavdbCookie(cookie);
  if (!normalizedCookie) {
    return {
      status: "missing_cookie",
      code: "missing_cookie",
      message: "尚未配置 JAVDB_COOKIE，请先在项目根目录 .env.local 中配置后重启服务。",
      avid: trimmedAvid,
      detailUrl: fallbackSearchUrl,
      rating: null,
      votes: null,
      reviews: [],
      hasMore: false,
      fetchedAt: now(),
    };
  }

  const headers = {
    "User-Agent": DEFAULT_USER_AGENT,
    "Accept-Language": "zh-CN,zh;q=0.9",
    Accept: "text/html,*/*",
    Cookie: normalizedCookie,
  };

  let movieId = null;
  let detailUrl = fallbackSearchUrl;
  let rating = null;
  let votes = null;

  try {
    const searchRes = await fetchImpl(fallbackSearchUrl, {
      headers,
      redirect: "follow",
      signal: createTimeoutSignal(REQUEST_TIMEOUT_MS),
    });
    if (!searchRes.ok) {
      throw new Error(`HTTP ${searchRes.status}`);
    }
    const searchHtml = await searchRes.text();
    movieId = parseJavdbSearchMovieId(searchHtml, trimmedAvid);
  } catch (error) {
    return {
      status: "error",
      code: "network_error",
      message: `搜索 JavDB 失败：${formatNetworkError(error)}`,
      avid: trimmedAvid,
      detailUrl: fallbackSearchUrl,
      rating: null,
      votes: null,
      reviews: [],
      hasMore: false,
      fetchedAt: now(),
    };
  }

  if (!movieId) {
    return {
      status: "not_found",
      code: "not_found",
      message: `在 JavDB 上未找到番号 ${trimmedAvid}。`,
      avid: trimmedAvid,
      detailUrl: fallbackSearchUrl,
      rating: null,
      votes: null,
      reviews: [],
      hasMore: false,
      fetchedAt: now(),
    };
  }

  detailUrl = `${JAVDB_ORIGIN}/v/${movieId}`;

  try {
    const detailRes = await fetchImpl(detailUrl, {
      headers,
      redirect: "follow",
      signal: createTimeoutSignal(REQUEST_TIMEOUT_MS),
    });
    if (detailRes.ok) {
      const detailHtml = await detailRes.text();
      const summary = parseJavdbDetailSummary(detailHtml);
      rating = summary.rating;
      votes = summary.votes;
    }
  } catch {
    // 评分摘要属于加分信息，失败不阻断短评拉取。
  }

  try {
    const reviewsUrl = `${detailUrl}/reviews/lastest`;
    const reviewsRes = await fetchImpl(reviewsUrl, {
      headers,
      redirect: "follow",
      signal: createTimeoutSignal(REQUEST_TIMEOUT_MS),
    });
    const finalUrl = String(reviewsRes.url ?? "");
    if (/\/login\b/iu.test(finalUrl)) {
      return {
        status: "login_required",
        code: "login_required",
        message: "JavDB 登录态已失效，请更新 .env.local 中的 JAVDB_COOKIE 后重启服务。",
        avid: trimmedAvid,
        movieId,
        detailUrl,
        rating,
        votes,
        reviews: [],
        hasMore: false,
        fetchedAt: now(),
      };
    }
    if (!reviewsRes.ok) {
      throw new Error(`HTTP ${reviewsRes.status}`);
    }
    const reviewsHtml = await reviewsRes.text();
    if (/cf-browser-verification|just a moment|challenge-platform/iu.test(reviewsHtml)) {
      return {
        status: "error",
        code: "parse_error",
        message: "触发站点人机验证，请直接打开 JavDB 网页查看。",
        avid: trimmedAvid,
        movieId,
        detailUrl,
        rating,
        votes,
        reviews: [],
        hasMore: false,
        fetchedAt: now(),
      };
    }
    const parsed = parseJavdbReviewsHtml(reviewsHtml, { convertToSimplified });
    return {
      status: "ok",
      code: null,
      message: "",
      avid: trimmedAvid,
      movieId,
      detailUrl,
      rating,
      votes,
      reviews: parsed.reviews,
      hasMore: parsed.hasMore,
      fetchedAt: now(),
    };
  } catch (error) {
    return {
      status: "error",
      code: "network_error",
      message: `拉取 JavDB 短评失败：${formatNetworkError(error)}`,
      avid: trimmedAvid,
      movieId,
      detailUrl,
      rating,
      votes,
      reviews: [],
      hasMore: false,
      fetchedAt: now(),
    };
  }
}
