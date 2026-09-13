import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import type { VideoItem } from "./playerTypes";

type WebkitFullscreenDocument = Document & {
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenElement?: Element | null;
};

type WebkitFullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type WebkitFullscreenVideo = HTMLVideoElement & {
  webkitDisplayingFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
};

type UsePlayerToolActionsOptions = {
  currentVideo: VideoItem | null;
  fullscreenRef: MutableRefObject<HTMLElement | null>;
  setMessage: (message: string) => void;
  setVideoRotation: Dispatch<SetStateAction<number>>;
  /** 当前画面旋转角度（0/90/180/270），用来在提示里报出这次转到了多少度。 */
  videoRotation: number;
  videoRef: MutableRefObject<HTMLVideoElement | null>;
};

export function usePlayerToolActions({
  currentVideo,
  fullscreenRef,
  setMessage,
  setVideoRotation,
  videoRotation,
  videoRef,
}: UsePlayerToolActionsOptions) {
  const toggleFullscreen = useCallback(async () => {
    const player = fullscreenRef.current as WebkitFullscreenElement | null;
    const video = videoRef.current as WebkitFullscreenVideo | null;
    if (!player || !currentVideo) return;

    const fullscreenDocument = document as WebkitFullscreenDocument;
    try {
      if (document.fullscreenElement || fullscreenDocument.webkitFullscreenElement) {
        const exitFullscreen = document.exitFullscreen?.bind(document)
          ?? fullscreenDocument.webkitExitFullscreen?.bind(fullscreenDocument);
        await exitFullscreen?.();
        return;
      }

      if (video?.webkitDisplayingFullscreen && video.webkitExitFullscreen) {
        video.webkitExitFullscreen();
        return;
      }

      const requestFullscreen = player.requestFullscreen?.bind(player)
        ?? player.webkitRequestFullscreen?.bind(player);
      if (requestFullscreen) {
        try {
          await requestFullscreen();
          return;
        } catch (error) {
          if (!video?.webkitEnterFullscreen) throw error;
        }
      }

      if (video?.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
        return;
      }

      setMessage("当前浏览器不支持全屏播放");
    } catch {
      setMessage("无法进入全屏模式");
    }
  }, [currentVideo, fullscreenRef, setMessage, videoRef]);

  const togglePictureInPicture = useCallback(async () => {
    const element = videoRef.current;
    if (!element || !document.pictureInPictureEnabled) {
      setMessage("当前浏览器不支持画中画");
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await element.requestPictureInPicture();
      }
    } catch {
      // 退出失败时小窗还在，提示不能再说"无法进入"：后台任务行的"退出画中画"也走这条。
      setMessage(document.pictureInPictureElement ? "无法退出画中画模式" : "无法进入画中画模式");
    }
  }, [setMessage, videoRef]);

  const rotateVideoClockwise = useCallback(() => {
    if (!currentVideo) return;
    // 旋转是"按一下换一个朝向"的离散动作：画面转 90° 不容易一眼看出转到了哪一档，报个数字。
    const nextRotation = (videoRotation + 90) % 360;
    setVideoRotation(nextRotation);
    setMessage(`画面已旋转 ${nextRotation}°`);
  }, [currentVideo, setMessage, setVideoRotation, videoRotation]);

  return {
    rotateVideoClockwise,
    toggleFullscreen,
    togglePictureInPicture,
  };
}
