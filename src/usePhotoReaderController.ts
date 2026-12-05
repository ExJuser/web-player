import { useMemo } from "react";

import {
  formatPhotoReaderProgress,
  resolvePhotoReaderBackground,
  resolvePhotoReaderZoom,
  resolvePhotoSpreadIndices,
} from "./photoReaderState";
import type {
  PhotoAlbum,
  PhotoAlbumImage,
  PhotoAlbumReadingMode,
  PhotoAutoPlayInterval,
  PhotoContinuousPageGap,
  PhotoReaderBackground,
  PhotoSingleFitMode,
  PhotoSinglePageLayout,
  PhotoSpreadCoverMode,
  PhotoSpreadDirection,
} from "./playerTypes";

/**
 * 阅读器的「状态一坨、动作一坨」。
 *
 * 以前 `PhotoViewerSection` 收 41 个 prop、`PhotoViewerHeader` 再收 28 个，
 * 加一个动作要改四处。现在 Section 只收 controller，动作与状态的形状写在下面。
 *
 * 这里**不做副作用**：保存偏好、写进度、删图确认都还在 App 里，
 * controller 只负责把当前值摊平、把回调包成动作名。
 */
export type PhotoReaderState = {
  album: PhotoAlbum;
  index: number;
  photo: PhotoAlbumImage | null;
  photoUrl: string;
  photoLoadFailed: boolean;
  failedImageIds: ReadonlySet<string>;
  isCoverCurrent: boolean;
  isCompleted: boolean;
  isFavorite: boolean;
  statusMessage?: string;
  statusTone?: "info" | "warning" | "error";
  mode: PhotoAlbumReadingMode;
  pageLayout: PhotoSinglePageLayout;
  spreadDirection: PhotoSpreadDirection;
  spreadCoverMode: PhotoSpreadCoverMode;
  autoPlayInterval: PhotoAutoPlayInterval;
  spreadPrimaryIndex: number;
  spreadSecondaryIndex: number | null;
  leftPhoto: PhotoAlbumImage | null;
  rightPhoto: PhotoAlbumImage | null;
  isDoubleSpread: boolean;
  isImmersive: boolean;
  theme: "dark" | "light";
  background: PhotoReaderBackground;
  pageGap: PhotoContinuousPageGap;
  fitMode: PhotoSingleFitMode;
  zoom: number;
  hasNextAlbum: boolean;
  hasPreviousAlbum: boolean;
  progressLabel: string;
  canGoPrevious: boolean;
  canGoNext: boolean;
};

export type PhotoReaderActions = {
  back: () => void;
  goHome: () => void;
  toggleTheme: () => void;
  moveImage: (delta: number) => void;
  moveAlbum: (delta: number) => void;
  deleteAlbum: () => void;
  deletePhoto: () => void;
  editTags: () => void;
  enterImmersive: () => void;
  exitImmersive: () => void;
  toggleFavorite: () => void;
  markCompleted: () => void;
  resetProgress: () => void;
  setReadingMode: (mode: PhotoAlbumReadingMode) => void;
  setPageLayout: (layout: PhotoSinglePageLayout) => void;
  setSpreadDirection: (direction: PhotoSpreadDirection) => void;
  setSpreadCoverMode: (coverMode: PhotoSpreadCoverMode) => void;
  setAutoPlayInterval: (interval: PhotoAutoPlayInterval) => void;
  setBackground: (background: PhotoReaderBackground) => void;
  setPageGap: (pageGap: PhotoContinuousPageGap) => void;
  setFitMode: (fitMode: PhotoSingleFitMode) => void;
  setZoom: (zoom: number) => void;
  resetDisplaySettings: () => void;
  selectImage: (image: PhotoAlbumImage) => void;
  retryLoad: () => void;
  setCover: () => void;
  reportScrollDirection: (direction: -1 | 0 | 1) => void;
};

export type PhotoReaderController = { state: PhotoReaderState; actions: PhotoReaderActions };

