import type { VideoItem } from "./playerTypes";

/**
 * 缩略图需求登记表（根治"渲染了却没人去取图"的那一类问题）。
 *
 * 以前"哪些影片要缩略图"是 App 里一份手写并集（createThumbnailQueueVideoIds），
 * 和真正渲染缩略图的组件完全是两份事实：新增一个缩略图界面时忘了同步 App，
 * 卡片就会永远显示编号占位，而且看起来和"生成失败"一模一样
 * （累计排行 Top 10 就是这么空了几个月）。
 *
 * 现在改成渲染即登记：`useVideoThumbnail(video)` 挂载时 acquire、卸载时 release。
 * 调度器只消费这张表，不再需要任何视图级的清单。
 */

export type ThumbnailDemandEntry = {
  video: VideoItem;
  count: number;
  order: number;
};

export function createThumbnailDemandRegistry() {
  const entries = new Map<string, ThumbnailDemandEntry>();
  const listeners = new Set<() => void>();
  let order = 0;

  const notify = () => {
    // 逐个通知，某一帧的 listener 抛错不能挡住其它登记变化
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // 订阅方自己的错误不应该影响需求表
      }
    }
  };

  const release = (videoId: string) => {
    const entry = entries.get(videoId);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count > 0) return;
    entries.delete(videoId);
    notify();
  };

  return {
    /** 登记一次需求；返回的函数用于注销。同一影片多处渲染时按引用计数。 */
    acquire(video: VideoItem) {
      const existing = entries.get(video.id);
      if (existing) {
        // 同一影片被多个组件渲染：只更新对象引用，不改变顺序
        existing.count += 1;
        existing.video = video;
        return () => release(video.id);
      }
      entries.set(video.id, { video, count: 1, order: order++ });
      notify();
      return () => release(video.id);
    },
    release,
    list() {
      return [...entries.values()]
        .sort((a, b) => a.order - b.order)
        .map((entry) => entry.video);
    },
    get(videoId: string) {
      return entries.get(videoId)?.video ?? null;
    },
    size() {
      return entries.size;
    },
    clear() {
      if (!entries.size) return;
      entries.clear();
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type ThumbnailDemandRegistry = ReturnType<typeof createThumbnailDemandRegistry>;

// 模块级单例：缩略图需求跨视图、跨组件共享，调度器只认这一份。
export const thumbnailDemand = createThumbnailDemandRegistry();
