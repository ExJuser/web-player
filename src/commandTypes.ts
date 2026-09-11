/** 全局命令面板的动作总线与自然语言意图类型。 */

export type AppCommandInputKind = "none" | "seconds" | "text";

export type CommandPayload = {
  /** 仅当命令声明 input: "seconds" 时由 AI 意图层填入 */
  seconds?: number;
  /** 仅当命令声明 input: "text" 时由 AI 意图层填入 */
  text?: string;
};

export type AppCommand = {
  id: string;
  /** 面板中展示的中文标题，也是拼音检索的主文本 */
  title: string;
  group: string;
  /** 别名、英文名、缩写等额外检索文本 */
  keywords?: string[];
  input?: AppCommandInputKind;
  /** 右侧提示：当前值或影响范围 */
  hint?: string;
  /** 有值时命令不可执行，并在面板中显示原因 */
  disabledReason?: string;
  run: (payload?: CommandPayload) => void | Promise<void>;
};

/** 发送给本地 AI 代理的候选命令（只传模型需要的最小字段）。 */
export type CommandIntentCandidate = Pick<AppCommand, "id" | "title" | "group" | "keywords" | "input">;

export type CommandIntentContext = {
  view?: string;
  mediaMode?: string;
  videoTitle?: string;
  isFavorite?: boolean;
  tags?: string[];
};

export type CommandIntent = {
  commandId: string | null;
  reason: string;
  seconds?: number;
  text?: string;
};

export function createCommandIntentCandidates(commands: AppCommand[]): CommandIntentCandidate[] {
  return commands
    .filter((command) => !command.disabledReason)
    .map(({ id, title, group, keywords, input }) => ({ id, title, group, keywords, input }));
}
