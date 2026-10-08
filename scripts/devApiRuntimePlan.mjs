/**
 * dev server「API 运行时热加载」的纯判定口径。
 *
 * 背景：`vite.config.ts` 曾经静态 import `server/playerDataApiPlugin.mjs`，于是整张
 * `server/**` + `shared/**` + `src/*Core.mjs` 依赖图都成了 vite 的 **config 依赖**。
 * 改其中任何一个文件，vite 都会 `restartServer()`：关掉 websocket → 客户端
 * `vite:ws:disconnect` → 轮询到服务恢复后 `location.reload()`；同时旧实例的影片处理任务、
 * ffmpeg/lada 子进程被一起收掉。表现就是"改一行就整页刷新，agent 干活时整个项目不可用"。
 *
 * 现在这些文件不再触发 vite 重启，改由 dev server 自己**在同一个进程里换一份 API 运行时**：
 * 不关 http server、不断 websocket、不刷新页面。这里只做纯判定：
 * - 哪些 config 依赖要摘掉（= 原来的重启触发器）与哪些要留给 vite（= 热加载器自身的壳）；
 * - 哪些文件变更要触发热加载、哪些模块换代码时要重新求值；
 * - 现在能不能安全地换运行时（正在跑的影片处理任务 / 库外清理删除）。
 *
 * 定时器与模块装载在 `devApiRuntimeReload.mjs`，vite 胶水在 `devApiRuntimePlugin.mjs`。
 */

/** 变更合并窗口：一次保存多个文件只热加载一次，不让连续保存叠成一串热加载。 */
export const apiRuntimeReloadDebounceMs = 300;

/** 被长任务挡住时的重试间隔：任务结束（完成/失败/取消）后自动补上这次热加载。 */
export const apiRuntimeBlockedRetryMs = 2000;

/** 服务端运行时所在的目录（相对项目根）：这些目录里的文件都属于运行时依赖图。 */
export const apiRuntimeModuleDirectories = ["server", "shared"];

/** 另一类运行时模块：`src/` 下被服务端 import 的纯逻辑内核（前后端共用，只有一个实现）。 */
export const apiRuntimeSourceDirectory = "src";

/**
 * 路径归一：分隔符统一成 `/`、去掉尾部斜杠。
 * Windows 盘符路径大小写不敏感，比较前统一小写；其它平台保持原样，
 * 免得把 `src/Server/` 和 `src/server/` 当成同一个目录。
 */
export function normalizeComparablePath(filePath) {
  const normalized = String(filePath ?? "").replace(/\\/gu, "/").replace(/\/+$/u, "");
  return /^[a-z]:\//iu.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function isPathInsideDirectory(directoryPath, targetPath) {
  const directory = normalizeComparablePath(directoryPath);
  const target = normalizeComparablePath(targetPath);
  if (!directory || !target) return false;
  return target === directory || target.startsWith(`${directory}/`);
}

/**
 * 把 config 依赖分成两拨：
 * - `watchedPrefixes` / `watchedFiles`：运行时模块，改了就热加载（原来的重启触发器）；
 * - `keptConfigDependencies`：热加载器自己的壳（`scripts/` 下的插件与判定模块），
 *   改这些仍然交给 vite 整机重启——壳的自举改动没法自己热加载自己。
 */
export function createApiRuntimeReloadPlan({ projectRoot = "", configFileDependencies = [] } = {}) {
  const root = normalizeComparablePath(projectRoot);
  const watchedPrefixes = apiRuntimeModuleDirectories.map((name) => `${root}/${name}`);
  const sourceDirectory = `${root}/${apiRuntimeSourceDirectory}`;
  const dependencies = (Array.isArray(configFileDependencies) ? configFileDependencies : [])
    .map((entry) => String(entry ?? ""))
    .filter(Boolean);
  // `src/` 不能整目录监听：那里绝大多数是前端文件，改一个组件不该把服务端运行时换掉
  // （换掉就会收掉正在跑的任务）。只有真的进了服务端依赖图的那些内核才算运行时模块。
  const watchedFiles = dependencies
    .filter((entry) => isPathInsideDirectory(sourceDirectory, entry))
    .filter((entry) => /\.(mjs|mts|json)$/iu.test(entry));
  return {
    projectRoot: root,
    watchedPrefixes,
    watchedFiles,
    sourceDirectory,
    configFileDependencies: dependencies,
  };
}

