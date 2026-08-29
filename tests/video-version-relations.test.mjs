import assert from "node:assert/strict";
import test from "node:test";

import {
  createVideoVersionRelationGroupId,
  inferVideoVersionRelationGroups,
  mergeVideoVersionRelationGroups,
} from "../server/videoVersionRelations.mjs";

function video(id, name, relativePath = name, mediaRootId = "movies") {
  return { id, name, relativePath, mediaRootId };
}

test("infers ordered versions without merging different media roots", () => {
  const original = video("movies|Movie.mkv|1|1", "Movie.mkv", "Movie.mkv");
  const edit = video("movies|Movie-edit-2.mp4|2|2", "Movie-edit-2.mp4", "Movie-edit-2.mp4");
  const restored = video("movies|Movie.restored.mp4|3|3", "Movie.restored.mp4", "Movie.restored.mp4");
  const otherRoot = video("other|Movie-edit.mp4|4|4", "Movie-edit.mp4", "Movie-edit.mp4", "other");

  const groups = inferVideoVersionRelationGroups([restored, otherRoot, edit, original]);
  assert.equal(groups.length, 2);
  const group = groups.find((item) => item.sourceVideoId === original.id);
  assert.ok(group);
  assert.deepEqual(group.members.map((member) => [member.videoId, member.role, member.sequence]), [
    [original.id, "original", 1],
    [edit.id, "edit", 2],
    [restored.id, "restored", 1],
  ]);
  assert.notEqual(group.id, createVideoVersionRelationGroupId(otherRoot, "Movie"));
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
