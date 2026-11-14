import { ListTodo, Moon, Sun } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { BackgroundTasksCard, type BackgroundTasksCardProps } from "./BackgroundTasksCard";
import { countBackgroundTasks } from "./backgroundTasksSummary";

/**
 * 后台任务入口：按钮（带计数）+ 悬停/点击浮层。
 *
 * 播放器顶栏与刷片器械轨共用这一份实现——任务行数和"什么时候显示"的口径只走
 * `backgroundTasksSummary`，入口不在两处各写一份（否则会出现"入口显示 0、点开有一行"）。
 * 浮层是绝对定位，挂在最近的定位祖先上，所以调用方的容器要给 `position: relative`。
 */
export function BackgroundTasksEntry({ backgroundTasks }: { backgroundTasks: BackgroundTasksCardProps }) {
  const [isOpen, setIsOpen] = useState(false);
  const entryRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // 顶栏与刷片器械轨会同时挂载（刷片视图只是把顶栏藏起来），面板 id 必须逐实例唯一。
  const panelId = useId();
  const taskCount = countBackgroundTasks(backgroundTasks);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!entryRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isOpen]);

  return (
    <div
      className="background-tasks-entry"
      ref={entryRef}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setIsOpen(true); }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && !entryRef.current?.contains(document.activeElement)) setIsOpen(false);
      }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setIsOpen(false); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        setIsOpen(false);
        buttonRef.current?.focus();
      }}
    >
      <button ref={buttonRef} className="secondary-button background-tasks-entry-button" type="button" aria-expanded={isOpen} aria-controls={panelId} onClick={() => setIsOpen((open) => !open)}>
        <ListTodo size={16} />
        {/* 标签与计数分开：窄屏的刷片器械轨只留「（N）」，计数不能在压缩时被一起藏掉。 */}
        <span className="background-tasks-entry-text">
          <span className="background-tasks-entry-label">后台任务</span>
          {taskCount ? <span className="background-tasks-entry-count">（{taskCount}）</span> : null}
        </span>
      </button>
      <div id={panelId} className="background-tasks-panel" hidden={!isOpen}>
        <BackgroundTasksCard
          {...backgroundTasks}
          onOpenCast={() => { setIsOpen(false); backgroundTasks.onOpenCast(); }}
          onOpenPictureInPicturePlayer={() => { setIsOpen(false); backgroundTasks.onOpenPictureInPicturePlayer(); }}
          onOpenDuplicateDetection={() => { setIsOpen(false); backgroundTasks.onOpenDuplicateDetection(); }}
          onOpenRecommendationAnalysis={() => { setIsOpen(false); backgroundTasks.onOpenRecommendationAnalysis(); }}
          onOpenTask={(taskId) => { setIsOpen(false); backgroundTasks.onOpenTask(taskId); }}
          onCancelTask={(taskId) => { setIsOpen(false); backgroundTasks.onCancelTask(taskId); }}
          onDismissTask={(taskId) => { setIsOpen(false); backgroundTasks.onDismissTask(taskId); }}
          onMoveTaskToFront={(taskId) => { backgroundTasks.onMoveTaskToFront(taskId); }}
        />
      </div>
    </div>
  );
}

/** 主题切换：顶栏与刷片器械轨共用，标题与无障碍名保持同一份文案。 */
export function ThemeToggleButton({ theme, onToggleTheme }: { theme: "dark" | "light"; onToggleTheme: () => void }) {
  const label = theme === "dark" ? "切换到白天模式" : "切换到黑夜模式";
  return (
    <button className="icon-button theme-toggle" type="button" onClick={onToggleTheme} title={label} aria-label={label}>
      {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}
