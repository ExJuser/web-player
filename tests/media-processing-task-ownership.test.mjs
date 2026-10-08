import assert from "node:assert/strict";
import test from "node:test";

import { claimMediaProcessingTaskOwnership, mediaProcessingTaskOwnershipKey } from "../server/mediaProcessingTaskOwnership.mjs";

const createRegistry = () => ({});

test("新实例认领所有权时先把上一个实例收掉", async () => {
  const registry = createRegistry();
  const disposed = [];
  const first = claimMediaProcessingTaskOwnership({
    dispose: () => { disposed.push("first"); },
    registry,
  });
  assert.equal(typeof registry[mediaProcessingTaskOwnershipKey], "function");

  const second = claimMediaProcessingTaskOwnership({
    dispose: () => { disposed.push("second"); },
    registry,
  });
  await second.previousSettled;
  // 旧实例必须被收掉：它的任务与 ffmpeg/lada-cli 子进程还在跑，不收掉就是两个主人。
  assert.deepEqual(disposed, ["first"]);

  first.release();
  // 被顶掉的那一份 release 不能把新主人的登记删掉。
  assert.equal(typeof registry[mediaProcessingTaskOwnershipKey], "function");
  second.release();
  assert.equal(registry[mediaProcessingTaskOwnershipKey], undefined);
});

test("收尾 Promise 会等子进程收干净，且旧实例抛错不影响新实例启动", async () => {
  const registry = createRegistry();
  let settled = false;
  const first = claimMediaProcessingTaskOwnership({
    registry,
    dispose: async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      settled = true;
    },
  });
  const second = claimMediaProcessingTaskOwnership({ dispose: () => {}, registry });
  // 认领是同步的（新实例立刻可用），但清残留之前要能 await 到旧实例真正收完。
  assert.equal(settled, false);
  await second.previousSettled;
  assert.equal(settled, true);
  first.release();

  const third = claimMediaProcessingTaskOwnership({ registry, dispose: () => { throw new Error("旧实例收尾炸了"); } });
  const fourth = claimMediaProcessingTaskOwnership({ dispose: () => {}, registry });
  await assert.doesNotReject(() => fourth.previousSettled);
  third.release();
});

test("没有上一个所有者时认领是空操作", async () => {
  const registry = createRegistry();
  const only = claimMediaProcessingTaskOwnership({ registry });
  await assert.doesNotReject(() => only.previousSettled);
  assert.equal(typeof registry[mediaProcessingTaskOwnershipKey], "function");
  only.release();
  assert.equal(registry[mediaProcessingTaskOwnershipKey], undefined);
});
