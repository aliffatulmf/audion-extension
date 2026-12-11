import assert from "node:assert/strict";
import { createTabEvents } from "../extension/background/tab-events.js";

const EXTENSION_ID = "audio-muter-test";
const EVENTS = ["onCreated", "onActivated", "onUpdated", "onReplaced", "onRemoved"];

function event() {
  const listeners = [];
  return {
    addListener: (handler) => listeners.push(handler),
    fire: (...args) => listeners.map((handler) => handler(...args)),
    listeners: () => listeners.length,
  };
}

function createHarness() {
  const calls = [];
  const record =
    (name) =>
    (...args) =>
      calls.push([name, ...args]);
  const tabs = Object.fromEntries(EVENTS.map((name) => [name, event()]));

  createTabEvents({
    tabs,
    extensionId: EXTENSION_ID,
    controller: {
      reconcileTab: record("reconcileTab"),
      ownershipChanged: record("ownershipChanged"),
      forgetTab: record("forgetTab"),
    },
    audioIcon: { refresh: record("refresh"), forget: record("forget") },
    storage: { read: async () => ({ incognitoAutoMute: true, muteAll: false }) },
    reportFailure: () => assert.fail("Unexpected storage failure"),
  });

  return { tabs, calls };
}

describe("tab events", () => {
  it("registers every listener while the module evaluates", () => {
    const { tabs } = createHarness();

    assert.deepEqual(
      EVENTS.map((name) => tabs[name].listeners()),
      EVENTS.map(() => 1),
      "MV3 drops listeners registered after the worker's synchronous evaluation"
    );
  });

  it("forgets a removed tab and its icon", () => {
    const { tabs, calls } = createHarness();

    tabs.onRemoved.fire(7);

    assert.deepEqual(calls, [
      ["forgetTab", 7],
      ["forget", 7],
    ]);
  });

  it("forgets the replaced tab and reconciles its replacement", () => {
    const { tabs, calls } = createHarness();

    tabs.onReplaced.fire(9, 7);

    assert.deepEqual(calls, [
      ["forgetTab", 7],
      ["forget", 7],
      ["reconcileTab", 9],
      ["refresh", 9],
    ]);
  });
});
