import { Moon, Sun } from "lucide-react";

/** 主题切换：标题与无障碍名保持同一份文案。 */
export function ThemeToggleButton({ theme, onToggleTheme }: { theme: "dark" | "light"; onToggleTheme: () => void }) {
  const label = theme === "dark" ? "切换到白天模式" : "切换到黑夜模式";
  return (
    <button className="icon-button theme-toggle" type="button" onClick={onToggleTheme} title={label} aria-label={label}>
      {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}
