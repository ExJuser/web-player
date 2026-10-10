import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const sectionSource = await readFile(new URL("../src/LibraryCleanupSection.tsx", import.meta.url), "utf8");
const topBarSource = await readFile(new URL("../src/PlayerTopBar.tsx", import.meta.url), "utf8");
const actionBarSource = await readFile(new URL("../src/LibraryCleanupActionBar.tsx", import.meta.url), "utf8");
const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const pageSource = await readFile(new URL("../src/useLibraryCleanupPage.ts", import.meta.url), "utf8");
const coreSource = await readFile(new URL("../src/libraryCleanup.ts", import.meta.url), "utf8");
const listSource = await readFile(new URL("../src/LibraryCleanupList.tsx", import.meta.url), "utf8");
const browserSource = await readFile(new URL("../src/LibraryCleanupBrowser.tsx", import.meta.url), "utf8");
const previewSource = await readFile(new URL("../src/LibraryCleanupPreview.tsx", import.meta.url), "utf8");
const resultPanelSource = await readFile(new URL("../src/LibraryCleanupResultPanel.tsx", import.meta.url), "utf8");
const apiSource = await readFile(new URL("../server/playerDataApiPlugin.mjs", import.meta.url), "utf8");
const serverSource = await readFile(new URL("../server/libraryCleanup.mjs", import.meta.url), "utf8");
const revealSource = await readFile(new URL("../server/fileManagerReveal.mjs", import.meta.url), "utf8");
const revealClientSource = await readFile(new URL("../src/mediaRevealClient.ts", import.meta.url), "utf8");
const cleanupStyles = await readFile(new URL("../src/styles/features/library-cleanup.css", import.meta.url), "utf8");
const registrySource = await readFile(new URL("../src/commandRegistry.ts", import.meta.url), "utf8");

test("「全选（当前列表）」是追加语义，一条都没新增时给出禁用原因", () => {
  // 按钮就在动作条里，标签与用户点得到的东西一致。
  assert.match(actionBarSource, /全选（当前列表）/);
  assert.match(actionBarSource, /title=\{selectPageDisabledReason \?\? /, "禁用原因要说清是「没有可选项」还是「都已经在已选里」");
  assert.match(actionBarSource, /onClick=\{onSelectPage\}/);

  // 页面侧必须走 appendCleanupPageSelection：它不是「选择当前筛选结果」（那个是替换语义的 query 选择），
  // 也不能顺手 clearSelection，否则翻页后会把手动勾的全部清掉。
  assert.match(pageSource, /setSelection\(\(previous\) => appendCleanupPageSelection\(previous, pageItems\)\.selection\)/);
  assert.match(pageSource, /pendingSelectPageRef/, "命令面板可能在清单到手前调用它：要记住并补一次，不能点了一个「全选」毫无反应");
  assert.match(coreSource, /export function appendCleanupPageSelection/);
  assert.match(coreSource, /included: \[\.\.\.previous\.included, \.\.\.identities\]/, "追加到条件选择上要落在 included 里");
  assert.match(sectionSource, /onSelectPage=\{actions\.selectPage\}/);
  assert.match(sectionSource, /selectPageDisabledReason=\{controller\.selectPageDisabledReason\}/);

  // 追加项要真的发给服务端（服务端取并集），不能只改了客户端状态。
  assert.match(pageSource, /included: current\.included\.map\(describeIdentity\)/);
  assert.match(serverSource, /Array\.isArray\(selection\?\.included\) \? selection\.included : \[\]/);

  // 新入口同时注册到命令面板，并按状态给 disabledReason。
  assert.match(registrySource, /id: "cleanup\.selectPage"/);
  assert.match(registrySource, /cleanupSelectPageDisabledReason\(/);
});

test("清理页头不再自己放「返回首页」——整页视图的回家入口由顶栏统一提供", () => {
  const headerStart = sectionSource.indexOf('<header className="library-cleanup-head">');
  const headerEnd = sectionSource.indexOf("</header>", headerStart);
  assert.ok(headerStart !== -1 && headerEnd > headerStart, "找不到清理页头");
  const header = sectionSource.slice(headerStart, headerEnd);
  assert.equal((header.match(/<button/g) ?? []).length, 2, "页头应提供刷新清单与重新扫描，但不要放和顶栏重复的返回按钮");
  assert.match(header, /刷新清单/);
  assert.match(header, /重新扫描媒体库/);
  assert.doesNotMatch(header, /<p[ >]/, "页头不要再加解释段落：会删什么、不会删什么已经由分类名、风险提示和确认弹窗说清楚了");
  assert.doesNotMatch(sectionSource, /onGoHome/, "没人用的回家 prop 不要留在组件签名里");
  // 只查图标导入：键盘方向键也写着 "ArrowLeft"，不能整文件匹配这个词。
  assert.doesNotMatch(sectionSource, /import \{[^}]*ArrowLeft[^}]*\} from "lucide-react"/, "返回按钮的图标导入也要一起清掉");

  // 顶栏那一个必须还在：它一没，整页视图（看图/探索/清理…）就都没有回家的入口了。
  assert.match(topBarSource, /className="secondary-button top-home-button"[\s\S]{0,160}onClick=\{onShowHome\}/);
});

