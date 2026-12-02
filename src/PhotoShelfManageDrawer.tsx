import { Shuffle, SlidersHorizontal, Trash2, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { PhotoRootStatusCard } from "./PhotoRootStatusCard";
import { PhotoTagStats } from "./PhotoTagStats";
import type { PhotoAlbumLibraryRoot, PlayerMediaRootStatus } from "./playerTypes";

/**
 * 书架管理抽屉：概览 / 标签索引 / 看图媒体库三段收进同一个浮层。
 *
 * 以前这三块是首页上的三个常驻面板，把书架挤到首屏之下；现在按「资料进抽屉」的原则收起来，
 * 只在打开时占位。标签索引与媒体库两块直接复用既有面板，避免同一套授权/统计逻辑写两遍。
 */

export type PhotoShelfManageStats = {
  books: number;
  chapters: number;
  images: number;
  readChapters: number;
};

type PhotoShelfManageTagStat = { key: string; label: string; albumCount: number };

export type PhotoShelfManageDrawerProps = {
  isOpen: boolean;
  onClose: () => void;
  stats: PhotoShelfManageStats;
  tagCoverage: number;
  taggedAlbums: number;
  tags: PhotoShelfManageTagStat[];
  totalTags: number;
  selectedTagKey: string | null;
  onSelectTag: (key: string | null) => void;
  isScanning: boolean;
  roots: PhotoAlbumLibraryRoot[];
  statuses: PlayerMediaRootStatus[];
  onAddRoot: () => void;
  onRefresh: () => void;
  onRemoveRoot: (root: PhotoAlbumLibraryRoot) => void;
  onReauthorizeRoot: (root: PhotoAlbumLibraryRoot) => void;
  onRandomAlbum: () => void;
  /** 书架每屏几列（本机偏好），用户可在抽屉里改；窄屏会被可用宽度压小。 */
  columns: number;
  columnOptions: Array<{ value: string; label: string }>;
  /** 当前实际铺出来的列数（可能小于偏好值）。 */
  renderedColumns: number;
  /** 每批固定几行，只用来算「一批几本」。 */
  batchRows: number;
  onColumnsChange: (value: string) => void;
};

const numberFormatter = new Intl.NumberFormat("zh-CN");

export function PhotoShelfManageDrawer({
  isOpen,
  onClose,
  stats,
  tagCoverage,
  taggedAlbums,
  tags,
  totalTags,
  selectedTagKey,
  onSelectTag,
  isScanning,
  roots,
  statuses,
  onAddRoot,
  onRefresh,
  onRemoveRoot,
  onReauthorizeRoot,
  onRandomAlbum,
  columns,
  columnOptions,
  renderedColumns,
  batchRows,
  onColumnsChange,
}: PhotoShelfManageDrawerProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    return () => {
      restoreFocusRef.current?.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      // aria-modal 说要挡住外面的东西，那 Tab 就不能漏到书架上去。
      if (event.key !== "Tab") {
        return;
      }
      const drawer = drawerRef.current;
      if (!drawer) {
        return;
      }
      const focusable = Array.from(
        drawer.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null || element === document.activeElement);
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  return (
    <div className="photo-manage-layer">
      <button className="photo-manage-scrim" type="button" aria-label="关闭书架管理" onClick={onClose} />
      <section
        aria-labelledby="photo-manage-title"
        aria-modal="true"
        className="photo-manage-drawer"
        ref={drawerRef}
        role="dialog"
      >
        <header className="photo-manage-head">
          <h2 id="photo-manage-title">
            <SlidersHorizontal size={16} aria-hidden="true" />
            书架管理
          </h2>
          <button className="icon-button" type="button" aria-label="关闭管理" ref={closeButtonRef} onClick={onClose}>
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        <div className="photo-manage-body custom-scrollbar">
          <section className="photo-manage-section" aria-labelledby="photo-manage-overview">
            <h3 id="photo-manage-overview">概览</h3>
            <div className="photo-manage-stats">
              <div className="photo-manage-stat">
                <span>部</span>
                <strong>{numberFormatter.format(stats.books)}</strong>
              </div>
              <div className="photo-manage-stat">
                <span>话</span>
                <strong>{numberFormatter.format(stats.chapters)}</strong>
              </div>
              <div className="photo-manage-stat">
                <span>张</span>
                <strong>{numberFormatter.format(stats.images)}</strong>
              </div>
              <div className="photo-manage-stat">
                <span>已读话数</span>
                <strong>{numberFormatter.format(stats.readChapters)}</strong>
              </div>
            </div>
            <div className="photo-manage-actions">
              <button className="secondary-button" type="button" onClick={onRandomAlbum} disabled={isScanning || stats.chapters === 0}>
                <Shuffle size={15} aria-hidden="true" />
                随机一本
              </button>
              <button className="secondary-button" type="button" onClick={onRefresh} disabled={isScanning}>
                刷新书架
              </button>
            </div>
          </section>

          <section className="photo-manage-section" aria-labelledby="photo-manage-density">
            <h3 id="photo-manage-density">书架密度</h3>
            <div className="photo-manage-density" role="group" aria-label="每屏铺几列">
              {columnOptions.map((option) => {
                const isActive = option.value === String(columns);
                return (
                  <button
                    key={option.value}
                    aria-pressed={isActive}
                    className={isActive ? "photo-shelf-chip is-active" : "photo-shelf-chip"}
                    type="button"
                    onClick={() => onColumnsChange(option.value)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="photo-manage-note">
              当前 {renderedColumns} 列 × {batchRows} 行 = 每批 {renderedColumns * batchRows} 本；滚到底自动铺下一批。
              {renderedColumns < columns ? `窗口不够宽，暂时按 ${renderedColumns} 列铺。` : ""}
            </p>
          </section>

          <section className="photo-manage-section" aria-labelledby="photo-manage-tags">
            <h3 id="photo-manage-tags">标签索引</h3>
            <div className="photo-manage-embedded">
              <PhotoTagStats
                coverage={tagCoverage}
                isOpen
                onSelectTag={(key) => {
                  onSelectTag(key);
                  if (key) {
                    onClose();
                  }
                }}
                onToggle={() => undefined}
                selectedTagKey={selectedTagKey}
                taggedAlbums={taggedAlbums}
                tags={tags}
                totalTags={totalTags}
                variant="embedded"
              />
            </div>
          </section>

          <section className="photo-manage-section" aria-labelledby="photo-manage-roots">
            <h3 id="photo-manage-roots">书架媒体库</h3>
            <div className="photo-manage-embedded">
              <PhotoRootStatusCard
                isLoading={isScanning}
                isOpen
                onAdd={onAddRoot}
                onReauthorize={onReauthorizeRoot}
                onRefresh={onRefresh}
                onRemove={onRemoveRoot}
                onToggle={() => undefined}
                roots={roots}
                statuses={statuses}
                variant="embedded"
              />
            </div>
            <p className="photo-manage-note">
              <Trash2 size={13} aria-hidden="true" />
              移除媒体库只影响书架索引，本机文件夹与图片不会被删。
            </p>
          </section>
        </div>
      </section>
    </div>
  );
}
