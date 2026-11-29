import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const core = await importTsModule(new URL("../src/videoStudioDirector.ts", import.meta.url));

const createVideo = (overrides = {}) => ({
  id: overrides.id ?? "v1",
  name: overrides.name ?? "v.mp4",
  relativePath: overrides.relativePath ?? "Root/v.mp4",
  url: "/video",
  size: 100,
  lastModified: 1,
  ...overrides,
});

test("厂牌归一化把多站写法、点号、括号别名归到同一身份", () => {
  // 实测 NFO 里的三种脏写法，任何一种都不能裂成第二个厂牌。
  assert.equal(core.normalizeStudioKey("PRESTIGE"), core.normalizeStudioKey("PRESTIGE,プレステージ"));
  assert.equal(core.normalizeStudioKey("S1 NO.1 STYLE"), core.normalizeStudioKey("ｓ１ ｎｏ．１ ｓｔｙｌｅ"));
  assert.equal(core.normalizeStudioKey("マドンナ"), core.normalizeStudioKey("マドンナ(Madonna)"));
  assert.equal(core.normalizeStudioKey("  MOODYZ  "), core.normalizeStudioKey("moodyz"));
  // 不同厂牌不能被合并。
  assert.notEqual(core.normalizeStudioKey("MOODYZ"), core.normalizeStudioKey("S1 NO.1 STYLE"));
  assert.equal(core.normalizeStudioKey(undefined), "");
});

test("导演归一化去掉括号别名与空白，空值返回空 key", () => {
  assert.equal(core.normalizeDirectorKey("肉尊"), core.normalizeDirectorKey("肉尊(にくそん)"));
  assert.equal(core.normalizeDirectorKey(" 肉尊 "), core.normalizeDirectorKey("肉尊"));
  assert.equal(core.normalizeDirectorKey(""), "");
});

test("buildVideoStudioStore 只收有厂牌的影片，保留 NFO 原值", () => {
  const store = core.buildVideoStudioStore([
    createVideo({ id: "a", nfoMetadata: { fileName: "a.nfo", status: "parsed", tags: [], genres: [], studio: "MOODYZ" } }),
    createVideo({ id: "b", nfoMetadata: { fileName: "b.nfo", status: "parsed", tags: [], genres: [] } }),
    createVideo({ id: "c", nfoMetadata: { fileName: "c.nfo", status: "parsed", tags: [], genres: [], studio: "   " } }),
    createVideo({ id: "d" }),
  ]);
  assert.deepEqual(store, { a: "MOODYZ" });
});

test("buildVideoDirectorStore 去掉同一部片里重复的导演", () => {
  const store = core.buildVideoDirectorStore([
    createVideo({
      id: "a",
      nfoMetadata: { fileName: "a.nfo", status: "parsed", tags: [], genres: [], directors: ["肉尊(にくそん)", " 肉尊 ", "キョウセイ"] },
    }),
    createVideo({ id: "b", nfoMetadata: { fileName: "b.nfo", status: "parsed", tags: [], genres: [], directors: [] } }),
    createVideo({ id: "c" }),
  ]);
  assert.deepEqual(store, { a: ["肉尊(にくそん)", "キョウセイ"] });
});

test("formatDirectorNames 用顿号连接，空值返回 null", () => {
  assert.equal(core.formatDirectorNames(["肉尊", "キョウセイ"]), "肉尊、キョウセイ");
  assert.equal(core.formatDirectorNames(["肉尊"]), "肉尊");
  assert.equal(core.formatDirectorNames([]), null);
  assert.equal(core.formatDirectorNames(undefined), null);
});
