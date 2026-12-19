import assert from "node:assert/strict";

import type { TabSnapshot } from "../extension/background/tab-controller.ts";
import { createTabEvents } from "../extension/background/tab-events.ts";

const EXTENSION_ID = "audion-test";
const EVENTS = ["onCreated", "onActivated", "onUpdated", "onReplaced", "onRemoved"];

const createHarness = () => {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]): undefined => {
      calls.push([name, ...args]);
    };
  // Typed fakes with the exact listener signatures, so each one is a valid chrome event.
  const event = <Args extends unknown[]>() => {
    const handlers = new Set<(...args: Args) => void>();
    return {
      addListener: (handler: (...args: Args) => void): void => {
        handlers.add(handler);
      },
      fire: (...args: Args): void => {
        for (const handler of handlers) {
          handler(...args);
        }
      },
      listeners: (): number => handlers.size,
    };
  };
  const tabs = {
    onCreated: event<[TabSnapshot]>(),
    onActivated: event<[{ tabId: number }]>(),
    onUpdated:
      event<[number, { url?: string; mutedInfo?: { muted?: boolean; extensionId?: string } }, TabSnapshot]>(),
    onReplaced: event<[number, number]>(),
    onRemoved: event<[number]>(),
  };

  createTabEvents({
    tabs,
    extensionId: EXTENSION_ID,
    controller: {
      reconcileTab: record("reconcileTab"),
      reconcileAll: record("reconcileAll"),
      ownershipChanged: record("ownershipChanged"),
      forgetTab: record("forgetTab"),
    },
    audioIcon: { refresh: record("refresh"), forget: record("forget") },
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
