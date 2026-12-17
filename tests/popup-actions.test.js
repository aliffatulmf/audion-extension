import assert from "node:assert/strict";

import { actionLabels } from "../extension/popup/labels.js";

describe("popup actions", () => {
  it("labels the domain toggle by its current state", () => {
    assert.deepEqual(actionLabels({ hostname: false, url: false }), {
      hostname: "Mute Domain",
      url: "Mute URL",
    });
    assert.deepEqual(actionLabels({ hostname: true, url: true }), {
      hostname: "Unmute Domain",
      url: "Unmute URL",
    });
  });

  it("falls back to mute labels without a tab", () => {
    assert.deepEqual(actionLabels(), {
      hostname: "Mute Domain",
      url: "Mute URL",
    });
  });
});
