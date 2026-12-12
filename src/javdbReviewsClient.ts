import { fetchLocalJson } from "./localApiClient";

export type JavdbReviewItem = {
  id: string;
  content: string;
  stars: number;
  likes: number;
  date: string;
};

export type JavdbReviewsResponse = {
  status: "idle" | "ok" | "missing_cookie" | "login_required" | "not_found" | "error";
  code: string | null;
  message: string;
  avid: string;
  movieId?: string | null;
  detailUrl: string;
  rating: number | null;
  votes: number | null;
  reviews: JavdbReviewItem[];
  hasMore: boolean;
  configured: boolean;
  cached: boolean;
  stale: boolean;
  fetchedAt: number | null;
};

export async function fetchJavdbReviews(input: {
  avid: string;
  cacheOnly?: boolean;
  force?: boolean;
  convertToSimplified?: boolean;
}) {
  return await fetchLocalJson<JavdbReviewsResponse>("/api/javdb/reviews", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
