import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const policy = await importTsModule(new URL("../src/liveHlsPolicy.ts", import.meta.url));

test("liveHlsPolicy triggers live HLS for non-monotonic PTS when server tools are available", () => {
  const input = {
    canUseServerTools: true,
    containerUndemuxable: false,
    nonMonotonicPts: true,
    videoTrackUndecoded: false,
    mediaErrorCode: null,
  };
  assert.equal(policy.resolveLiveHlsTriggerReason(input), "non-monotonic-pts");
  assert.equal(policy.shouldUseLiveHlsForVideo(input), true);

  assert.equal(
    policy.resolveLiveHlsTriggerReason({ ...input, canUseServerTools: false }),
    null,
  );
  assert.equal(
    policy.resolveLiveHlsTriggerReason({ ...input, nonMonotonicPts: false }),
    null,
  );
});
