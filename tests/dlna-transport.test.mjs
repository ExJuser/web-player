import assert from "node:assert/strict";
import test from "node:test";

import { createDidlLite, escapeXml, formatDlnaPlaybackRate, formatDlnaTime, parseDlnaPlaybackRate, parseDlnaTime } from "../server/casting/dlnaTransport.mjs";

test("formats and parses DLNA time values", () => {
  assert.equal(formatDlnaTime(3661.9), "01:01:01");
  assert.equal(parseDlnaTime("01:01:01.500"), 3661);
  assert.equal(parseDlnaTime("NOT_IMPLEMENTED"), 0);
});

test("formats DLNA playback rates as rational fractions", () => {
  assert.equal(formatDlnaPlaybackRate(1), "1");
  assert.equal(formatDlnaPlaybackRate(1.5), "3/2");
  assert.equal(formatDlnaPlaybackRate(1.25), "5/4");
  assert.equal(formatDlnaPlaybackRate(2.5), "5/2");
  assert.equal(parseDlnaPlaybackRate("3/2"), 1.5);
  assert.equal(parseDlnaPlaybackRate("1"), 1);
  assert.equal(parseDlnaPlaybackRate("NOT_IMPLEMENTED"), null);
});

test("escapes user and media values in DIDL metadata", () => {
  assert.equal(escapeXml('A&B<"'), "A&amp;B&lt;&quot;");
  const didl = createDidlLite({ title: "A&B", url: "http://192.168.1.2/a?x=1&y=2", contentType: "video/mp4" });
  assert.match(didl, /<dc:title>A&amp;B<\/dc:title>/);
  assert.match(didl, /x=1&amp;y=2/);
});
