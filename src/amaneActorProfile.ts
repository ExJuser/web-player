import { useEffect, useState } from "react";

/**
 * 演员的人物简介（Amane `overview` / `tagline` / 来源站链接）。
 *
 * 简介不在演员目录里（Amane 列表接口不填 overview），只能按 Amane 演员 id 单拉；
 * 服务端做了 10 分钟 TTL，客户端再叠一层内存缓存——同一会话里反复进出演员页不再发请求。
 */

export type AmaneActorProfile = {
  amaneId: number;
  name: string;
  overview: string;
  tagline: string;
  sourceUrls: Record<string, string>;
  updatedAt: string | null;
  fetchedAt: number;
};

export type AmaneActorProfileState = {
  status: "idle" | "loading" | "ready" | "empty" | "error";
  profile: AmaneActorProfile | null;
  message: string;
};

const profileCache = new Map<number, AmaneActorProfile>();

/** 来源站显示名：Amane 的 provider key → 人话。 */
export const amaneActorSourceNames: Record<string, string> = {
  wikipedia: "Wikipedia",
  avbase: "avbase",
  javdb: "JavDB",
  gfriends: "Gfriends",
  minnano: "みんなのAV",
};

export function clearAmaneActorProfileCache() {
  profileCache.clear();
}

function normalizeProfile(payload: unknown): AmaneActorProfile | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  const amaneId = Number(value.amaneId);
  if (!Number.isFinite(amaneId) || amaneId <= 0) return null;
  const sourceUrls: Record<string, string> = {};
  if (value.sourceUrls && typeof value.sourceUrls === "object" && !Array.isArray(value.sourceUrls)) {
    for (const [key, url] of Object.entries(value.sourceUrls as Record<string, unknown>)) {
      if (typeof url === "string" && /^https?:\/\//iu.test(url)) sourceUrls[key] = url;
    }
  }
  return {
    amaneId,
    name: typeof value.name === "string" ? value.name : "",
    overview: typeof value.overview === "string" ? value.overview : "",
    tagline: typeof value.tagline === "string" ? value.tagline : "",
    sourceUrls,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
    fetchedAt: Date.now(),
  };
}

export async function fetchAmaneActorProfile(amaneId: number, { signal }: { signal?: AbortSignal } = {}) {
  const cached = profileCache.get(amaneId);
  if (cached) return cached;
  const response = await fetch(`/api/metadata/actors/${amaneId}/profile`, {
    headers: { Accept: "application/json" },
    signal,
  });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const body = payload && typeof payload === "object" ? payload as { error?: unknown } : {};
    const message = typeof body.error === "string" && body.error ? body.error : "读取演员简介失败。";
    throw new Error(message);
  }
  const profile = normalizeProfile(payload);
  if (profile) profileCache.set(amaneId, profile);
  return profile;
}

/**
 * 取一位演员的简介。`amaneId` 为空（本地档案没同步到 Amane）时直接 idle，不发请求。
 * 简介为空也算成功（`empty`）：男优九成没有简介，这是正常状态，不该显示成错误。
 */
export function useAmaneActorProfile(amaneId: number | null | undefined): AmaneActorProfileState {
  const [state, setState] = useState<AmaneActorProfileState>(() => ({
    status: amaneId ? profileCache.has(amaneId) ? "ready" : "loading" : "idle",
    profile: amaneId ? profileCache.get(amaneId) ?? null : null,
    message: "",
  }));

  useEffect(() => {
    if (!amaneId) {
      setState({ status: "idle", profile: null, message: "" });
      return;
    }
    const cached = profileCache.get(amaneId);
    if (cached) {
      setState({ status: "ready", profile: cached, message: "" });
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setState({ status: "loading", profile: null, message: "" });
    fetchAmaneActorProfile(amaneId, { signal: controller.signal })
      .then((profile) => {
        if (cancelled) return;
        setState(profile
          ? { status: "ready", profile, message: "" }
          : { status: "empty", profile: null, message: "Amane 里没有这位演员的简介。" });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          profile: null,
          message: error instanceof Error ? error.message : "读取演员简介失败。",
        });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [amaneId]);

  return state;
}
