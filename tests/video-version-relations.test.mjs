import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";
import * as serverRelations from "../server/videoVersionRelations.mjs";
import * as sharedRelations from "../shared/videoVersionRelations.mjs";

const clientRelations = await importTsModule(new URL("../src/videoVersionRelations.ts", import.meta.url));

function video(id, name, relativePath = name, mediaRootId = "movies") {
  return { id, name, relativePath, mediaRootId };
}

function duplicateGroup(id, videos) {
  return { id, videos };
}

// 推断与合并只有一份实现（shared/videoVersionRelations.mjs），两侧都是薄包装。
// 因此这里对**共享本体**跑断言并写死期望值（分组 id、成员顺序、结果排序），
// 而不是像以前那样对两份实现跑同一组断言——那种写法只能证明"两边一致"。
const {
  createInferredVideoVersionRelationGroups,
  createVideoVersionRelationGroupId,
  mergeVideoVersionRelationGroups,
  normalizeVideoVersionRelationGroup,
  parseVideoVersion,
} = sharedRelations;

test("infers ordered versions without merging different media roots", () => {
  const original = video("movies|Movie.mkv|1|1", "Movie.mkv", "Movie.mkv");
  const edit = video("movies|Movie-edit-2.mp4|2|2", "Movie-edit-2.mp4", "Movie-edit-2.mp4");
  const restored = video("movies|Movie.restored.mp4|3|3", "Movie.restored.mp4", "Movie.restored.mp4");
  const otherRoot = video("other|Movie-edit.mp4|4|4", "Movie-edit.mp4", "Movie-edit.mp4", "other");

  const groups = createInferredVideoVersionRelationGroups([restored, otherRoot, edit, original]);
  assert.equal(groups.length, 2);
  // 结果按 id 排序；徽标编号用数组下标，所以这个顺序是展示口径的一部分。
  assert.deepEqual(groups.map((group) => group.id), ["vvg-143dvzk", "vvg-1v3z2mf"]);

  const group = groups.find((item) => item.sourceVideoId === original.id);
  assert.ok(group);
  assert.equal(group.id, "vvg-143dvzk");
  assert.equal(group.confidence, "inferred");
  assert.deepEqual(group.members.map((member) => [member.videoId, member.role, member.sequence]), [
    [original.id, "original", 1],
    [edit.id, "edit", 2],
    [restored.id, "restored", 1],
  ]);
  assert.notEqual(group.id, createVideoVersionRelationGroupId(otherRoot, "Movie"));
  assert.equal(createVideoVersionRelationGroupId(otherRoot, "Movie"), "vvg-1v3z2mf");
});

test("parses version suffixes and ignores plain file names", () => {
  assert.deepEqual(parseVideoVersion("Movie-edit.highlights.restored.mp4"), {
    baseName: "Movie",
    kind: "restored",
    role: "restored",
    sequence: 1,
  });
  assert.deepEqual(parseVideoVersion("Movie-edit-2.mkv"), { baseName: "Movie", kind: "edit", role: "edit", sequence: 2 });
  assert.equal(parseVideoVersion("Movie.mkv"), null);
});

test("keeps the original out when nothing duplicates the marked version", () => {
  const restored = video("restored", "Movie.restored.mp4", "A/Movie.restored.mp4");
  const unrelated = video("original", "Movie.mp4", "B/Movie.mp4");

  const groups = createInferredVideoVersionRelationGroups([restored, unrelated]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].members.map((member) => [member.videoId, member.role]), [["restored", "restored"]]);
});

test("links the original to a restored version in another folder when duplicates prove the pair", () => {
  const original = video("original", "Movie.mp4", "A/Movie.mp4");
  const restored = video("restored", "Movie.restored.mp4", "B/Movie.restored.mp4");
  const duplicates = [duplicateGroup("duplicate:1", [restored, original])];

  const groups = createInferredVideoVersionRelationGroups([original, restored], duplicates);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].sourceVideoId, original.id);
  assert.deepEqual(groups[0].members.map((member) => [member.videoId, member.role]), [
    [original.id, "original"],
    [restored.id, "restored"],
  ]);
});

test("does not link same-name videos across folders without duplicate evidence", () => {
  const original = video("original", "Movie.mp4", "A/Movie.mp4");
  const restored = video("restored", "Movie.restored.mp4", "B/Movie.restored.mp4");

  const groups = createInferredVideoVersionRelationGroups([original, restored]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].members.map((member) => [member.videoId, member.role]), [["restored", "restored"]]);
});

