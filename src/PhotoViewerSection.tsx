import { PhotoContinuousReader } from "./PhotoContinuousReader";
import { PhotoReaderToolbar } from "./PhotoReaderToolbar";
import { PhotoViewerFilmstrip } from "./PhotoViewerFilmstrip";
import { PhotoViewerStage } from "./PhotoViewerStage";
import { useImmersiveControls } from "./useImmersiveControls";
import type { PhotoAlbumImage } from "./playerTypes";
import type { PhotoReaderController } from "./usePhotoReaderController";

/**
 * 阅读器的骨架：一坨 controller + 两样纯数据。
 *
 * 以前这里收 41 个 prop、再往 `PhotoViewerHeader` 转 28 个。
 * 现在动作与状态都在 controller 里，Section 只负责摆位置：
 * 顶栏 / 舞台 / 胶片条 / 沉浸浮层。
 *
 * `PhotoViewerStage`、`PhotoContinuousReader`、`PhotoViewerFilmstrip` 的签名没动——
 * 连续阅读靠 `memo(PhotoContinuousPage)` 挡重渲染，别把 controller 渗进去。
 */
export type PhotoViewerSectionProps = {
  controller: PhotoReaderController;
  thumbnails: PhotoAlbumImage[];
  getImageUrl: (image: PhotoAlbumImage) => string;
};

export function PhotoViewerSection({ controller, thumbnails, getImageUrl }: PhotoViewerSectionProps) {
  const { state, actions } = controller;
  const immersive = useImmersiveControls(state.isImmersive);

  return (
    <section
      aria-label={`阅读 ${state.album.title}`}
      className={`photo-viewer reader-background-${state.background} page-gap-${state.pageGap} ${state.isImmersive ? "immersive" : ""} ${immersive.areControlsVisible ? "immersive-controls-visible" : ""}`}
      onFocusCapture={immersive.reveal}
      onPointerMove={immersive.handlePointerMove}
      onPointerUp={immersive.handlePointerUp}
    >
      {state.isImmersive ? null : (
        <PhotoReaderToolbar actions={actions} state={state} variant="bar" />
      )}
      {state.mode === "continuous" ? (
        <PhotoContinuousReader
          album={state.album}
          currentIndex={state.index}
          failedImageIds={state.failedImageIds}
          getImageUrl={getImageUrl}
          key={state.album.id}
          onCurrentImageChange={actions.selectImage}
          onScrollDirectionChange={actions.reportScrollDirection}
          onZoomChange={actions.setZoom}
          zoom={state.zoom}
        />
      ) : (
        <PhotoViewerStage
          currentIndex={state.index}
          currentPhoto={state.photo}
          currentPhotoLoadFailed={state.photoLoadFailed}
          currentPhotoUrl={state.photoUrl}
          fitMode={state.fitMode}
          imageCount={state.album.images.length}
          onFitModeChange={actions.setFitMode}
          onMove={actions.moveImage}
          onRetryLoad={actions.retryLoad}
          onZoomChange={actions.setZoom}
          zoom={state.zoom}
        />
      )}
      {state.isImmersive ? (
        <>
          <div className="photo-immersive-edge top" onPointerEnter={immersive.reveal} />
          <div className="photo-immersive-edge bottom" onPointerEnter={immersive.reveal} />
          <PhotoReaderToolbar
            actions={actions}
            isSettingsOpen={immersive.isSettingsOpen}
            onPointerMove={immersive.reveal}
            onSettingsOpenChange={immersive.setIsSettingsOpen}
            state={state}
            variant="floating"
          />
          <div className="photo-immersive-filmstrip" onPointerMove={immersive.reveal}>
            <PhotoViewerFilmstrip
              currentIndex={state.index}
              currentPhotoName={state.photo?.name ?? state.album.title}
              getImageUrl={getImageUrl}
              imageCount={state.album.imageCount}
              onSelectImage={actions.selectImage}
              thumbnails={thumbnails}
            />
          </div>
        </>
      ) : state.mode === "continuous" ? null : (
        <PhotoViewerFilmstrip
          currentIndex={state.index}
          currentPhotoName={state.photo?.name ?? state.album.title}
          getImageUrl={getImageUrl}
          imageCount={state.album.imageCount}
          onSelectImage={actions.selectImage}
          thumbnails={thumbnails}
        />
      )}
    </section>
  );
}
