import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const nativeRemote = await importTsModule(new URL("../src/casting/nativeRemotePlayback.ts", import.meta.url));

test("detects and prompts the standard Remote Playback API", async () => {
  const events = new EventTarget();
  let promptCount = 0;
  events.state = "disconnected";
  events.prompt = async () => { promptCount += 1; };
  const video = { remote: events };
  assert.equal(nativeRemote.getNativeRemotePlaybackSupport(video), "standard");
  await nativeRemote.promptNativeRemotePlayback(video, "standard");
  assert.equal(promptCount, 1);
});

test("subscribes to standard connection events and cleans them up", () => {
  const events = new EventTarget();
  events.state = "disconnected";
  events.prompt = async () => undefined;
  const calls = [];
  const cleanup = nativeRemote.subscribeNativeRemotePlayback({ remote: events }, "standard", {
    onConnecting: () => calls.push("connecting"),
    onConnect: () => calls.push("connect"),
    onDisconnect: () => calls.push("disconnect"),
  });
  events.dispatchEvent(new Event("connecting"));
  events.dispatchEvent(new Event("connect"));
  cleanup();
  events.dispatchEvent(new Event("disconnect"));
  assert.deepEqual(calls, ["connecting", "connect"]);
});

test("uses the guarded AirPlay picker fallback", async () => {
  let picked = false;
  const video = { webkitShowPlaybackTargetPicker() { picked = true; } };
  assert.equal(nativeRemote.getNativeRemotePlaybackSupport(video), "airplay");
  await nativeRemote.promptNativeRemotePlayback(video, "airplay");
  assert.equal(picked, true);
  assert.equal(nativeRemote.getNativeRemotePlaybackSupport({}), "none");
});
