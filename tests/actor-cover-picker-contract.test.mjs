import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const coverSource = await readFile(new URL("../src/actorCoverImage.ts", import.meta.url), "utf8");
const pickerSource = await readFile(new URL("../src/ActorCoverPicker.tsx", import.meta.url), "utf8");
const dashboardSource = await readFile(new URL("../src/ActorDashboardSection.tsx", import.meta.url), "utf8");
const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("封面裁切保持 480×720 竖幅，并对外提供偏上 / 居中两个锚点", () => {
  // AGENTS：同一判定只写一份——封面尺寸与锚点比例都在 actorCoverImage.ts，别处不许再算一遍。
  assert.match(coverSource, /const actorCoverWidth = 480;/);
  assert.match(coverSource, /const actorCoverHeight = 720;/);
  assert.match(coverSource, /center: 0\.5,/);
  assert.match(coverSource, /top: 0\.2,/);
  // 纵向锚点必须是"可裁余量 × 比例"，横向仍居中；否则又会切掉额头。
  assert.match(coverSource, /const sourceY = \(bitmap\.height - sourceHeight\) \* resolveAnchorOffset\(options\.anchor\);/);
  assert.match(coverSource, /const sourceX = \(bitmap\.width - sourceWidth\) \/ 2;/);
});

test("三条封面入口（上传 / 服务端候选图 / 已有 Blob）都走同一个裁切口", () => {
  ["createUploadedActorCoverBlob", "createRemoteActorCoverBlob", "createActorCoverBlob"].forEach((name) => {
    assert.match(coverSource, new RegExp(`export async function ${name}\\(`), `应导出 ${name}`);
  });
  assert.equal(
    coverSource.match(/createActorCoverBlobFromBitmap\(/g)?.length >= 2,
    true,
    "上传与 Blob 入口都要调用裁切实现",
  );
});

test("演员详情页的换封面入口改为弹窗，不再有隐藏的 file input", () => {
  assert.match(dashboardSource, /import \{ ActorCoverPicker \} from "\.\/ActorCoverPicker";/);
  assert.match(dashboardSource, /<ActorCoverPicker/);
  assert.match(dashboardSource, /isActorCoverPickerOpen/);
  assert.doesNotMatch(dashboardSource, /actorCoverFileInputRef/);
  assert.doesNotMatch(dashboardSource, /type="file"[^>]*accept="image\/\*"/);
});

test("封面弹窗提供 Amane 候选图、库内剧照与本地上传三个分区", () => {
  ["Amane 候选图", "库内作品剧照", "本地上传"].forEach((label) => {
    assert.match(pickerSource, new RegExp(label), `弹窗应有「${label}」分区`);
  });
  // 候选图地址只从本机接口拼，不许把外部图源 URL 塞进 <img>。
  assert.match(pickerSource, /readAmaneActorCoverCandidates/);
  assert.doesNotMatch(pickerSource, /https?:\/\/[^"'\s]*amane/i);
});

test("封面弹窗自带面板盒模型（modal-dialog-surface 只是无障碍外壳）", () => {
  // 踩过的坑：`.modal-dialog-surface` 只有 focus 样式，没有背景/圆角/padding，
  // 面板类必须自己写全，否则弹窗会变成没有内边距、直角、贴边的透明块。
  const start = stylesSource.indexOf(".actor-cover-picker {");
  const end = stylesSource.indexOf(".actor-cover-picker-groups {");
  assert.ok(start > 0 && end > start, "应能定位 .actor-cover-picker 面板样式块");
  const block = stylesSource.slice(start, end);
  ["display: flex;", "padding: 20px 22px;", "border-radius: 10px;", "background: #10151c;", "box-shadow:", "max-height:"].forEach((declaration) => {
    assert.ok(block.includes(declaration), `面板样式块应包含 ${declaration}`);
  });
  const groupsBlock = stylesSource.slice(end, stylesSource.indexOf(".actor-cover-picker .dialog-copy"));
  assert.match(groupsBlock, /overflow-y: auto;/, "分区列表自己滚动，标题与关闭按钮不动");
});

test("演员详情页的入场动画不能留下 transform 包含块", () => {
  // 踩过的坑：animation-fill-mode: both 会把 to 帧的 translateY(0) 永久留在
  // .actor-archive 上，非 none 的 transform 让 position: fixed 变成相对该容器定位，
  // 弹窗因此落到超长详情页的中下部，必须往下滚才能看见。
  const start = stylesSource.indexOf("\n.actor-archive {");
  assert.ok(start > 0, "应能定位 .actor-archive 规则");
  const block = stylesSource.slice(start, stylesSource.indexOf("}", start));
  const animation = block.match(/animation:\s*([^;]+);/);
  assert.ok(animation, ".actor-archive 应保留入场动画");
  assert.match(animation[1], /actor-archive-reveal/);
  assert.doesNotMatch(animation[1], /\bboth\b/, "fill-mode 不能用 both，否则 transform 会残留并困住 fixed 定位的后代");
});

test("封面弹窗挂到 body 下，不困在演员详情页里", async () => {
  const modalSource = await readFile(new URL("../src/ModalDialog.tsx", import.meta.url), "utf8");
  assert.match(modalSource, /createPortal/);
  assert.match(modalSource, /portal\?: boolean;/);
  assert.match(modalSource, /const portalHost = portal && typeof document !== "undefined" \? document\.body : null;/, "portal 目标必须是 body：任何祖先的 transform 都能困住 fixed");
  const callStart = pickerSource.indexOf("<ModalDialog");
  assert.ok(callStart > 0, "封面弹窗应使用 ModalDialog");
  const openingTag = pickerSource.slice(callStart, pickerSource.indexOf(">", callStart));
  assert.match(openingTag, /\bportal\b/, "封面弹窗应开启 portal");
});

test("候选格尺寸写死 88×132，不靠会被 stretch 的百分比/比例撑高", () => {
  // 踩过的坑：aspect-ratio 在 grid item 被 stretch 时失效、padding-top 撑高又会把图片
  // 放在 padding 盒里；直接把格子写成定值，任何容器宽度下都正好 2:3。
  const start = stylesSource.indexOf(".actor-cover-candidate {");
  assert.ok(start > 0, "应能定位 .actor-cover-candidate");
  const block = stylesSource.slice(start, stylesSource.indexOf("}", start)).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(block, /width: 88px;/, "候选格宽度写死");
  assert.match(block, /height: 132px;/, "候选格高度写死（88×132 即 2:3）");
  assert.doesNotMatch(block, /aspect-ratio\s*:/, "aspect-ratio 在 grid/flex item 被 stretch 时会失效，图片会被拉成一整片");
  assert.doesNotMatch(block, /padding-top:\s*150%/, "不再用 padding 撑高，格子高度必须自洽");
  const gridStart = stylesSource.indexOf(".actor-cover-candidate-grid {");
  const gridBlock = stylesSource.slice(gridStart, stylesSource.indexOf("}", gridStart));
  assert.match(gridBlock, /grid-template-columns: repeat\(auto-fill, 88px\);/, "列宽与格子同宽，避免 1fr 拉伸");
  const imgStart = stylesSource.indexOf(".actor-cover-candidate img {");
  const imgBlock = stylesSource.slice(imgStart, stylesSource.indexOf("}", imgStart));
  assert.match(imgBlock, /position: absolute;/, "图片绝对定位铺满候选格");
  assert.match(imgBlock, /object-fit: cover;/);
});

test("分区列表滚起来时不显示原生滚动条", () => {
  // 用户明确要求弹窗里不要那条竖滚动条；内容已按常见视口压到放得下，
  // 极矮视口仍可滚轮推动，但滚动条本身一律不画。
  const start = stylesSource.indexOf(".actor-cover-picker-groups {");
  const end = stylesSource.indexOf(".actor-cover-picker-groups::-webkit-scrollbar");
  assert.ok(start > 0 && end > start, "应能定位分区列表样式与它的滚动条规则");
  const block = stylesSource.slice(start, end);
  assert.match(block, /overflow-y: auto;/, "分区列表自己滚动，标题与关闭按钮不动");
  assert.match(block, /scrollbar-width: none;/, "Firefox 侧隐藏滚动条");
  assert.match(block, /-ms-overflow-style: none;/, "旧 Edge 侧隐藏滚动条");
  const scrollbarBlock = stylesSource.slice(end, stylesSource.indexOf("}", end));
  assert.match(scrollbarBlock, /display: none;/, "WebKit 侧隐藏滚动条");
});

test("面板背景不能用会在 portal 后失效的 CSS 变量兜底", () => {
  const start = stylesSource.indexOf(".actor-cover-picker {");
  const block = stylesSource.slice(start, stylesSource.indexOf("}", start));
  assert.match(block, /display: flex;/, "面板用 flex 纵排，不依赖 grid 行模板");
  assert.match(block, /background: #10151c;/, "背景必须是实色：变量缺失时面板会透明并透出底层页面");
  assert.doesNotMatch(block, /background: var\(--archive-night\)/, "不能只靠 --archive-night，body 下取不到它");
});
