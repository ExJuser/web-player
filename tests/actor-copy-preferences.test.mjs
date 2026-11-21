import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const preferences = await importTsModule(new URL("../src/actorCopyPreferences.ts", import.meta.url));

test("复制演员表默认过滤男演员，只有显式 false 才关闭", () => {
  assert.equal(preferences.parseActorCopyHideMaleActors(null), true, "没存过时默认过滤");
  assert.equal(preferences.parseActorCopyHideMaleActors(undefined), true);
  assert.equal(preferences.parseActorCopyHideMaleActors(""), true);
  assert.equal(preferences.parseActorCopyHideMaleActors("true"), true);
  assert.equal(preferences.parseActorCopyHideMaleActors("false"), false, "用户主动关闭后才保留男演员");
  assert.equal(preferences.parseActorCopyHideMaleActors("0"), true, "不认识的值不能把男演员放回来");
});
