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
  ["display: grid;", "padding: 22px;", "border-radius: 8px;", "background:", "box-shadow:", "max-height:"].forEach((declaration) => {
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

test("封面弹窗挂到应用外壳下，不困在演员详情页里", async () => {
  const modalSource = await readFile(new URL("../src/ModalDialog.tsx", import.meta.url), "utf8");
  assert.match(modalSource, /createPortal/);
  assert.match(modalSource, /portal\?: boolean;/);
  assert.match(modalSource, /document\.querySelector<HTMLElement>\("\.app-shell"\)/, "portal 目标是 .app-shell，才能同时继承 --archive-* 主题变量");
  const callStart = pickerSource.indexOf("<ModalDialog");
  assert.ok(callStart > 0, "封面弹窗应使用 ModalDialog");
  const openingTag = pickerSource.slice(callStart, pickerSource.indexOf(">", callStart));
  assert.match(openingTag, /\bportal\b/, "封面弹窗应开启 portal");
});