test("结果与错误提示是右下角固定浮层，不再占一行把清单推下去", () => {
  assert.match(cleanupStyles, /\.library-cleanup-alerts\s*\{[^}]*position:\s*fixed;[^}]*\}/s);
  assert.match(
    cleanupStyles,
    /\.library-cleanup-alerts\s*\{[^}]*pointer-events:\s*none;[^}]*\}/s,
    "一行式提示默认不吃点击，别挡住底下的按钮",
  );
  assert.match(
    cleanupStyles,
    /\.library-cleanup-alerts > \.library-cleanup-result\s*\{[^}]*pointer-events:\s*auto;[^}]*\}/s,
    "结果面板里有真按钮，必须能点",
  );

  const alertsStart = sectionSource.indexOf('<div className="library-cleanup-alerts">');
  const alertsEnd = sectionSource.indexOf("</div>", alertsStart);
  assert.ok(alertsStart !== -1, "缺少提示浮层容器");
  const alerts = sectionSource.slice(alertsStart, alertsEnd);
  assert.match(alerts, /LibraryCleanupResultPanel/, "结果面板要放进浮层里");
  assert.match(alerts, /library-cleanup-error/);

  // 扫描范围不完整这种「页面状态」进常驻状态条：出现/消失都不会推动正文。
  assert.match(sectionSource, /library-cleanup-status-item library-cleanup-status-warning">\{readinessNotice\}/);
  assert.doesNotMatch(sectionSource, /library-cleanup-notice/, "旧的流内提示块已经并入浮层/状态条");
  assert.doesNotMatch(sectionSource, /deletedNotice/, "「已清理 N 个」由 App 的全局提示条负责，页面不再另存一份");
});

test("动作条高度与「选了几个」无关：摘要第二行永远在、不换行", () => {
  // 高度靠「第二行永远渲染、只换内容」来稳住，不是靠留一条常驻空槽位（那会多出一块空白区）。
  assert.doesNotMatch(actionBarSource, /library-cleanup-action-foot/, "不要再留常驻空槽位");
  assert.doesNotMatch(cleanupStyles, /\.library-cleanup-action-foot/, "空槽位的样式也要清干净");
  assert.match(actionBarSource, /const secondLine = summaryErrorText/, "第二行要有默认内容，不能空着");
  assert.match(
    actionBarSource,
    /\|\| deleteDisabledReason\s*\n\s*\|\| "删除是永久操作，不进回收站；确认弹窗会按类别列出将删除的内容。"/,
    "没有禁用原因时第二行回落到默认说明",
  );
  assert.doesNotMatch(actionBarSource, /<p className="library-cleanup-action-reason">/, "禁用原因不再单独占一行");

  assert.match(
    cleanupStyles,
    /\.library-cleanup-action-summary > strong,\s*\.library-cleanup-action-summary > span\s*\{[^}]*white-space:\s*nowrap;[^}]*\}/s,
    "摘要换行同样会改变动作条高度",
  );
  // 进度条是第二行里的行内 flex 项，不再额外占一行。
  assert.match(actionBarSource, /className="library-cleanup-action-progress"/);
  assert.match(cleanupStyles, /\.library-cleanup-progress-track\s*\{[^}]*flex:\s*0 1 220px;[^}]*\}/s);
});

