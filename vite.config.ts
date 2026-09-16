import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { playerDataApiPlugin } from "./server/playerDataApiPlugin.mjs";

// 编辑器/工具在源码目录里做原子保存时会生成 `.文件名.<pid>.<uuid>.tmpdir/` 临时目录。
// 这类目录写完即删，Windows 上 fs.watch 竞争到已被删除或仍被占用的临时文件就会抛
// EBUSY，而 FSWatcher 的 error 事件无人接管，整个 dev server 直接崩掉。
// 模式里同时带上目录本身和目录内部（`{,/**}`）：EBUSY 就是发生在监听目录/文件那一刻。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    server: {
      watch: {
        ignored: [
          "**/.git/**",
          "**/.local-web-player-data/**",
          "**/.npm-cache/**",
          "**/.superpowers/**",
          "**/.worktrees/**",
          "**/dist/**",
          "**/*.tmpdir{,/**}",
        ],
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/react") || id.includes("node_modules/react-dom")) {
              return "vendor-react";
            }
            if (id.includes("node_modules/lucide-react")) {
              return "vendor-icons";
            }
            if (id.includes("node_modules/opencc-js")) {
              return "vendor-opencc";
            }
          },
        },
      },
    },
    plugins: [react(), playerDataApiPlugin({ projectRoot: __dirname, env })],
  };
});
