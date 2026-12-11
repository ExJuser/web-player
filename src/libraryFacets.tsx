import {
  Building2,
  CalendarDays,
  Clapperboard,
  Eye,
  FileText,
  Heart,
  Layers,
  LibraryBig,
  Star,
  Tags,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";

import type { LibraryFacetOption, LibraryRatingFilter, LibraryScrapeFilter, LibraryWatchFilter } from "./libraryBrowse";
import { buildMediaRootDisplayMap } from "./mediaPathUtils";
import type { LocalMediaRoot } from "./mediaRootScanCache";
import type { LibraryBrowseController } from "./useLibraryBrowseController";

/**
 * 片库筛选轨的"分面模型"：一个筛选维度 = 一个 chip。
 *
 * 这里只做"口径翻译"（某个维度现在的选项、当前值、怎么清掉），不碰 DOM，
 * 面板与 chip 的渲染在 `LibraryBrowserSection.tsx`。
 */
export type LibraryFacetId =
  | "mediaRoot"
  | "tags"
  | "actor"
  | "series"
  | "watch"
  | "favorites"
  | "rating"
  | "year"
  | "scrape"
  | "studio"
  | "label"
  | "directors";

export type LibraryFacetKind = "single" | "multi" | "toggle";
export type LibraryFacetGroup = "content" | "watch" | "attribute";

export type LibraryFacetDef = {
  id: LibraryFacetId;
  label: string;
  kind: LibraryFacetKind;
  /** 主轨分组；`null` 表示只在「全部筛选」抽屉里出现。 */
  group: LibraryFacetGroup | null;
  icon: LucideIcon;
  /** 抽屉里补一句口径说明，避免"为什么这里没有几百个选项"的疑问。 */
  hint?: string;
};

export const libraryFacetDefs: readonly LibraryFacetDef[] = [
  { id: "mediaRoot", label: "媒体库", kind: "single", group: "content", icon: LibraryBig },
  { id: "tags", label: "标签", kind: "multi", group: "content", icon: Tags, hint: "多选，结果需同时包含所选标签" },
  { id: "actor", label: "演员", kind: "single", group: "content", icon: UserRound },
  { id: "series", label: "系列", kind: "single", group: "content", icon: Layers, hint: "优先来自 NFO 企划系列，未刮削时按目录名或剧集名前缀推断" },
  { id: "watch", label: "观看", kind: "single", group: "watch", icon: Eye },
  { id: "favorites", label: "收藏", kind: "toggle", group: "watch", icon: Heart },
  { id: "rating", label: "评分", kind: "single", group: "watch", icon: Star },
  { id: "year", label: "年份", kind: "single", group: "attribute", icon: CalendarDays, hint: "来自 NFO 的发行日期，未刮削的影片没有年份" },
  { id: "scrape", label: "刮削", kind: "single", group: "attribute", icon: FileText },
  { id: "studio", label: "厂牌", kind: "single", group: null, icon: Clapperboard, hint: "厂牌、子品牌与导演留在详情抽屉，这里只做筛选入口" },
  { id: "label", label: "子品牌", kind: "single", group: null, icon: Building2, hint: "来自 NFO 的 <label> 发行子品牌" },
  { id: "directors", label: "导演", kind: "multi", group: null, icon: Users, hint: "多选，命中任一位导演即可" },
];

export const libraryFacetGroups: Array<{ id: LibraryFacetGroup; label: string }> = [
  { id: "content", label: "内容归属" },
  { id: "watch", label: "观看评价" },
  { id: "attribute", label: "影片属性" },
];

/** 主轨只放"现成数据 + 常用"的维度，其余（厂牌 / 导演）留给抽屉。 */
export const libraryRailFacetIds: readonly LibraryFacetId[] = [
  "mediaRoot",
  "tags",
  "actor",
  "series",
  "watch",
  "favorites",
  "rating",
  "year",
  "scrape",
];

const watchFilterOptions: Array<{ key: LibraryWatchFilter; label: string }> = [
  { key: "all", label: "全部观看状态" },
  { key: "unwatched", label: "未看" },
  { key: "inProgress", label: "在看" },
  { key: "completed", label: "看完" },
];

const scrapeFilterOptions: Array<{ key: LibraryScrapeFilter; label: string }> = [
  { key: "all", label: "全部刮削状态" },
  { key: "scraped", label: "已刮削" },
  { key: "unscraped", label: "未刮削" },
  { key: "invalid", label: "NFO 异常" },
];

const ratingFilterOptions: Array<{ key: LibraryRatingFilter; label: string }> = [
  { key: "all", label: "不限评分" },
  { key: "rated", label: "仅已评分" },
  { key: "atLeast7", label: "≥ 7 分" },
  { key: "atLeast8", label: "≥ 8 分" },
  { key: "atLeast9", label: "≥ 9 分" },
];

const toOptions = (list: Array<{ key: string; label: string }>): LibraryFacetOption[] =>
  list.map((item) => ({ key: item.key, label: item.label }));

export type LibraryFacetView = {
  def: LibraryFacetDef;
  options: LibraryFacetOption[];
  selectedKeys: ReadonlySet<string>;
  isSet: boolean;
  /** chip 上就地显示的值；未设置时为空串。 */
  valueText: string;
  /** 选项总量（含被搜索隐藏的），用来在面板里说明"共 N 个"。 */
  optionTotal: number;
  select: (option: LibraryFacetOption | null) => void;
  /** 多选维度传入要切换的那一项；开关型维度（收藏）不传参数，直接取反。 */
  toggle: (option?: LibraryFacetOption) => void;
  clear: () => void;
};

/** 多选维度的 chip 文案：`泳装 +2` 这种，比"3 个标签"更容易认出选了什么。 */
function multiValueText(selected: readonly LibraryFacetOption[]) {
  if (!selected.length) return "";
  const [first, ...rest] = selected;
  return rest.length ? `${first.label} +${rest.length}` : first.label;
}

export function useLibraryFacets(
  controller: LibraryBrowseController,
  mediaRoots: readonly LocalMediaRoot[],
): { facets: LibraryFacetView[]; byId: ReadonlyMap<LibraryFacetId, LibraryFacetView> } {
  const { filters } = controller;

  return useMemo(() => {
    const mediaRootDisplayById = buildMediaRootDisplayMap(mediaRoots);
    const mediaRootOptions: LibraryFacetOption[] = [
      { key: "", label: "全部媒体库" },
      ...mediaRoots.map((root) => {
        const display = mediaRootDisplayById.get(root.id);
        return {
          key: root.id,
          label: root.label,
          detail: display?.disambiguator ?? undefined,
          title: display?.tooltip ?? undefined,
        };
      }),
    ];
    const mediaRootLabel = filters.mediaRootId
      ? mediaRootDisplayById.get(filters.mediaRootId)?.displayLabel
        ?? mediaRoots.find((root) => root.id === filters.mediaRootId)?.label
        ?? filters.mediaRootId
      : "";
    const watchLabel = watchFilterOptions.find((option) => option.key === filters.watch)?.label ?? "";
    const scrapeLabel = scrapeFilterOptions.find((option) => option.key === filters.scrape)?.label ?? "";
    const ratingLabel = ratingFilterOptions.find((option) => option.key === filters.rating)?.label ?? "";

    const facets: LibraryFacetView[] = libraryFacetDefs.map((def) => {
      switch (def.id) {
        case "mediaRoot":
          return {
            def,
            options: mediaRootOptions,
            selectedKeys: new Set(filters.mediaRootId ? [filters.mediaRootId] : []),
            isSet: Boolean(filters.mediaRootId),
            valueText: mediaRootLabel,
            optionTotal: mediaRootOptions.length,
            select: (option) => controller.setMediaRootId(option?.key ? option.key : null),
            toggle: () => undefined,
            clear: () => controller.setMediaRootId(null),
          };
        case "tags":
          return {
            def,
            options: controller.tagOptions,
            selectedKeys: new Set(filters.tags.map((tag) => tag.key)),
            isSet: filters.tags.length > 0,
            valueText: multiValueText(filters.tags),
            optionTotal: controller.tagOptions.length,
            select: (option) => (option ? controller.toggleTag(option) : controller.clearTags()),
            toggle: (option) => { if (option) controller.toggleTag(option); },
            clear: () => controller.clearTags(),
          };
        case "actor":
          return {
            def,
            options: controller.actorOptions,
            selectedKeys: new Set(filters.actor ? [filters.actor.key] : []),
            isSet: Boolean(filters.actor),
            valueText: filters.actor?.label ?? "",
            optionTotal: controller.actorOptions.length,
            select: (option) => controller.setActor(option?.key ? option : null),
            toggle: () => undefined,
            clear: () => controller.setActor(null),
          };
        case "series":
          return {
            def,
            options: controller.seriesOptions,
            selectedKeys: new Set(filters.series ? [filters.series.key] : []),
            isSet: Boolean(filters.series),
            valueText: filters.series?.label ?? "",
            optionTotal: controller.seriesOptions.length,
            select: (option) => controller.setSeries(option?.key ? option : null),
            toggle: () => undefined,
            clear: () => controller.setSeries(null),
          };
        case "watch":
          return {
            def,
            options: toOptions(watchFilterOptions),
            selectedKeys: new Set(filters.watch === "all" ? [] : [filters.watch]),
            isSet: filters.watch !== "all",
            valueText: filters.watch === "all" ? "" : watchLabel,
            optionTotal: watchFilterOptions.length,
            select: (option) => controller.setWatch(((option?.key ?? "all") as LibraryWatchFilter)),
            toggle: () => undefined,
            clear: () => controller.setWatch("all"),
          };
        case "favorites":
          return {
            def,
            options: [{ key: "on", label: "只看收藏" }],
            selectedKeys: new Set(filters.favoritesOnly ? ["on"] : []),
            isSet: filters.favoritesOnly,
            valueText: filters.favoritesOnly ? "只看收藏" : "",
            optionTotal: 1,
            select: (option) => controller.setFavoritesOnly(Boolean(option?.key)),
            toggle: () => controller.toggleFavoritesOnly(),
            clear: () => controller.setFavoritesOnly(false),
          };
        case "rating":
          return {
            def,
            options: toOptions(ratingFilterOptions),
            selectedKeys: new Set(filters.rating === "all" ? [] : [filters.rating]),
            isSet: filters.rating !== "all",
            valueText: filters.rating === "all" ? "" : ratingLabel,
            optionTotal: ratingFilterOptions.length,
            select: (option) => controller.setRating(((option?.key ?? "all") as LibraryRatingFilter)),
            toggle: () => undefined,
            clear: () => controller.setRating("all"),
          };
        case "year":
          return {
            def,
            options: controller.yearOptions,
            selectedKeys: new Set(filters.year ? [filters.year.key] : []),
            isSet: Boolean(filters.year),
            valueText: filters.year?.label ?? "",
            optionTotal: controller.yearOptions.length,
            select: (option) => controller.setYear(option?.key ? option : null),
            toggle: () => undefined,
            clear: () => controller.setYear(null),
          };
        case "scrape":
          return {
            def,
            options: toOptions(scrapeFilterOptions),
            selectedKeys: new Set(filters.scrape === "all" ? [] : [filters.scrape]),
            isSet: filters.scrape !== "all",
            valueText: filters.scrape === "all" ? "" : scrapeLabel,
            optionTotal: scrapeFilterOptions.length,
            select: (option) => controller.setScrape(((option?.key ?? "all") as LibraryScrapeFilter)),
            toggle: () => undefined,
            clear: () => controller.setScrape("all"),
          };
        case "studio":
          return {
            def,
            options: controller.studioOptions,
            selectedKeys: new Set(filters.studio ? [filters.studio.key] : []),
            isSet: Boolean(filters.studio),
            valueText: filters.studio?.label ?? "",
            optionTotal: controller.studioOptions.length,
            select: (option) => controller.setStudio(option?.key ? option : null),
            toggle: () => undefined,
            clear: () => controller.setStudio(null),
          };
        case "label":
          return {
            def,
            options: controller.labelOptions,
            selectedKeys: new Set(filters.label ? [filters.label.key] : []),
            isSet: Boolean(filters.label),
            valueText: filters.label?.label ?? "",
            optionTotal: controller.labelOptions.length,
            select: (option) => controller.setLabel(option?.key ? option : null),
            toggle: () => undefined,
            clear: () => controller.setLabel(null),
          };
        case "directors":
        default:
          return {
            def,
            options: controller.directorOptions,
            selectedKeys: new Set(filters.directors.map((director) => director.key)),
            isSet: filters.directors.length > 0,
            valueText: multiValueText(filters.directors),
            optionTotal: controller.directorOptions.length,
            select: (option) => (option ? controller.toggleDirector(option) : undefined),
            toggle: (option) => { if (option) controller.toggleDirector(option); },
            clear: () => filters.directors.forEach((director) => controller.removeDirector(director.key)),
          };
      }
    });

    return { facets, byId: new Map(facets.map((facet) => [facet.def.id, facet])) };
  }, [controller, filters, mediaRoots]);
}
