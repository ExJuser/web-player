import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";

import { readAiTextStream } from "./aiStreamClient";
import type { AiSubtitleTab } from "./AiSubtitleDialog";
import type { LocalConfig } from "./mediaRootScanCache";
import {
  createViewedSubtitleText,
  parseSubtitleCues,
  selectRelevantSubtitleChunks,
} from "./subtitleUtils";
import { readSubtitleText } from "./subtitleMedia";
import type { SubtitleItem, VideoItem } from "./playerTypes";

type UseAiSubtitleControllerOptions = {
  currentVideo: VideoItem | null;
  getCurrentTime: () => number;
  localConfig: LocalConfig | null;
  selectedSubtitle: SubtitleItem | null;
  setAiMessage: Dispatch<SetStateAction<string>>;
  setAiTab: Dispatch<SetStateAction<AiSubtitleTab>>;
  setIsAiLoading: Dispatch<SetStateAction<boolean>>;
  setIsAiPanelOpen: Dispatch<SetStateAction<boolean>>;
  setSubtitleAnswer: Dispatch<SetStateAction<string>>;
  setSubtitleRecap: Dispatch<SetStateAction<string>>;
  setSubtitleSummary: Dispatch<SetStateAction<string>>;
  subtitleQuestion: string;
};

export function useAiSubtitleController({
  currentVideo,
  getCurrentTime,
  localConfig,
  selectedSubtitle,
  setAiMessage,
  setAiTab,
  setIsAiLoading,
  setIsAiPanelOpen,
  setSubtitleAnswer,
  setSubtitleRecap,
  setSubtitleSummary,
  subtitleQuestion,
}: UseAiSubtitleControllerOptions) {
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  /**
   * 起一轮 AI 生成：作废并中断上一轮。
   *
   * 同一个入口可能被按钮、命令面板与 AI 意图同时触发；两轮流同时往同一个 state 追加 delta
   * 会拼出一段前后不接的答案，而且旧流回来还会覆盖新结果（审计文档 T-2）。
   * 每轮只认自己的 runId，被顶掉/取消的那轮不再改任何 state，也不再把 loading 复位。
   */
  const beginRun = useCallback(() => {
    abortRef.current?.abort();
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const controller = new AbortController();
    abortRef.current = controller;
    return {
      signal: controller.signal,
      isCurrent: () => runIdRef.current === runId,
      finish: () => {
        if (runIdRef.current !== runId) return;
        abortRef.current = null;
        setIsAiLoading(false);
      },
    };
    // setIsAiLoading 是稳定的 setState，列在依赖里只为满足 lint 口径。
  }, [setIsAiLoading]);

  /** 取消当前 AI 生成；返回是否真的取消掉了（命令面板用它给 disabledReason）。 */
  const cancelAiGeneration = useCallback(() => {
    if (!abortRef.current) return false;
    abortRef.current.abort();
    abortRef.current = null;
    // 让那一轮的 isCurrent() 立刻为假：它的 catch/finally 都不能再改 state。
    runIdRef.current += 1;
    setIsAiLoading(false);
    setAiMessage("已取消 AI 生成。");
    return true;
  }, [setAiMessage, setIsAiLoading]);

  const loadSubtitleSummary = useCallback(async () => {
    if (!selectedSubtitle || !currentVideo) return;
    if (!localConfig?.ai.configured) {
      setAiMessage("未配置 DEEPSEEK_API_KEY。");
      return;
    }
    const run = beginRun();
    setAiTab("summary");
    setIsAiPanelOpen(true);
    setIsAiLoading(true);
    setAiMessage("正在生成字幕总结...");
    setSubtitleSummary("");
    try {
      const subtitleText = await readSubtitleText(selectedSubtitle);
      if (!run.isCurrent()) return;
      if (!subtitleText) throw new Error("当前字幕没有可分析的文本。");
      await readAiTextStream(
        "/api/ai/subtitles/summarize",
        {
          videoName: currentVideo.name,
          subtitleId: selectedSubtitle.id,
          subtitleText,
        },
        {
          onMessage: (text) => { if (run.isCurrent()) setAiMessage(text); },
          onResult: (text) => { if (run.isCurrent()) setSubtitleSummary(text); },
          onDelta: (text) => { if (run.isCurrent()) setSubtitleSummary((previous) => previous + text); },
        },
        run.signal,
      );
      if (run.isCurrent()) setAiMessage("");
    } catch (error) {
      // 取消/被新的一轮顶掉不是失败：不要把"已取消"写成错误。
      if (run.isCurrent() && !run.signal.aborted) {
        setAiMessage(error instanceof Error ? error.message : "生成字幕总结失败。");
      }
    } finally {
      run.finish();
    }
  }, [
    beginRun,
    currentVideo,
    localConfig,
    selectedSubtitle,
    setAiMessage,
    setAiTab,
    setIsAiLoading,
    setIsAiPanelOpen,
    setSubtitleSummary,
  ]);

  const askSubtitleQuestion = useCallback(async () => {
    if (!selectedSubtitle || !currentVideo) return;
    if (!localConfig?.ai.configured) {
      setAiMessage("未配置 DEEPSEEK_API_KEY。");
      return;
    }
    const question = subtitleQuestion.trim();
    if (!question) {
      setAiMessage("请输入问题。");
      return;
    }
    const run = beginRun();
    setAiTab("qa");
    setIsAiPanelOpen(true);
    setIsAiLoading(true);
    setAiMessage("正在根据字幕片段回答...");
    setSubtitleAnswer("");
    try {
      const currentTime = getCurrentTime();
      const subtitleText = await readSubtitleText(selectedSubtitle);
      if (!run.isCurrent()) return;
      const cues = parseSubtitleCues(subtitleText);
      if (!cues.length) throw new Error("当前字幕没有可检索的文本片段。");
      await readAiTextStream(
        "/api/ai/subtitles/ask",
        {
          videoName: currentVideo.name,
          question,
          chunks: selectRelevantSubtitleChunks(question, cues, currentTime),
        },
        {
          onMessage: (text) => { if (run.isCurrent()) setAiMessage(text); },
          onResult: (text) => { if (run.isCurrent()) setSubtitleAnswer(text); },
          onDelta: (text) => { if (run.isCurrent()) setSubtitleAnswer((previous) => previous + text); },
        },
        run.signal,
      );
      if (run.isCurrent()) setAiMessage("");
    } catch (error) {
      if (run.isCurrent() && !run.signal.aborted) {
        setAiMessage(error instanceof Error ? error.message : "字幕问答失败。");
      }
    } finally {
      run.finish();
    }
  }, [
    beginRun,
    currentVideo,
    getCurrentTime,
    localConfig,
    selectedSubtitle,
    setAiMessage,
    setAiTab,
    setIsAiLoading,
    setIsAiPanelOpen,
    setSubtitleAnswer,
    subtitleQuestion,
  ]);

  const loadProgressRecap = useCallback(async () => {
    if (!selectedSubtitle || !currentVideo) return;
    if (!localConfig?.ai.configured) {
      setAiMessage("未配置 DEEPSEEK_API_KEY。");
      return;
    }
    const run = beginRun();
    setAiTab("recap");
    setIsAiPanelOpen(true);
    setIsAiLoading(true);
    setAiMessage("正在生成进度回顾...");
    setSubtitleRecap("");
    try {
      const currentTime = getCurrentTime();
      const subtitleText = await readSubtitleText(selectedSubtitle);
      if (!run.isCurrent()) return;
      const cues = parseSubtitleCues(subtitleText);
      if (!cues.length) throw new Error("当前字幕没有可回顾的文本片段。");
      const viewedText = createViewedSubtitleText(cues, currentTime);
      if (!viewedText) throw new Error("当前时间前还没有可回顾的字幕内容。");
      await readAiTextStream(
        "/api/ai/subtitles/recap",
        {
          videoName: currentVideo.name,
          subtitleId: selectedSubtitle.id,
          currentTime,
          viewedText,
        },
        {
          onMessage: (text) => { if (run.isCurrent()) setAiMessage(text); },
          onResult: (text) => { if (run.isCurrent()) setSubtitleRecap(text); },
          onDelta: (text) => { if (run.isCurrent()) setSubtitleRecap((previous) => previous + text); },
        },
        run.signal,
      );
      if (run.isCurrent()) setAiMessage("");
    } catch (error) {
      if (run.isCurrent() && !run.signal.aborted) {
        setAiMessage(error instanceof Error ? error.message : "生成进度回顾失败。");
      }
    } finally {
      run.finish();
    }
  }, [
    beginRun,
    currentVideo,
    getCurrentTime,
    localConfig,
    selectedSubtitle,
    setAiMessage,
    setAiTab,
    setIsAiLoading,
    setIsAiPanelOpen,
    setSubtitleRecap,
  ]);

  return {
    askSubtitleQuestion,
    cancelAiGeneration,
    loadProgressRecap,
    loadSubtitleSummary,
  };
}