test("never merges marked versions that live in different folders", () => {
  const edit = video("edit", "Movie-edit.mp4", "A/Movie-edit.mp4");
  const restored = video("restored", "Movie.restored.mp4", "B/Movie.restored.mp4");
  const duplicates = [duplicateGroup("duplicate:1", [edit, restored])];

  const groups = createInferredVideoVersionRelationGroups([edit, restored], duplicates);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((group) => group.members.map((member) => member.role)), [["edit"], ["restored"]]);
});

test("keeps same-folder matching ahead of cross-folder candidates", () => {
  const original = video("original", "Movie.mp4", "A/Movie.mp4");
  const sameFolderRestored = video("same-folder", "Movie.restored.mp4", "A/Movie.restored.mp4");
  const otherFolderRestored = video("other-folder", "Movie.restored.mp4", "B/Movie.restored.mp4");

  const groups = createInferredVideoVersionRelationGroups([original, sameFolderRestored, otherFolderRestored]);
  assert.equal(groups.length, 2);
  const sameFolderGroup = groups.find((group) => group.members.some((member) => member.videoId === sameFolderRestored.id));
  assert.deepEqual(sameFolderGroup.members.map((member) => member.videoId), [original.id, sameFolderRestored.id]);
  const otherFolderGroup = groups.find((group) => group.members.some((member) => member.videoId === otherFolderRestored.id));
  assert.deepEqual(otherFolderGroup.members.map((member) => member.videoId), [otherFolderRestored.id]);
});

test("does not steal a cross-folder original that already belongs to a duplicate version", () => {
  const original = video("original", "Movie.mp4", "A/Movie.mp4");
  const otherRestored = video("other", "Movie.restored.mp4", "B/Movie.restored.mp4");
  const duplicates = [duplicateGroup("duplicate:1", [original, otherRestored])];

  const groups = createInferredVideoVersionRelationGroups([original, otherRestored], duplicates);
  assert.deepEqual(groups[0].members.map((member) => member.videoId), [original.id, otherRestored.id]);
});

test("regroups a restored file that sits in its own 4K folder with the real original", () => {
  const original = video(
    "media-302da57d07|香水じゅん/HMN-876 ぷりぷり桃尻コスプレイヤーがカメコおじ達に全力尻押し！食べごろヒップをバックでガン突きされて/HMN-876.mp4|6433588055|1781962936219",
    "HMN-876.mp4",
    "香水じゅん/HMN-876 ぷりぷり桃尻コスプレイヤーがカメコおじ達に全力尻押し！食べごろヒップをバックでガン突きされて/HMN-876.mp4",
    "media-302da57d07",
  );
  const restored = video(
    "media-302da57d07|香水じゅん/HMN-876-4K ぷりぷり桃尻コスプレイヤーがカメコおじ達に全力尻押し！食べごろヒップをバックでガン突き/HMN-876.restored.mp4|26061857437|1782474674572",
    "HMN-876.restored.mp4",
    "香水じゅん/HMN-876-4K ぷりぷり桃尻コスプレイヤーがカメコおじ達に全力尻押し！食べごろヒップをバックでガン突き/HMN-876.restored.mp4",
    "media-302da57d07",
  );
  const duplicates = [duplicateGroup("duplicate:hmn-876", [original, restored])];

  const merged = mergeVideoVersionRelationGroups([original, restored], [], duplicates);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].sourceVideoId, original.id);
  assert.deepEqual(merged[0].members.map((member) => [member.videoId, member.role]), [
    [original.id, "original"],
    [restored.id, "restored"],
  ]);
  const meta = clientRelations.createVideoVersionPlaylistMetaFromRelationGroups(merged);
  assert.equal(meta.get(original.id)?.role, "original");
  assert.equal(meta.get(restored.id)?.role, "restored");
  assert.equal(meta.get(original.id)?.groupSize, 2);
});

test("manual groups keep removed inferred members out after rescans", () => {
  const original = video("movies|Movie.mkv|1|1", "Movie.mkv");
  const edit = video("movies|Movie-edit.mp4|2|2", "Movie-edit.mp4");
  const groupId = createVideoVersionRelationGroupId(original);
  const manualGroup = {
    id: groupId,
    sourceVideoId: original.id,
    confidence: "manual",
    createdAt: 1,
    updatedAt: 2,
    members: [{ videoId: original.id, role: "original", sequence: 1, source: "manual" }],
  };

  const merged = mergeVideoVersionRelationGroups([original, edit], [manualGroup]);
  assert.deepEqual(merged[0].members.map((member) => member.videoId), [original.id]);
});