export type PhotoReaderControllerInput = {
  album: PhotoAlbum | null;
  index: number;
  photo: PhotoAlbumImage | null;
  photoUrl: string;
  photoLoadFailed: boolean;
  failedImageIds: ReadonlySet<string>;
  isCoverCurrent: boolean;
  isCompleted: boolean;
  isFavorite: boolean;
  statusMessage?: string;
  statusTone?: "info" | "warning" | "error";
  readingMode: PhotoAlbumReadingMode;
  singlePageLayout: PhotoSinglePageLayout;
  doublePageDirection: PhotoSpreadDirection;
  doublePageCoverMode: PhotoSpreadCoverMode;
  autoPlayInterval: PhotoAutoPlayInterval;
  isImmersive: boolean;
  theme?: "dark" | "light";
  singleReaderBackground: PhotoReaderBackground;
  continuousReaderBackground: PhotoReaderBackground;
  pageGap: PhotoContinuousPageGap;
  singleFitMode: PhotoSingleFitMode;
  singleZoom: number;
  continuousZoom: number;
  hasNextAlbum: boolean;
  hasPreviousAlbum: boolean;
  onBack: () => void;
  onGoHome?: () => void;
  onToggleTheme?: () => void;
  onDeleteAlbum: (album: PhotoAlbum) => void;
  onDeleteCurrentPhoto: () => void;
  onEditTags: (album: PhotoAlbum) => void;
  onImmersiveChange: (isImmersive: boolean) => void;
  onMarkCompleted: () => void;
  onMoveAlbum: (delta: number) => void;
  onMove: (delta: number) => void;
  onRetryLoad: () => void;
  onReadingModeChange: (isContinuous: boolean) => void;
  onSinglePageLayoutChange: (layout: PhotoSinglePageLayout) => void;
  onDoublePageDirectionChange: (direction: PhotoSpreadDirection) => void;
  onDoublePageCoverModeChange: (coverMode: PhotoSpreadCoverMode) => void;
  onAutoPlayIntervalChange: (interval: PhotoAutoPlayInterval) => void;
  onPageGapChange: (pageGap: PhotoContinuousPageGap) => void;
  onReaderBackgroundChange: (background: PhotoReaderBackground) => void;
  onZoomChange: (zoom: number) => void;
  onResetDisplaySettings: () => void;
  onSingleFitModeChange: (fitMode: PhotoSingleFitMode) => void;
  onResetProgress: () => void;
  onSelectImage: (image: PhotoAlbumImage) => void;
  onScrollDirectionChange: (direction: -1 | 0 | 1) => void;
  onSetCover: (album: PhotoAlbum, image: PhotoAlbumImage) => void;
  onToggleFavorite: (album: PhotoAlbum) => void;
};

const noop = () => undefined;

/** 没有选中图集时给一组安全默认值，调用方直接 `if (!controller)` 就行。 */
function createIdleController(): PhotoReaderController | null {
  return null;
}

