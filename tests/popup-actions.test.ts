import assert from "node:assert/strict";

import { actionLabels } from "../extension/popup/labels.ts";

describe("popup actions", () => {
  it("labels the domain toggle by its current state", () => {
    assert.deepEqual(actionLabels({ hostname: false, url: false }), {
      hostname: "Mute Domain",
      url: "Mute URL",
      excludeHostname: "Exclude Domain",
      excludeUrl: "Exclude URL",
    });
    assert.deepEqual(actionLabels({ hostname: true, url: true }), {
      hostname: "Unmute Domain",
      url: "Unmute URL",
      excludeHostname: "Exclude Domain",
      excludeUrl: "Exclude URL",
    });
  });

  it("labels the exclude toggles by their current state", () => {
    assert.deepEqual(actionLabels({ excludeHostname: false, excludeUrl: false }), {
      hostname: "Mute Domain",
      url: "Mute URL",
      excludeHostname: "Exclude Domain",
      excludeUrl: "Exclude URL",
    });
    assert.deepEqual(actionLabels({ excludeHostname: true, excludeUrl: true }), {
      hostname: "Mute Domain",
      url: "Mute URL",
      excludeHostname: "Unexclude Domain",
      excludeUrl: "Unexclude URL",
    });
  });

  it("falls back to mute labels without a tab", () => {
    assert.deepEqual(actionLabels(), {
      hostname: "Mute Domain",
      url: "Mute URL",
      excludeHostname: "Exclude Domain",
      excludeUrl: "Exclude URL",
    });
  });
});
