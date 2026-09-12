import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { createDraftTags, removeDraftTag } = await importTsModule(new URL("../src/useTagDialogDraft.ts", import.meta.url));

test("tag drafts preserve user and system tags with the same normalized key", () => {
  const draft = createDraftTags([" 中文字幕 ", "中文-字幕"], ["中文字幕"]);

  assert.deepEqual(draft.map(({ key, label, kind, readOnly }) => ({ key, label, kind, readOnly })), [
    { key: "中文字幕", label: "中文字幕", kind: "system", readOnly: true },
    { key: "中文字幕", label: " 中文字幕 ", kind: "user", readOnly: false },
  ]);
});

test("removing a user tag does not remove the same-name system tag", () => {
  const draft = createDraftTags(["中文字幕"], ["中文字幕"]);

  assert.deepEqual(removeDraftTag(draft, "中文字幕").map((tag) => tag.kind), ["system"]);
});
