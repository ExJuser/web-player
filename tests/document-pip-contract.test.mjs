import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const appSource = fs.readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const controllerSource = fs.readFileSync(new URL("../src/documentPipController.ts", import.meta.url), "utf8");
const controllerHookSource = fs.readFileSync(new URL("../src/useDocumentPictureInPicture.ts", import.meta.url), "utf8");
const mainSource = fs.readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
const stylesEntrySource = fs.readFileSync(new URL("../src/styles/index.css", import.meta.url), "utf8");
const pipStylesSource = fs.readFileSync(new URL("../src/styles/features/document-pip.css", import.meta.url), "utf8");
const playerVideoElementSource = fs.readFileSync(new URL("../src/PlayerVideoElement.tsx", import.meta.url), "utf8");
const playerStageSource = fs.readFileSync(new URL("../src/PlayerStage.tsx", import.meta.url), "utf8");

test("App 把画中画入口接到定制小窗，并保留原生回退", () => {
  assert.match(appSource, /useDocumentPictureInPicture\(\{/);
  // 回退链：定制小窗不可用时必须还能要求浏览器原生画中画。
  assert.match(appSource, /requestNativePictureInPicture: \(\) => \{ void toggleNativePictureInPicture\(\); \}/);
  // 曾经踩过的坑：hook 挂上了、页面入口却还直连原生画中画，表现和改造前一样。
  // 所有界面入口必须走这一层包装，包装内部必须调 hook 的 toggle（而不是 usePlayerToolActions 的同名函数）。
  assert.match(
    appSource,
    /const togglePictureInPicture = useCallback\(\(\) => \{\s*documentPictureInPicture\.toggle\(\);\s*\}, \[documentPictureInPicture\]\);/,
  );
  assert.match(appSource, /togglePictureInPicture: toggleNativePictureInPicture,/);
  // 定制小窗不是 document.pictureInPictureElement，提示卡与后台任务行要按两者之或来判断。
  assert.match(appSource, /isPictureInPicture = isNativePictureInPicture \|\| documentPictureInPicture\.isWindowOpen/);
  assert.match(appSource, /isDocumentPictureInPicture=\{isDocumentPictureInPictureOpen\}/);
});

test("画面被搬走后主窗口仍能找到当前元素", () => {
  // 画面搬进小窗后就不在主窗口的 document 里了，暂停/跳转/进度落库都要走这条兜底。
  assert.match(appSource, /const activeVideoElement = useCallback\(\s*\(\) => detachedPipVideoRef\.current \?\? videoRef\.current/);
  assert.match(appSource, /const element = activeVideoElement\(\);\s*if \(!element \|\| !currentVideo\) return;\s*if \(element\.paused\)/);
  // 小窗打开期间拍不到 React 的 onTimeUpdate：必须把元素的原生事件接回同一段处理。
  assert.match(appSource, /element\.addEventListener\("timeupdate", forwardTimeUpdate\)/);
  assert.match(appSource, /element\.removeEventListener\("timeupdate", forwardTimeUpdate\)/);
  assert.match(appSource, /const handleMediaTimeUpdate = \(element: HTMLVideoElement \| null\) => \{/);
});

test("定制小窗控制器搬运同一个 video 元素，并保证收尾只有一次", () => {
  assert.match(controllerSource, /import documentPipStyles from "\.\/styles\/features\/document-pip\.css\?raw";/);
  // 搬运同一个元素：新建第二个 video 会把媒体重新拉一遍，服务端要读两遍。
  assert.doesNotMatch(controllerSource, /createElement\("video"\)/);
  assert.match(controllerSource, /media\.prepend\(video\)/);
  assert.match(controllerSource, /const homeParent = video\.parentElement;/);
  assert.match(controllerSource, /parent\.append\(element\)/);
  // pagehide 与主动关窗都会走到收尾，重复执行会把画面搬来搬去。
  assert.match(controllerSource, /const finalize = \(reason: "manual" \| "unmounted"\) => \{\s*if \(finalized\) return;/);
  assert.match(controllerSource, /pipWindow\.addEventListener\("pagehide", \(\) => finalize\("manual"\)\)/);
  // 小窗 document 是空的：样式表要整份搬过去，token 与 .video-element 规则才会在那边生效。
  assert.match(controllerSource, /copyDocumentStyles\(targetDocument\)/);
});

test("调用 requestWindow 时保留宿主对象，不解构成独立函数", () => {
  // `documentPictureInPicture.requestWindow` 是接口方法，`const requestWindow = host.documentPictureInPicture.requestWindow`
  // 之后再调用会丢 `this`，浏览器报 Illegal invocation，按钮点击表现为完全没反应。
  assert.doesNotMatch(controllerSource, /(?:const|let|var)\s+\w*requestWindow\w*\s*=\s*[^;\n]*documentPictureInPicture/);
  assert.match(controllerSource, /const api = host\.documentPictureInPicture;/);
  assert.match(controllerSource, /await api\.requestWindow\(\{/);
});

test("小窗打开失败不被静默吞掉", () => {
  // 失败会回退原生画中画，但异常原因要留在控制台，否则再次出现同类故障仍然只能靠猜。
  assert.match(controllerHookSource, /console\.warn\("定制画中画小窗打开失败，将回退原生画中画", error\)/);
});

test("小窗画面复用主窗口已有规则，不重复定义容器查询上下文", () => {
  // `.video-element.manual-rotated.sideways` 依赖 `container-type: size` 的祖先；
  // 小窗里没有 .player-viewport，再引用 cqw/cqh 只会得到 0 尺寸。
  assert.doesNotMatch(pipStylesSource, /cqw|cqh|container-type/);
  assert.match(pipStylesSource, /\.document-pip-media > \.video-element \{/);
  // 搬运过来的元素保留主窗口类名，所以这条规则必须能压过它的 flex: 1。
  assert.match(pipStylesSource, /\.document-pip-media > \.video-element \{[\s\S]*align-self: stretch;/);
});

test("画中画小窗样式随样式入口加载，且没有额外塞进 main.tsx", () => {
  assert.match(stylesEntrySource, /@import "\.\/features\/document-pip\.css";/);
  // 小窗 document 没有主窗口的全局重置：body 默认 8px 外边距会把画面挤出可视区。
  assert.match(pipStylesSource, /\.document-pip-body \{\s*margin: 0;/);
  // 样式契约要求 main.tsx 只允许一个 CSS import，PiP 样式必须走 styles/index.css。
  const mainCssImports = [...mainSource.matchAll(/import\s+["'][^"']+\.css["'];/g)];
  assert.equal(mainCssImports.length, 1);
});

test("小窗搬走画面期间 <video> 仍留在 React 树里，不换成占位节点", () => {
  // 踩过的坑：画中画期间把 `<video>` 换成占位 div，React 卸载这个 fiber 时会对一个
  // 已经在小窗 document 里的节点调 removeChild → 提交阶段 NotFoundError → 没有错误边界
  // 就整棵树一起卸载，收尾又把画面还到已经不存在的原容器（只能落到 document.body），
  // 用户看到的是"点了画中画没弹出小窗，整页只剩一个影片画面"。
  assert.doesNotMatch(playerVideoElementSource, /pip-video-host/);
  assert.doesNotMatch(playerVideoElementSource, /isDocumentPictureInPicture/);
  // 画面在小窗里时也必须继续渲染这个元素：`currentVideo` 被清空那一刻若把它摘掉，
  // 同样会去删一个在小窗里的节点，所以画中画状态要和"有当前影片"一起判定。
  assert.match(playerStageSource, /hasCurrentVideo \|\| isDocumentPictureInPicture \? \(/);
  // 多路播放会整块卸载 PlayerStage，必须先同步收掉小窗、把画面还给主窗口，再停画面并落库
  // （顺序反了会把"已经停掉的播放"当成还在播放，续上服务端的播放心跳）。
  assert.match(
    appSource,
    /closeDocumentPictureInPictureRef\.current\(\);[\s\S]{0,400}?videoRef\.current\?\.pause\(\);[\s\S]{0,200}?persistCurrentProgress\(\);/,
  );
  // 关小窗要真的停下来：画面是同一块元素、中途没离开过 document，不能指望浏览器自动暂停。
  assert.match(appSource, /onPause: \(\) => \{\s*activeVideoElement\(\)\?\.pause\(\);\s*handlePause\(\);\s*\},/);
});

test("MediaSession 补齐浏览器侧的画中画动作", () => {
  assert.match(appSource, /useMediaSession\(\{/);
  const mediaSessionSource = fs.readFileSync(new URL("../src/useMediaSession.ts", import.meta.url), "utf8");
  // 浏览器自己把画面收进小窗时不会走页面按钮，只能靠这个动作拿到通知。
  assert.match(mediaSessionSource, /\["enterpictureinpicture", onEnterPictureInPicture\]/);
});

test("控制器状态与宿主窗口消失时会复位，避免留下过期状态", () => {
  // 窗口是在"打开之后"才被关掉的，只在打开那一刻查一次等于没查：小窗开着期间要持续复查。
  assert.match(controllerHookSource, /if \(!isWindowOpen\) return;/);
  assert.match(
    controllerHookSource,
    /const teardownIfWindowGone = \(\) => \{\s*if \(host\.documentPictureInPicture\?\.window\) return;/,
  );
  assert.match(controllerHookSource, /window\.setInterval\(teardownIfWindowGone, documentWindowWatchIntervalMilliseconds\)/);
  assert.match(controllerHookSource, /window\.clearInterval\(timer\)/);
  // 复位不能只是把控制器丢掉：画面那会儿还在小窗的 document 里，丢掉引用就没人把它还给
  // 主窗口，播放器这侧永远没有画面、点播放也恢复不了。
  // 最小化状态也要在收尾时一起复位，否则窗口没了还留着"已最小化"。
  assert.match(
    controllerHookSource,
    /controllerRef\.current = null;\s*isOpeningRef\.current = false;\s*setIsWindowOpen\(false\);\s*setIsMinimized\(false\);\s*controller\?\.teardown\(\);/,
  );
  assert.match(controllerHookSource, /if \(resolvePictureInPictureWindowMode\(window\) !== "document"\) return false;/);
});

test("小窗关掉后必须拆掉挂在画面元素上的监听器", () => {
  // 这块 <video> 关窗后会被还给主窗口继续用，不是"跟小窗一起消失"的东西：监听器留着就是
  // 第二份点击/播放处理，和主窗口的 React onClick 叠成"一次点击 toggle 两次"——
  // 表现正是"退出画中画、回到播放器后点画面无法恢复播放"，而且每开关一次小窗就多叠一层。
  assert.match(controllerSource, /const listenVideo = \(type: string, handler: EventListener\) => \{/);
  assert.match(controllerSource, /const releaseVideoListeners = \(\) => \{/);
  assert.match(controllerSource, /listenVideo\("click", \(\) => options\.onTogglePlay\(\)\)/);
  assert.match(controllerSource, /listenVideo\("play", renderControls\)/);
  // 所有挂在 video 上的监听器都必须经过 listenVideo，否则收尾拆不掉。
  assert.equal((controllerSource.match(/video\.addEventListener\(/g) ?? []).length, 1);
  assert.equal((controllerSource.match(/video\.removeEventListener\(/g) ?? []).length, 1);
  // 收尾顺序：先拆监听器，再把画面还给主窗口（还回去之后元素就回到 React 的事件体系里）。
  assert.match(controllerSource, /stopTimers\(\);\s*releaseVideoListeners\(\);\s*restoreVideo\(\);/);
});

test("小窗里的上一集/下一集接主窗口同一份口径", () => {
  // 按钮与快捷键缺一个都会变成"画中画里没法换集"：按钮给不知道快捷键的用户，
  // 快捷键给不想找按钮的用户（小窗很小，鼠标要精确点 28px 的按钮并不轻松）。
  assert.match(controllerSource, /createIconButton\(targetDocument, "上一集", previousEpisodeIconPaths, \(\) => options\.onPrevious\(\)\)/);
  assert.match(controllerSource, /createIconButton\(targetDocument, "下一集", nextEpisodeIconPaths, \(\) => options\.onNext\(\)\)/);
  assert.match(controllerSource, /previousButton\.disabled = !options\.getHasPrevious\(\);/);
  assert.match(controllerSource, /nextButton\.disabled = !options\.getHasNext\(\);/);
  // 切集键必须来自用户自己的 ShortcutMap，不能在写死的按键表里再抄一遍 B / N。
  assert.match(controllerSource, /resolveEpisodeNavigationAction\(event\.code, options\.getShortcuts\(\)\)/);
  assert.doesNotMatch(controllerSource, /KeyB"|KeyN"/);
  // 按钮的图形必须建在小窗的 document 上：建到主窗口的 document 里小窗什么都不显示。
  assert.match(controllerSource, /const button = targetDocument\.createElement\("button"\);/);
  // 按下按钮不能让焦点落到按钮上：小窗里的空格/方向键会被浏览器转成"再按一次这个按钮"，
  // 表现是"点过下一集之后，空格没法暂停、而是又跳了一集"。
  assert.match(controllerSource, /button\.addEventListener\("pointerdown", \(event\) => event\.preventDefault\(\)\)/);
  // 按住不放不能连续换集：与主窗口同一份"这个动作要不要忽略按键重复"的策略。
  assert.match(controllerSource, /if \(!shouldRunShortcutAction\(episodeNavigation === "previous" \? "playPrevious" : "playNext", event\)\) return;/);
  // 缺任何一段接线，小窗里切集都会静默失效（控制器拿到 undefined 只会一动不动）。
  assert.match(controllerHookSource, /getShortcuts: \(\) => optionsRef\.current\.getShortcuts\(\)/);
  assert.match(appSource, /getShortcuts: \(\) => playerPreferencesRef\.current\.shortcuts,/);
  // 能否换集用播放队列的判定，不是"播放列表条数大于 1"：队伍末尾、单集循环、
  // 片段连播的边界各不相同，用列表长度会让按钮亮着却点不动。
  assert.match(appSource, /getHasPrevious: \(\) => \(segmentPlayback\.isActive \? segmentPlayback\.canPlayPrevious : canPlayPrevious\)/);
  assert.match(appSource, /getHasNext: \(\) => \(segmentPlayback\.isActive \? segmentPlayback\.canPlayNext : canPlayNext\)/);
});

test("小窗支持收成置顶细条且不打断播放", () => {
  // Document PiP 没有系统级最小化：只能把小窗内容收成细条，页面入口必须真的接到控制器上。
  assert.match(controllerSource, /createIconButton\(targetDocument, "最小化画中画小窗", minimizeIconPaths, \(\) => minimizeWindow\(\)\)/);
  assert.match(controllerSource, /createIconButton\(targetDocument, "还原画中画小窗", restoreIconPaths, \(\) => restoreWindow\(\)\)/);
  assert.match(controllerSource, /const minimizeWindow = \(\) => \{/);
  assert.match(controllerSource, /const restoreWindow = \(\) => \{/);
  // 最小化只改布局与窗口尺寸，不能 pause、不能把 video 移出小窗。
  const minimizeBody = controllerSource.match(/const minimizeWindow = \(\) => \{([\s\S]*?)\n  \};/)?.[1] ?? "";
  assert.doesNotMatch(minimizeBody, /\.pause\(\)/);
  assert.doesNotMatch(minimizeBody, /\.remove\(\)|\.append\(/);
  // 收起来时按视频比例自动校正会把细条重新撑开：resize 校正必须给最小化让路。
  assert.match(controllerSource, /if \(pipWindow\.closed \|\| minimized\) return;/);
  assert.match(controllerSource, /if \(minimized \|\| pipWindow\.closed\) return;/);
  // 最小化状态要回报 React：命令面板与后台任务行据此把"最小化"改成"还原"。
  assert.match(controllerHookSource, /onMinimizedChange: \(minimized\) => \{/);
  assert.match(controllerHookSource, /setIsMinimized\(minimized\)/);
  assert.match(appSource, /const isDocumentPictureInPictureMinimized = isDocumentPictureInPictureOpen && documentPictureInPicture\.isMinimized;/);
  assert.match(appSource, /togglePictureInPictureMinimize: documentPictureInPicture\.toggleMinimize/);
  assert.match(appSource, /isMinimized: isDocumentPictureInPictureMinimized/);
  // 细条样式必须只作用于小窗的 document，且隐藏画面而不是停掉媒体。
  assert.match(pipStylesSource, /\.document-pip-shell\.is-minimized \.document-pip-media,/);
  // 细条不能跟着 grid 轨道按内容撑宽：否则右侧还原按钮会跑到窗口外（截图里只剩一半）。
  assert.match(pipStylesSource, /\.document-pip-shell \{[\s\S]*?position: relative;/);
  assert.match(pipStylesSource, /\.document-pip-shell\.is-minimized \.document-pip-compact \{[\s\S]*?position: absolute;[\s\S]*?inset: 0;/);
  assert.match(pipStylesSource, /\.document-pip-compact-title \{/);
  // 状态字（已最小化 · 播放中）不能贴着窗口右缘被裁掉：留右边距并允许省略。
  assert.match(pipStylesSource, /\.document-pip-compact-state \{[\s\S]*?margin-right: var\(--space-2\);[\s\S]*?text-overflow: ellipsis;/);
  // 细条整条可点还原：44px 高的窗口里 28px 的按钮不好瞄准。
  assert.match(controllerSource, /compact\.addEventListener\("click", \(event\) => \{/);
  assert.match(controllerSource, /restoreWindow\(\);/);
  // 系统标题栏的返回/关闭在右上角：还原按钮必须贴右侧，不能还留在最左边。
  assert.match(controllerSource, /compact\.append\(compactTitle, compactState, compactRestoreButton\);/);
});

test("换集后小窗的片名与控制行跟着刷新", () => {
  // 画面与进度都会重来，片名若还挂着上一部，用户没法确认自己切到了哪一集。
  assert.match(controllerSource, /title\.textContent = nextTitle;/);
  assert.match(controllerSource, /pipWindow\.document\.title = nextTitle;/);
  // render 由 App 在 currentVideo 变化时调用：控制器自己不去猜"换集了没有"。
  assert.match(appSource, /documentPictureInPicture\.render\(\{/);
  // 状态字只做换集的可见回执，不常驻——常驻会把标题行挤成两行、也不适合小窗。
  assert.match(controllerSource, /if \(hasSwitched\) setStatus\(`正在播放 \$\{nextTitle\}`\);/);
});
