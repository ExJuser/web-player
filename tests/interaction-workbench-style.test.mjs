import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workbenchStyles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("marker drag states are explicit", () => {
  assert.match(workbenchStyles, /\.timeline-highlights button\.is-dragging::before\s*\{/);
  assert.doesNotMatch(workbenchStyles, /timeline-edit/);
  assert.match(workbenchStyles, /\.timeline-highlights button\s*\{[^}]*touch-action:\s*none;/s);
  assert.match(workbenchStyles, /\.timeline-highlights button\.is-dragging\s*\{[^}]*cursor:\s*grabbing;/s);
});
