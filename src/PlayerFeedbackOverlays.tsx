import { FastForward, Gauge, Rewind, Volume2, VolumeX } from "lucide-react";

import type { PlayerOverlayFeedback } from "./usePlayerFeedbackController";

type DoubleClickFeedback = {
  side: "left" | "center" | "right";
  text: string;
};

type PlayerFeedbackOverlaysProps = {
  doubleClickFeedback: DoubleClickFeedback | null;
  playerOverlayFeedback: PlayerOverlayFeedback | null;
};

export function PlayerFeedbackOverlays({ doubleClickFeedback, playerOverlayFeedback }: PlayerFeedbackOverlaysProps) {
  const feedback = playerOverlayFeedback?.text.trim() ?? "";
  const isVolumeFeedback = feedback.startsWith("音量 ");
  const isSpeedFeedback = feedback.startsWith("倍速 ");
  const isSeekFeedback = /^[+-]\d/.test(feedback);
  const feedbackValue = isVolumeFeedback || isSpeedFeedback
    ? feedback.slice(3)
    : isSeekFeedback
      ? `${feedback.slice(0, -1)} 秒`
      : feedback;
  const feedbackLabel = isVolumeFeedback ? "音量" : isSpeedFeedback ? "倍速播放" : isSeekFeedback ? (feedback.startsWith("+") ? "快进" : "快退") : "";
  const FeedbackIcon = isVolumeFeedback
    ? feedbackValue === "静音" || feedbackValue === "0%" ? VolumeX : Volume2
    : isSpeedFeedback
      ? Gauge
      : feedback.startsWith("+") ? FastForward : Rewind;

  return (
    <>
      {doubleClickFeedback ? (
        <div className={`double-click-feedback ${doubleClickFeedback.side}`} aria-live="polite">
          {doubleClickFeedback.text}
        </div>
      ) : null}

      {playerOverlayFeedback ? (
        <div key={playerOverlayFeedback.id} className={`player-overlay-feedback ${isVolumeFeedback ? "volume" : ""} ${isSpeedFeedback ? "speed" : ""} ${isSeekFeedback ? "seek" : ""}`} aria-live="polite">
          <FeedbackIcon className="player-overlay-feedback-icon" size={24} strokeWidth={2.2} />
          <span className="player-overlay-feedback-copy">
            {feedbackLabel ? <span className="player-overlay-feedback-label">{feedbackLabel}</span> : null}
            <strong className="player-overlay-feedback-value">{feedbackValue}</strong>
          </span>
        </div>
      ) : null}
    </>
  );
}
