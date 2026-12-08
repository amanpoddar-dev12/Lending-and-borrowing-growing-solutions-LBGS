import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isPreviewHost } from "./preview-host";

describe("demo logins are preview-only", () => {
  test("previews and local development count as preview", () => {
    for (const h of [
      "id-preview--01f1f9ec-ac54-4f67-9363-be96ebb60ee7.lovable.app",
      "id-preview-8--01f1f9ec-ac54-4f67-9363-be96ebb60ee7.lovable.app",
      "preview--lbgs.lovable.app",
      "localhost",
    ]) assert.equal(isPreviewHost(h), true, h);
  });
  test("the live site never counts as preview", () => {
    for (const h of [
      "lbgs.online",
      "www.lbgs.online",
      "lbgs.lovable.app",
      "project--01f1f9ec-ac54-4f67-9363-be96ebb60ee7.lovable.app",
      "id-preview--x.lovable.app.evil.com",
    ]) assert.equal(isPreviewHost(h), false, h);
  });
});
