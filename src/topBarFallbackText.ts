/**
 * 顶栏中间那块文字的单一事实来源。
 *
 * 它回答的是「我现在正在看什么」：播放器视图给影片路径，概览 / 演员 / 看图 / 刷片各有自己的标签。
 * 整页功能视图（库外文件清理、挂机等）页面自己就有标题，顶栏必须留空——
 * 这些视图以前会掉进「上一个播放影片的路径」这条兜底分支，切过去就能看到上一个影片的片名残留。
 */
export type TopBarFallbackInput = {
  isPrivacyMode: boolean;
  isExploreViewVisible: boolean;
  /** 探索类视图当前落在哪一页：概览与演员是并列模式，顶栏标签要跟着分开。 */
  exploreSection?: "overview" | "actors" | null;
  isPhotoAlbumViewVisible: boolean;
  /** 看图阅读页且已选中图集时的图集名；图集列表视图传空串。 */
  photoAlbumTitle?: string | null;
  isNonPlayerViewVisible: boolean;
  currentVideoPath?: string | null;
  /** 没有当前影片时的兜底文案（沿用全局提示文本）。 */
  message: string;
};

export function resolveTopBarFallbackText(input: TopBarFallbackInput): string {
  if (input.isPrivacyMode) return "正在播放：推荐视频";
  if (input.isExploreViewVisible) return input.exploreSection === "actors" ? "演员" : "概览";
  if (input.isPhotoAlbumViewVisible) return input.photoAlbumTitle ?? "";
  // 其余整页视图（清理、挂机…）自己带标题：顶栏留空，不显示上一个播放影片的片名。
  // 刷片的标题走 recommendationFeedTitle 另一条分支，不经过这里。
  if (input.isNonPlayerViewVisible) return "";
  return input.currentVideoPath || input.message;
}
