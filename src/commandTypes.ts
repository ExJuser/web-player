/** 全局命令面板的动作总线类型。 */

export type AppCommand = {
  id: string;
  /** 面板中展示的中文标题，也是拼音检索的主文本 */
  title: string;
  group: string;
  /** 别名、英文名、缩写等额外检索文本 */
  keywords?: string[];
  /** 右侧提示：当前值或影响范围 */
  hint?: string;
  /** 有值时命令不可执行，并在面板中显示原因 */
  disabledReason?: string;
  run: () => void | Promise<void>;
};
