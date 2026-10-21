import { useEffect, useState, type MutableRefObject } from "react";

import { isVideoInPictureInPicture } from "./playerStageNotices";

/**
 * 跟踪本播放器的 <video> 是否正在浏览器画中画窗口里。
 *
 * 只在 enter/leave 事件上翻状态（不轮询）。`activeVideoId` 在播放器画面被卸载或
 * 不允许后台播放（多路播放、隐私模式、挂机、投屏）时传入 null，用来把状态复位。
 * 回首页 / 片库 / 探索仍会带着 id：原生小窗要继续播，状态也不能被误复位。
 * 否则重新回到播放器会拿着过期的 true 显示"正在画中画播放"。
 */
export function usePictureInPictureState(
  videoRef: MutableRefObject<HTMLVideoElement | null>,
  activeVideoId: string | null,
) {
  const [isPictureInPicture, setIsPictureInPicture] = useState(false);

  useEffect(() => {
    const element = videoRef.current;
    if (!element) {
      setIsPictureInPicture(false);
      return;
    }
    setIsPictureInPicture(isVideoInPictureInPicture(document, element));
    const handleEnter = () => setIsPictureInPicture(true);
    const handleLeave = () => setIsPictureInPicture(false);
    element.addEventListener("enterpictureinpicture", handleEnter);
    element.addEventListener("leavepictureinpicture", handleLeave);
    return () => {
      element.removeEventListener("enterpictureinpicture", handleEnter);
      element.removeEventListener("leavepictureinpicture", handleLeave);
    };
  }, [activeVideoId, videoRef]);

  return isPictureInPicture;
}
