import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const storageModule = await importTsModule(new URL("../src/casting/castEnhancementStorage.ts", import.meta.url));

test("cast enhancement preference defaults safely and round-trips without changing player data", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "off", prompted: false });
  storageModule.writeCastEnhancementPreference({ mode: "general", prompted: true }, storage);
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "general", prompted: true });
  values.set("local-web-player:cast-enhancement", JSON.stringify({ mode: "arbitrary", prompted: "yes" }));
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "off", prompted: false });
});