test("清理完成通知走全局提示条，页面只留「失败 / 已消失」的详情面板", () => {
  // 完成汇总由 App 交给全局提示条（和「已加载全局媒体库…」同一个组件），取消也要说清楚。
  assert.match(appSource, /媒体库清理完成/);
  assert.match(appSource, /媒体库清理已取消/);
  assert.match(appSource, /result\.failed > 0 \? "warning" : "info"/, "有失败项时用告警色，能多留一会儿");

  // 页面里的结果面板只在有失败项或有「已消失」时才出现，普通成功不再多弹一张卡。
  assert.match(sectionSource, /result && \(result\.failed > 0 \|\| result\.missing > 0\) \? \(/);
  assert.doesNotMatch(sectionSource, /\{result \? \(\s*<LibraryCleanupResultPanel/, "不允许无条件渲染结果面板");
});

test("复制路径的结果用右下角全局提示条回话", () => {
  // 成功、没有本机路径、剪贴板被拒三种结果都要有反馈，不能点完一片安静。
  assert.match(pageSource, /onNotice\(\s*absolutePath \? `已复制完整路径：\$\{absolutePath\}`/);
  assert.match(pageSource, /"这个媒体库没有配置本机路径，只能复制相对路径。"/);
  assert.match(pageSource, /onNotice\("浏览器不允许写入剪贴板，请手动复制。", "warning"\)/);
  // App 把全局提示条（.app-notice）交给清理页，复制反馈不会去改播放器的占位文案。
  assert.match(appSource, /onNotice=\{notify\}/);
});

test("「打开所在文件夹」走服务端拉起文件管理器，不让用户自己复制粘贴", () => {
  // 路径只有服务端拼得出来（browser 源媒体库的本机路径在服务端），所以必须走后端接口。
  // 接口形状收在 mediaRevealClient 一份里（播放器侧边播放列表的同一动作也走它），页面只调函数。
  assert.match(revealClientSource, /"\/api\/media-roots\/cleanup\/reveal"/);
  assert.match(revealClientSource, /body: JSON\.stringify\(\{ rootId, relativePath \}\)/);
  assert.match(pageSource, /await requestRevealMediaPath\(item\.rootId, item\.relativePath\)/);
  assert.doesNotMatch(pageSource, /"\/api\/media-roots\/cleanup\/reveal"/, "接口路径不该在页面里再写一份");
  assert.match(pageSource, /已在文件管理器中打开所在文件夹：\$\{openedDirectory\}/);
  // 失败也要用提示条说清楚，不能只成功时回话。
  assert.match(pageSource, /error instanceof Error \? error\.message : "打开所在文件夹失败。"/);

  // 三个入口（清单行 / 试看面板 / 结果面板失败项）都要有定位按钮，复制路径降为兜底。
  assert.match(listSource, /className="text-button library-cleanup-reveal-button"/);
  assert.match(listSource, /onRevealInFolder\(item\)/);
  assert.match(previewSource, /打开所在文件夹/);
  assert.match(resultPanelSource, /打开所在文件夹/);

  // 没有本机路径的媒体库要能说清为什么不能打开（灰掉 + title），不能只是点不动。
  assert.match(coreSource, /这个媒体库没有配置本机路径，无法打开所在文件夹/);
  assert.doesNotMatch(pageSource, /alert\(/, "禁用原生 alert");

  // 服务端要用系统文件管理器定位，并且把路径当单个参数传（不走 shell）。
  assert.match(apiSource, /"\/api\/media-roots\/cleanup\/reveal" && request\.method === "POST"/);
  assert.match(apiSource, /revealCleanupEntry\(\{ root, relativePath, cwd: dataRoot \}\)/);
  assert.match(serverSource, /resolveCleanupEntryPath\(root, relativePath\)/);
  assert.match(revealSource, /"explorer\.exe", \[directory\]/);
  // 注释里会解释为什么弃用 `/select,`，所以只钉「实际传参」：不能又把它当参数传回去。
  assert.doesNotMatch(revealSource, /spawnDetached\([^)]*\/select,/, "explorer /select 在长中文/方括号路径上会跳到「文档」，不能再回退到它");
  assert.match(revealSource, /"xdg-open"/);
});

test("首屏还没有清单时布局不塌：主区写死第二列，空态说「正在加载」", () => {
  // 清单没到时左侧导航整个不渲染，靠自动排布会把主区塞进 260px 的第一列（整页挤成一团）。
  assert.match(cleanupStyles, /\.library-cleanup-nav\s*\{\s*grid-column:\s*1;\s*\}/);
  assert.match(cleanupStyles, /\.library-cleanup-main\s*\{\s*grid-column:\s*2;\s*\}/);
  assert.match(
    cleanupStyles,
    /@media \(max-width: 1080px\)\s*\{[\s\S]*?\.library-cleanup-nav,\s*\.library-cleanup-main\s*\{\s*grid-column:\s*auto;\s*\}/,
    "单列布局要还原列位，否则 grid-column: 2 会凭空多一列",
  );

  // 「正在加载」不能显示成「当前筛选条件下没有库外文件」（那是两句不同的话）。
  assert.match(sectionSource, /isLoading=\{isLoading\}/);
  assert.match(sectionSource, /!inventory && isLoading \? \(/);
  assert.match(listSource, /isLoading \? "正在加载清单…" : "当前筛选条件下没有待清理项。"/);
});

test("清单行的预览与选择按点击区域分开，双击打开放大预览", () => {
  // 主内容区单击只预览，避免「只想看一眼」时误选；选择交给左侧整行高的宽选择带。
  assert.match(listSource, /onClick=\{\(event\) => \{[\s\S]{0,240}if \(event\.detail === 1\) onPreview\(item\)/);
  assert.doesNotMatch(listSource, /onClick=\{\(event\) => \{[\s\S]{0,320}onToggleItem\(item, !selected\)/);
  assert.match(listSource, /isRowControlTarget\(event\.target\)/, "勾选框与右侧动作区不能被整行点击连坐，否则一次点击会切两次");
  assert.match(listSource, /target\.closest\("\.library-cleanup-row-check, \.library-cleanup-row-actions"\)/);
  assert.match(cleanupStyles, /grid-template-columns:\s*40px minmax\(0, 1fr\)/, "平铺清单要为宽选择带留出空间");
  assert.match(cleanupStyles, /\.library-cleanup-row-check\s*\{[^}]*align-self:\s*stretch;/s, "选择带要撑满行高");
  assert.doesNotMatch(cleanupStyles, /\.library-cleanup-(?:row|browser-row) > \.library-cleanup-row-check\s*\{[^}]*padding-left:/s, "选择带已经扩到卡片左缘，再加左内边距会把复选框推向右侧");
  // 双击请求放大，而不是只重复设置右侧预览。
  assert.match(listSource, /onDoubleClick=\{\(event\) => \{\s*if \(!item\.previewable \|\| isRowControlTarget\(event\.target\)\) return;\s*onZoomPreview\(item\);\s*\}\}/);
  assert.match(listSource, /单击预览，双击放大预览/);
  assert.match(listSource, /title=\{`\$\{absolutePath \|\| item\.relativePath\}\\n\$\{hint\}`\}/);

  // 文件夹功能不能无条件用新组件接管平铺清单，否则上面的交互和两个行内动作都会一起消失。
  assert.match(sectionSource, /browse && view === "folders" && !filter\.query\.trim\(\) \? <LibraryCleanupBrowser/);
  assert.match(sectionSource, /items=\{browse \? browserFileItems : items\}/);
  // 文件夹投影里的直属文件也必须遵守同一套分区点击语义。
  assert.match(browserSource, /onClick=\{\(event\) => \{[\s\S]{0,240}if \(event\.detail === 1\) props\.onPreview\(node\)/);
  assert.doesNotMatch(browserSource, /onClick=\{\(event\) => \{[\s\S]{0,320}props\.onToggleItem\(node, !selected\)/);
  assert.match(browserSource, /onDoubleClick=\{\(event\) => \{[\s\S]{0,480}props\.onZoomPreview\(node\)/);
  assert.match(browserSource, /node\.entryKind === "directory"[\s\S]{0,160}props\.onRevealInFolder\(node\)/, "空文件夹双击应直接打开目录");
  assert.match(browserSource, /className="text-button library-cleanup-reveal-button"[\s\S]{0,240}props\.onRevealInFolder\(node\)/, "空文件夹行应有明确的打开按钮");
  assert.match(sectionSource, /<LibraryCleanupBrowser[\s\S]{0,1200}onRevealInFolder=\{\(item\) => \{ void actions\.revealInFolder\(item\); \}\}/, "文件夹视图应接入现有打开目录动作");
  assert.doesNotMatch(browserSource, /className="library-cleanup-folder-link"[^>]*onClick=\{\(\) => props\.onPreview\(node\)\}/);
  assert.match(sectionSource, /zoomRequest=\{previewZoomRequest\}/);
  assert.match(previewSource, /if \(zoomRequest === handledZoomRequestRef\.current\) return;/, "之后的普通单击不能因为曾经放大过而重新打开浮层");
  assert.match(previewSource, /handledZoomRequestRef\.current = zoomRequest;\s*if \(item\) setIsZoomed\(true\)/);
});

test("目录浏览请求会传递多媒体库筛选，不会只让旧清单接口生效", () => {
  assert.match(pageSource, /for \(const rootId of filter\.rootIds\) params\.append\("filterRootId", rootId\);/);
  assert.equal((pageSource.match(/params\.append\("filterRootId", rootId\)/g) ?? []).length, 1);
});

test("预览画面区吃满面板高度，并提供整屏放大", () => {
  // 以前画面区写死 240px，右侧一列本来就窄，图/视频被压得看不清楚。
  assert.doesNotMatch(cleanupStyles, /\.library-cleanup-preview-(image|video)[^}]*240px/s, "不要再给媒体写死高度");
  assert.match(cleanupStyles, /\.library-cleanup-preview-stage\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*180px;[^}]*\}/s);
  assert.match(cleanupStyles, /\.library-cleanup-preview-(video|image)[^{]*\{[^}]*object-fit:\s*contain;/s);
  // 窄屏是上下堆叠，没有「剩余高度」可分，要有够用的固定高度兜底。
  assert.match(cleanupStyles, /@media \(max-width: 1080px\)\s*\{[\s\S]*?\.library-cleanup-preview-stage\s*\{\s*min-height:\s*min\(46vh, 340px\);\s*\}/);

  // 放大预览走项目的 ModalDialog（Esc / 点背景 / 关闭按钮都能退），只对能显示的媒体给出入口。
  assert.match(previewSource, /import \{ ModalDialog \} from "\.\/ModalDialog"/);
  assert.match(previewSource, /const canShowMedia = showsImage \|\| showsVideo;/);
  assert.match(previewSource, /\{canShowMedia \? \(/);
  assert.match(previewSource, /className="library-cleanup-zoom-dialog"/);
  assert.match(cleanupStyles, /\.library-cleanup-zoom-media\s*\{[^}]*object-fit:\s*contain;[^}]*\}/s);
});

test("清单 / 预览可拖拽分栏：宽度走 CSS 变量，窄屏隐藏分隔条", () => {
  assert.match(
    cleanupStyles,
    /\.library-cleanup-content\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) 12px minmax\(0, var\(--cleanup-preview-width/s,
    "三列：清单 / 拖拽列 / 预览",
  );
  assert.match(sectionSource, /"--cleanup-preview-width": `\$\{previewWidth\}px`/);
  assert.match(sectionSource, /className=\{`library-cleanup-preview-resizer\$\{isPreviewResizing \? " is-dragging" : ""\}`\}/);
  assert.match(sectionSource, /onPointerDown=\{handlePreviewResizePointerDown\}/);
  assert.match(sectionSource, /onKeyDown=\{handlePreviewResizeKeyDown\}/, "键盘也要能调宽度");
  assert.match(sectionSource, /writeCleanupPreviewWidth\(typeof window === "undefined" \? null : window\.localStorage, current\)/, "松手才落盘");
  assert.match(
    cleanupStyles,
    /@media \(max-width: 1080px\)\s*\{[\s\S]*?\.library-cleanup-preview-resizer\s*\{\s*display:\s*none;\s*\}/,
    "上下堆叠时没有分栏可拖",
  );
  assert.match(cleanupStyles, /@media \(max-width: 1080px\)\s*\{[\s\S]*?\.library-cleanup-content\s*\{[^}]*row-gap:\s*12px;[^}]*\}/);
});

test("预览面板的动作按钮均分一行并居中", () => {
  assert.match(cleanupStyles, /\.library-cleanup-preview-actions\s*\{[^}]*justify-content:\s*center;[^}]*\}/s);
  assert.match(cleanupStyles, /\.library-cleanup-preview-actions > button,[\s\S]*?\.library-cleanup-preview-row-actions > button\s*\{[^}]*flex:\s*1 1 0;[^}]*\}/s);
  assert.match(previewSource, /<div className="library-cleanup-preview-actions">/);
});
