import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { lockLocalPlayback } = await importTsModule(new URL("../src/casting/castLocalPlayback.ts", import.meta.url));

test("keeps local playback paused until the casting lock is released", () => {
  const events = new EventTarget();
  let pauseCount = 0;
  const element = Object.assign(events, {
    paused: false,
    pause() {
      pauseCount += 1;
      this.paused = true;
    },
  });

  const release = lockLocalPlayback(element);
  assert.equal(pauseCount, 1);

  element.paused = false;
  element.dispatchEvent(new Event("play"));
  assert.equal(pauseCount, 2);

  release();
  element.paused = false;
  element.dispatchEvent(new Event("play"));
  assert.equal(pauseCount, 2);
});
