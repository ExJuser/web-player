import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";

import type { PlaybackSegment } from "./playbackSegmentUtils";

type UsePlaybackSegmentControllerOptions = {
  segments: PlaybackSegment[];
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  setMessage: (message: string) => void;
  selectVideoRef: MutableRefObject<(videoId: string) => void>;
  videoId: string | null;
  videoRef: RefObject<HTMLVideoElement | null>;
};

export function usePlaybackSegmentController({
  segments,
  setCurrentTime,
  setIsPlaying,
  setMessage,
  selectVideoRef,
  videoId,
  videoRef,
}: UsePlaybackSegmentControllerOptions) {
  const activeSegmentIdRef = useRef<string | null>(null);
  const pendingSegmentIdRef = useRef<string | null>(null);
  const segmentsRef = useRef(segments);
  const suppressMediaEndedRef = useRef(false);
  const videoIdRef = useRef(videoId);
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const [completedSegmentIds, setCompletedSegmentIds] = useState<Set<string>>(() => new Set());

  segmentsRef.current = segments;
  videoIdRef.current = videoId;

  const clearPlayback = useCallback(() => {
    activeSegmentIdRef.current = null;
    pendingSegmentIdRef.current = null;
    suppressMediaEndedRef.current = false;
    setActiveSegmentId(null);
  }, []);

  const jumpToSegment = useCallback((segment: PlaybackSegment) => {
    suppressMediaEndedRef.current = false;
    activeSegmentIdRef.current = segment.id;
    setActiveSegmentId(segment.id);
    if (segment.videoId !== videoIdRef.current) {
      pendingSegmentIdRef.current = segment.id;
      selectVideoRef.current(segment.videoId);
      return true;
    }
    const element = videoRef.current;
    if (!element) return false;
    pendingSegmentIdRef.current = null;
    element.currentTime = segment.startTime;
    setCurrentTime(segment.startTime);
    void element.play().catch(() => {
      setIsPlaying(false);
      setMessage("片段已就绪，点击播放继续观看。");
    });
    return true;
  }, [selectVideoRef, setCurrentTime, setIsPlaying, setMessage, videoRef]);

  const startPlayback = useCallback((segmentId?: string) => {
    const nextSegment = segmentId
      ? segmentsRef.current.find((segment) => segment.id === segmentId)
      : segmentsRef.current[0];
    if (!nextSegment) {
      setMessage("当前筛选下没有可播放片段。");
      return false;
    }
    setCompletedSegmentIds(new Set());
    return jumpToSegment(nextSegment);
  }, [jumpToSegment, setMessage]);

  const stopPlayback = useCallback((message?: string) => {
    clearPlayback();
    if (message) setMessage(message);
  }, [clearPlayback, setMessage]);

  const completePlayback = useCallback((segment: PlaybackSegment) => {
    const element = videoRef.current;
    pendingSegmentIdRef.current = null;
    suppressMediaEndedRef.current = Boolean(element?.duration && segment.endTime >= element.duration - 0.1);
    activeSegmentIdRef.current = null;
    setActiveSegmentId(null);
    setCompletedSegmentIds((current) => new Set([...current, segment.id]));
    if (element) {
      element.pause();
      const finalTime = Math.min(segment.endTime, Number.isFinite(element.duration) ? element.duration : segment.endTime);
      element.currentTime = finalTime;
      setCurrentTime(finalTime);
    }
    setIsPlaying(false);
    setMessage(`片段播放完成，共 ${segmentsRef.current.length} 段。`);
  }, [setCurrentTime, setIsPlaying, setMessage, videoRef]);

  const playNext = useCallback(() => {
    const currentIndex = segmentsRef.current.findIndex((segment) => segment.id === activeSegmentIdRef.current);
    const nextSegment = segmentsRef.current[currentIndex + 1];
    if (nextSegment) jumpToSegment(nextSegment);
  }, [jumpToSegment]);

  const playPrevious = useCallback(() => {
    const currentIndex = segmentsRef.current.findIndex((segment) => segment.id === activeSegmentIdRef.current);
    const previousSegment = segmentsRef.current[currentIndex - 1];
    if (previousSegment) jumpToSegment(previousSegment);
  }, [jumpToSegment]);

  const advanceFromSegment = useCallback((currentSegment: PlaybackSegment) => {
    setCompletedSegmentIds((current) => new Set([...current, currentSegment.id]));
    const currentIndex = segmentsRef.current.findIndex((segment) => segment.id === currentSegment.id);
    const nextSegment = segmentsRef.current[currentIndex + 1];
    if (nextSegment) jumpToSegment(nextSegment);
    else completePlayback(currentSegment);
  }, [completePlayback, jumpToSegment]);

  const skipActiveSegment = useCallback(() => {
    const activeSegment = segmentsRef.current.find((segment) => segment.id === activeSegmentIdRef.current);
    if (activeSegment) advanceFromSegment(activeSegment);
  }, [advanceFromSegment]);

  const handleTimeUpdate = useCallback((currentTime: number, mediaVideoId: string) => {
    const currentIndex = segmentsRef.current.findIndex((segment) => segment.id === activeSegmentIdRef.current);
    if (currentIndex < 0) return false;
    const currentSegment = segmentsRef.current[currentIndex];
    if (currentSegment.videoId !== mediaVideoId) return true;
    if (currentTime < currentSegment.endTime - 0.08) return false;

    advanceFromSegment(currentSegment);
    return true;
  }, [advanceFromSegment]);

  const handleMediaEnded = useCallback((mediaVideoId: string) => {
    const activeSegment = segmentsRef.current.find((segment) => segment.id === activeSegmentIdRef.current);
    if (activeSegment) {
      if (activeSegment.videoId === mediaVideoId) advanceFromSegment(activeSegment);
      return true;
    }
    if (!suppressMediaEndedRef.current) return false;
    suppressMediaEndedRef.current = false;
    return true;
  }, [advanceFromSegment]);

  const handleMediaPlay = useCallback(() => {
    const activeSegment = segmentsRef.current.find((segment) => segment.id === activeSegmentIdRef.current);
    if (activeSegment?.videoId === videoIdRef.current) pendingSegmentIdRef.current = null;
    if (!activeSegmentIdRef.current) suppressMediaEndedRef.current = false;
  }, []);

  const getPendingStartTime = useCallback((targetVideoId: string) => {
    const pendingSegment = segmentsRef.current.find((segment) => segment.id === pendingSegmentIdRef.current);
    return pendingSegment?.videoId === targetVideoId ? pendingSegment.startTime : null;
  }, []);

  const handleExternalSeek = useCallback((time: number) => {
    const activeSegment = segmentsRef.current.find((segment) => segment.id === activeSegmentIdRef.current);
    if (!activeSegment || (time >= activeSegment.startTime - 0.1 && time <= activeSegment.endTime + 0.1)) return;
    stopPlayback("已退出片段连播，继续播放完整影片。");
  }, [stopPlayback]);

  useEffect(() => {
    const activeSegment = segmentsRef.current.find((segment) => segment.id === activeSegmentIdRef.current);
    if (!activeSegment || activeSegment.videoId === videoId) return;
    const pendingSegment = segmentsRef.current.find((segment) => segment.id === pendingSegmentIdRef.current);
    if (pendingSegment?.videoId === videoId) return;
    clearPlayback();
    setCompletedSegmentIds(new Set());
  }, [clearPlayback, videoId]);

  useEffect(() => {
    if (!activeSegmentId || segments.some((segment) => segment.id === activeSegmentId)) return;
    stopPlayback("片段列表已变化，已退出片段连播。");
  }, [activeSegmentId, segments, stopPlayback]);

  const activeSegmentIndex = segments.findIndex((segment) => segment.id === activeSegmentId);

  return {
    activeSegmentId,
    activeSegmentIndex,
    canPlayNext: activeSegmentIndex >= 0 && activeSegmentIndex < segments.length - 1,
    canPlayPrevious: activeSegmentIndex > 0,
    completedSegmentIds,
    getPendingStartTime,
    handleExternalSeek,
    handleMediaEnded,
    handleMediaPlay,
    handleTimeUpdate,
    isActive: activeSegmentIndex >= 0,
    playNext,
    playPrevious,
    skipActiveSegment,
    startPlayback,
    stopPlayback,
  };
}