/** 变更这个文件要不要触发热加载。 */
export function isApiRuntimeWatchedPath(plan, filePath) {
  if (!plan || !filePath) return false;
  if (plan.watchedPrefixes.some((prefix) => isPathInsideDirectory(prefix, filePath))) return true;
  const comparable = normalizeComparablePath(filePath);
  return plan.watchedFiles.some((entry) => normalizeComparablePath(entry) === comparable);
}

/**
 * 换运行时的时候，这个模块要不要重新求值。
 *
 * 比"要不要触发热加载"宽一档：`src/` 下的 `.mjs` 内核一律换代次，否则**新加进服务端依赖图**
 * 的内核会一直用上一代（甚至更早）的缓存副本，改了代码却看不出变化——这种"静默旧代码"
 * 比多热加载一次难查得多。
 */
export function isApiRuntimeReloadableModulePath(plan, filePath) {
  if (!plan || !filePath) return false;
  if (isApiRuntimeWatchedPath(plan, filePath)) return true;
  if (!isPathInsideDirectory(plan.sourceDirectory, filePath)) return false;
  return /\.(mjs|mts|json)$/iu.test(String(filePath));
}

/** 按上面的口径把 config 依赖分区，给 vite 胶水直接用。 */
export function planApiRuntimeConfigDependencies({ projectRoot = "", configFileDependencies = [] } = {}) {
  const plan = createApiRuntimeReloadPlan({ projectRoot, configFileDependencies });
  const kept = [];
  const excluded = [];
  for (const entry of plan.configFileDependencies) {
    (isApiRuntimeWatchedPath(plan, entry) ? excluded : kept).push(entry);
  }
  return { ...plan, keptConfigDependencies: kept, excludedConfigDependencies: excluded };
}

/**
 * 现在能不能换运行时。事实由当前这一代运行时给（`describeDevRuntimeWork`），判定只在这里做一份。
 *
 * 口径只看**会真的丢东西**的两件事，不做"有任务记录就排队"这种过粗的判断：
 * - 影片处理任务（马赛克修复 / 剪辑拼接 / 高能识别）正在跑或正在取消：换运行时就是 abort 它，
 *   几小时的 lada-cli / ffmpeg 白跑，所以排队等它结束；
 *   由别的进程执行的任务（`externalOwner`）不算：它不归本进程，换运行时会按外部任务恢复，
 *   把它算成阻塞只会让热加载永远等一个本进程管不着的任务。
 * - 库外清理的删除协程正在跑：它删的是真文件，不可逆，绝不能半路被换掉。
 *   暂停态（`paused`）不算——那时它一个文件都不在删。
 *
 * 投屏不算阻塞（挂机会话可能连着几小时，阻塞等于 agent 的改动永远不生效），但会在 `notes`
 * 里说清"这次热加载会断开电视"，让日志里有痕迹可查。
 */
export function describeApiRuntimeBlockers({ mediaProcessingTasks = [], cleanupStatus = "idle", castSessions = 0 } = {}) {
  const reasons = [];
  const runningTasks = (Array.isArray(mediaProcessingTasks) ? mediaProcessingTasks : []).filter(
    (task) => !task?.externalOwner && (task?.state === "running" || task?.state === "cancelling"),
  );
  if (runningTasks.length) {
    const described = runningTasks.map((task) => {
      const name = String(task?.videoName || task?.kind || "未命名影片");
      const progress = Math.max(0, Math.min(100, Math.round(Number(task?.progress) || 0)));
      return `${name}（${progress}%）`;
    });
    reasons.push(`影片处理任务运行中：${described.join("、")}`);
  }
  if (cleanupStatus === "running") reasons.push("库外清理正在删除文件");
  const notes = [];
  const sessions = Math.max(0, Math.round(Number(castSessions) || 0));
  if (sessions) notes.push(`有 ${sessions} 个投屏会话，换运行时会断开电视播放`);
  return { blocking: reasons.length > 0, reasons, notes };
}

/** 日志里怎么称呼这批变更文件：相对项目根、最多几个。 */
export function summarizeApiRuntimeFiles(files = [], { projectRoot = "", limit = 3 } = {}) {
  const root = normalizeComparablePath(projectRoot);
  const list = [...new Set((Array.isArray(files) ? files : []).map((file) => String(file ?? "")).filter(Boolean))];
  const shown = list.slice(0, limit).map((file) => {
    const comparable = normalizeComparablePath(file);
    return comparable.startsWith(`${root}/`) ? file.slice(root.length + 1).replace(/\\/gu, "/") : file;
  });
  if (!shown.length) return "（没有可识别的文件）";
  return list.length > limit ? `${shown.join("、")} 等 ${list.length} 个文件` : shown.join("、");
}
