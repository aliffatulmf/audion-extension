import assert from "node:assert/strict";

import { createTabEvents } from "../extension/background/tab-events.ts";

const EXTENSION_ID = "audion-test";
const EVENTS = ["onCreated", "onActivated", "onUpdated", "onReplaced", "onRemoved"];

type Fire = (...args: unknown[]) => unknown;

interface FakeEvent {
  addListener: (handler: Fire) => void;
  fire: Fire;
  listeners: () => number;
}

const event = (): FakeEvent => {
  const handlers: Fire[] = [];
  return {
    addListener: (handler) => handlers.push(handler),
    fire: (...args) => handlers.map((handler) => handler(...args)),
    listeners: () => handlers.length,
  };
};

const createHarness = () => {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]): void => {
      calls.push([name, ...args]);
    };
  const tabs = Object.fromEntries(EVENTS.map((name) => [name, event()])) as Record<string, FakeEvent>;

  createTabEvents({
    tabs: tabs as never,
    extensionId: EXTENSION_ID,
    controller: {
      reconcileTab: record("reconcileTab"),
      ownershipChanged: record("ownershipChanged"),
      forgetTab: record("forgetTab"),
    } as never,
    audioIcon: { refresh: record("refresh"), forget: record("forget") } as never,
    shouldRemute: async () => true,
    reportFailure: () => assert.fail("Unexpected storage failure"),
  });

  return { tabs, calls };
};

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
