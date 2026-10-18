// src/videoIdentityReconcile.mjs 的类型声明。
// 对账口径的单一事实来源在 .mjs（服务端与测试共用），这里只描述公开签名。

export type VideoIdentity = {
  relativePath?: string;
  name?: string;
  size?: number;
  duration?: number;
};

export type ReconcilePair<T extends VideoIdentity = VideoIdentity> = {
  oldVideo: T;
  newVideo: T;
};

export type ReconcileAmbiguousGroup<T extends VideoIdentity = VideoIdentity> = {
  key: string;
  oldVideos: T[];
  newVideos: T[];
};

export type ReconcileResult<T extends VideoIdentity = VideoIdentity> = {
  pairs: ReconcilePair<T>[];
  ambiguous: ReconcileAmbiguousGroup<T>[];
  removed: T[];
  added: T[];
};

export function createMovedVideoMatchKey(video: VideoIdentity): string | null;

export function reconcileMovedVideos<T extends VideoIdentity>(input: {
  previousVideos: T[];
  nextVideos: T[];
}): ReconcileResult<T>;
