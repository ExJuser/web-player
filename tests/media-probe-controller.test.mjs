import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { reuseOrCreateMediaProbeRequest } = await importTsModule(new URL("../src/useMediaProbeController.ts", import.meta.url));

test("media probe reruns reuse the in-flight request for the same video", async () => {
  let loads = 0;
  const first = reuseOrCreateMediaProbeRequest(null, "root\0video", async () => {
    loads += 1;
    return { playability: { status: "native" } };
  });
  const second = reuseOrCreateMediaProbeRequest(first, "root\0video", async () => {
    loads += 1;
    return { playability: { status: "unknown" } };
  });

  assert.equal(second, first);
  assert.equal(loads, 1);
  assert.equal((await second.promise).playability.status, "native");
});