test("merge passes duplicate groups through to cross-folder inference", () => {
  const original = video("original", "Movie.mp4", "A/Movie.mp4");
  const restored = video("restored", "Movie.restored.mp4", "B/Movie.restored.mp4");
  const duplicates = [duplicateGroup("duplicate:1", [original, restored])];

  const merged = mergeVideoVersionRelationGroups([original, restored], [], duplicates);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].members.map((member) => member.videoId), [original.id, restored.id]);
});

test("normalizes persisted groups before merging (id shape, role, sequence, dedupe)", () => {
  assert.equal(normalizeVideoVersionRelationGroup({ id: "bad id with spaces", members: [] }), null);
  assert.equal(normalizeVideoVersionRelationGroup({ id: "vvg-1", members: [] }), null);
  assert.equal(normalizeVideoVersionRelationGroup({ id: "vvg-1", members: [{ videoId: "a", role: "nope" }] }), null);

  const normalized = normalizeVideoVersionRelationGroup({
    id: "vvg-1",
    confidence: "whatever",
    sourceVideoId: "missing-original",
    createdAt: "not-a-number",
    members: [
      { videoId: "b", role: "restored", sequence: 0, source: "nope" },
      { videoId: "a", role: "original", sequence: "2.7", source: "manual" },
      { videoId: "a", role: "edit", sequence: 1, source: "filename" },
    ],
  });
  assert.deepEqual(normalized.members.map((member) => [member.videoId, member.role, member.sequence, member.source]), [
    ["a", "edit", 1, "filename"],
    ["b", "restored", 1, "manual"],
  ]);
  assert.equal(normalized.confidence, "inferred");
  assert.equal(normalized.sourceVideoId, null);
  assert.equal(Number.isFinite(normalized.createdAt), true);
});

test("merge does not mutate the persisted groups it was given", () => {
  const original = video("movies|Movie.mkv|1|1", "Movie.mkv");
  const edit = video("movies|Movie-edit.mp4|2|2", "Movie-edit.mp4");
  const persisted = [{
    id: createVideoVersionRelationGroupId(original),
    sourceVideoId: original.id,
    confidence: "explicit",
    createdAt: 1,
    updatedAt: 2,
    members: [{ videoId: original.id, role: "original", sequence: 1, source: "manual" }],
  }];
  const snapshot = JSON.stringify(persisted);

  mergeVideoVersionRelationGroups([original, edit], persisted);
  assert.equal(JSON.stringify(persisted), snapshot);
});

test("both wrappers are wired to the same shared implementation", () => {
  const original = video("movies|Movie.mkv|1|1", "Movie.mkv");
  const edit = video("movies|Movie-edit-2.mp4|2|2", "Movie-edit-2.mp4");
  const restored = video("movies|Movie.restored.mp4|3|3", "Movie.restored.mp4");
  const otherRoot = video("other|Movie-edit.mp4|4|4", "Movie-edit.mp4", "Movie-edit.mp4", "other");
  const fixtures = [restored, otherRoot, edit, original];

  const inferredFromClient = clientRelations.createInferredVideoVersionRelationGroups(fixtures);
  const inferredFromServer = serverRelations.createInferredVideoVersionRelationGroups(fixtures);
  const inferredFromShared = createInferredVideoVersionRelationGroups(fixtures);
  assert.equal(JSON.stringify(inferredFromClient), JSON.stringify(inferredFromShared));
  assert.equal(JSON.stringify(inferredFromServer), JSON.stringify(inferredFromShared));

  const mergedFromClient = clientRelations.mergeVideoVersionRelationGroups(fixtures);
  const mergedFromServer = serverRelations.mergeVideoVersionRelationGroups(fixtures);
  assert.equal(JSON.stringify(mergedFromClient), JSON.stringify(mergedFromServer));
  assert.equal(JSON.stringify(mergedFromClient), JSON.stringify(mergeVideoVersionRelationGroups(fixtures)));
});

test("client derives playlist badge meta from relation groups", () => {
  const groups = [
    {
      id: "vvg-1",
      sourceVideoId: "original",
      confidence: "inferred",
      createdAt: 0,
      updatedAt: 0,
      members: [
        { videoId: "original", role: "original", sequence: 1, source: "filename" },
        { videoId: "restored", role: "restored", sequence: 1, source: "filename" },
      ],
    },
  ];

  const meta = clientRelations.createVideoVersionPlaylistMetaFromRelationGroups(groups);
  assert.deepEqual(Array.from(meta.entries()), [
    ["original", { groupIndex: 1, groupSize: 2, role: "original" }],
    ["restored", { groupIndex: 1, groupSize: 2, role: "restored" }],
  ]);
});
