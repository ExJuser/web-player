import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

test("App keeps route navigation in the external route store", () => {
  for (const setter of [
    "setActiveView",
    "setSpecialHomeSection",
    "setCreativeFeature",
    "setSelectedActorId",
    "setAppRoute",
  ]) {
    assert.doesNotMatch(appSource, new RegExp(`\\b${setter}\\s*\\(`));
  }

  assert.doesNotMatch(appSource, /appRouteRef|initialAppRouteRef|updateAppRoute/);
  assert.doesNotMatch(appSource, /addEventListener\("(?:popstate|hashchange)"/);
  assert.doesNotMatch(appSource, /history\.(?:pushState|replaceState)/);
  assert.match(appSource, /navigateAppRoute/);
});
