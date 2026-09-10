export function lockLocalPlayback(element: HTMLVideoElement) {
  const pause = () => {
    if (!element.paused) element.pause();
  };
  element.addEventListener("play", pause);
  pause();
  return () => element.removeEventListener("play", pause);
}