export function usePhotoReaderController(input: PhotoReaderControllerInput): PhotoReaderController | null {
  const {
    album,
    index,
    photo,
    photoUrl,
    photoLoadFailed,
    failedImageIds,
    isCoverCurrent,
    isCompleted,
    isFavorite,
    statusMessage,
    statusTone,
    readingMode,
    singlePageLayout,
    doublePageDirection,
    doublePageCoverMode,
    autoPlayInterval,
    isImmersive,
    theme = "dark",
    singleReaderBackground,
    continuousReaderBackground,
    pageGap,
    singleFitMode,
    singleZoom,
    continuousZoom,
    hasNextAlbum,
    hasPreviousAlbum,
    onBack,
    onGoHome,
    onToggleTheme,
    onDeleteAlbum,
    onDeleteCurrentPhoto,
    onEditTags,
    onImmersiveChange,
    onMarkCompleted,
    onMoveAlbum,
    onMove,
    onRetryLoad,
    onReadingModeChange,
    onSinglePageLayoutChange,
    onDoublePageDirectionChange,
    onDoublePageCoverModeChange,
    onAutoPlayIntervalChange,
    onPageGapChange,
    onReaderBackgroundChange,
    onZoomChange,
    onResetDisplaySettings,
    onSingleFitModeChange,
    onResetProgress,
    onSelectImage,
    onScrollDirectionChange,
    onSetCover,
    onToggleFavorite,
  } = input;

  const state = useMemo<PhotoReaderState | null>(() => {
    if (!album) return null;
    const imageCount = album.images.length;
    const spread = resolvePhotoSpreadIndices({
      imageCount,
      currentIndex: index,
      layout: readingMode === "continuous" ? "single" : singlePageLayout,
      direction: doublePageDirection,
      coverMode: doublePageCoverMode,
    });
    const leftPhoto = album.images[spread.leftIndex] ?? photo;
    const rightPhoto = spread.rightIndex !== null ? album.images[spread.rightIndex] ?? null : null;
    return {
      album,
      index,
      photo,
      photoUrl,
      photoLoadFailed,
      failedImageIds,
      isCoverCurrent,
      isCompleted,
      isFavorite,
      statusMessage,
      statusTone,
      mode: readingMode,
      pageLayout: singlePageLayout,
      spreadDirection: doublePageDirection,
      spreadCoverMode: doublePageCoverMode,
      autoPlayInterval,
      spreadPrimaryIndex: spread.primaryIndex,
      spreadSecondaryIndex: spread.secondaryIndex,
      leftPhoto,
      rightPhoto,
      isDoubleSpread: spread.isSpread,
      isImmersive,
      theme,
      background: resolvePhotoReaderBackground({ readingMode, singleReaderBackground, continuousReaderBackground }),
      pageGap,
      fitMode: singleFitMode,
      zoom: resolvePhotoReaderZoom({ readingMode, singleZoom, continuousZoom }),
      hasNextAlbum,
      hasPreviousAlbum,
      progressLabel: formatPhotoReaderProgress(spread.primaryIndex, imageCount, spread.secondaryIndex),
      canGoPrevious: spread.primaryIndex > 0,
      canGoNext: (spread.secondaryIndex ?? spread.primaryIndex) < imageCount - 1,
    };
  }, [
    album,
    autoPlayInterval,
    continuousReaderBackground,
    continuousZoom,
    doublePageCoverMode,
    doublePageDirection,
    failedImageIds,
    hasNextAlbum,
    hasPreviousAlbum,
    index,
    isCompleted,
    isCoverCurrent,
    isFavorite,
    isImmersive,
    pageGap,
    photo,
    photoLoadFailed,
    photoUrl,
    readingMode,
    singleFitMode,
    singlePageLayout,
    singleReaderBackground,
    singleZoom,
    statusMessage,
    statusTone,
    theme,
  ]);

  const actions = useMemo<PhotoReaderActions>(() => {
    if (!album) {
      return {
        back: noop,
        goHome: noop,
        toggleTheme: noop,
        moveImage: noop,
        moveAlbum: noop,
        deleteAlbum: noop,
        deletePhoto: noop,
        editTags: noop,
        enterImmersive: noop,
        exitImmersive: noop,
        toggleFavorite: noop,
        markCompleted: noop,
        resetProgress: noop,
        setReadingMode: noop,
        setPageLayout: noop,
        setSpreadDirection: noop,
        setSpreadCoverMode: noop,
        setAutoPlayInterval: noop,
        setBackground: noop,
        setPageGap: noop,
        setFitMode: noop,
        setZoom: noop,
        resetDisplaySettings: noop,
        selectImage: noop,
        retryLoad: noop,
        setCover: noop,
        reportScrollDirection: noop,
      };
    }

    return {
      back: () => onBack(),
      goHome: () => onGoHome?.(),
      toggleTheme: () => onToggleTheme?.(),
      moveImage: (delta) => onMove(delta),
      moveAlbum: (delta) => onMoveAlbum(delta),
      deleteAlbum: () => onDeleteAlbum(album),
      deletePhoto: () => onDeleteCurrentPhoto(),
      editTags: () => onEditTags(album),
      enterImmersive: () => onImmersiveChange(true),
      exitImmersive: () => onImmersiveChange(false),
      toggleFavorite: () => onToggleFavorite(album),
      markCompleted: () => onMarkCompleted(),
      resetProgress: () => onResetProgress(),
      setReadingMode: (mode) => onReadingModeChange(mode === "continuous"),
      setPageLayout: (layout) => onSinglePageLayoutChange(layout),
      setSpreadDirection: (direction) => onDoublePageDirectionChange(direction),
      setSpreadCoverMode: (coverMode) => onDoublePageCoverModeChange(coverMode),
      setAutoPlayInterval: (interval) => onAutoPlayIntervalChange(interval),
      setBackground: (background) => onReaderBackgroundChange(background),
      setPageGap: (gap) => onPageGapChange(gap),
      setFitMode: (fitMode) => onSingleFitModeChange(fitMode),
      setZoom: (zoom) => onZoomChange(zoom),
      resetDisplaySettings: () => onResetDisplaySettings(),
      selectImage: (image) => onSelectImage(image),
      retryLoad: () => onRetryLoad(),
      setCover: () => {
        if (photo) onSetCover(album, photo);
      },
      reportScrollDirection: (direction) => onScrollDirectionChange(direction),
    };
  }, [
    album,
    onAutoPlayIntervalChange,
    onBack,
    onDeleteAlbum,
    onDeleteCurrentPhoto,
    onDoublePageCoverModeChange,
    onDoublePageDirectionChange,
    onEditTags,
    onGoHome,
    onImmersiveChange,
    onMarkCompleted,
    onMove,
    onMoveAlbum,
    onPageGapChange,
    onReaderBackgroundChange,
    onReadingModeChange,
    onResetDisplaySettings,
    onResetProgress,
    onRetryLoad,
    onScrollDirectionChange,
    onSelectImage,
    onSetCover,
    onSingleFitModeChange,
    onSinglePageLayoutChange,
    onToggleFavorite,
    onToggleTheme,
    onZoomChange,
    photo,
  ]);

  return useMemo(() => {
    if (!state) return createIdleController();
    return { state, actions };
  }, [actions, state]);
}
