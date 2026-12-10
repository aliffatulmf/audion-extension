import assert from "node:assert/strict";
import { compileRules } from "../extension/core/rule-matcher.js";
import { parseWebUrl } from "../extension/core/url-utils.js";
import {
  editTextareaText,
  mergeRuleText,
} from "../extension/storage/rule-edits.js";
import {
  createRuleStorage,
  RULE_STORAGE_KEY,
} from "../extension/storage/rule-storage.js";

function fixture(initialText = "") {
  let disk = {
    [RULE_STORAGE_KEY]: { revision: 1, text: initialText, drafts: [] },
  };
  let nextWrite;
  let changes = 0;
  const area = {
    async get() {
      return structuredClone(disk);
    },
    async set(value) {
      if (nextWrite) {
        const write = nextWrite;
        nextWrite = undefined;
        await write();
      }
      disk = structuredClone(value);
    },
  };
  return {
    area,
    storage: createRuleStorage(area, () => {
      changes += 1;
    }),
    delayNextWrite: (write) => {
      nextWrite = write;
    },
    disk: () => disk[RULE_STORAGE_KEY],
    changes: () => changes,
  };
}

const edit = (editorId, sequence, base, text, fallbackBase = base) => ({
  editorId,
  sequence,
  base,
  text,
  fallbackBase,
});

describe("persisting rapid edits waits for durable writes and prevents older overwrites", () => {
  it("should persist rapid edits and wait for durable writes and prevent older overwrites", async () => {
    const { storage, disk, delayNextWrite, changes } = fixture();
    const gate = Promise.withResolvers();
    delayNextWrite(() => gate.promise);
    const first = storage.edit(edit("first", 1, "", "a"));
    const second = storage.edit(edit("first", 2, "a", "ab"));
    const third = storage.edit(edit("first", 3, "ab", "abc"));
    assert.equal(disk().text, "");
    gate.resolve();
    await Promise.all([first, second, third]);
    assert.equal(disk().text, "abc");
    assert.equal(changes(), 3);
    assert((await storage.edit(edit("first", 2, "a", "ab"))).ignored);
    assert.equal(disk().text, "abc");
  });
});

describe("normal and private edits rebase independent changes and keep overlapping drafts locally", () => {
  it("should rebase normal and private edits and keep overlapping drafts locally", async () => {
    const base = "alpha.test\nbeta.test";
    const { storage, area, disk } = fixture(base);
    const normal = storage.edit(edit("normal", 1, base, "one.test\nbeta.test"));
    const privateWindow = storage.edit(
      edit("private", 1, base, "alpha.test\ntwo.test")
    );
    await Promise.all([normal, privateWindow]);
    assert.equal(disk().text, "one.test\ntwo.test");

    const conflict = await storage.edit(
      edit("private", 2, base, "three.test\nbeta.test")
    );
    assert(conflict.conflict);
    await storage.edit(
      edit("private", 3, "three.test\nbeta.test", "four.test\nbeta.test")
    );
    const restarted = createRuleStorage(area, () => {});
    assert.deepEqual((await restarted.read()).drafts, [
      { id: "private", text: "four.test\nbeta.test" },
    ]);
    assert.equal((await restarted.read()).text, "one.test\ntwo.test");
    const draft = {
      draftId: "private",
      draftText: "four.test\nbeta.test",
      apply: true,
    };
    assert(
      (await restarted.resolveDraft({ ...draft, expectedText: base })).stale
    );
    assert.equal(
      (await restarted.resolveDraft({ ...draft, expectedText: disk().text }))
        .state.text,
      "four.test\nbeta.test"
    );
    assert.deepEqual(disk().drafts, []);
  });
});

describe("a button action uses the most recent saved rules and concurrent edits rebase against it", () => {
  it("should use the most recent saved rules and concurrent edits rebase against it", async () => {
    const base = "# keep\nalpha.test\n";
    const { storage, disk } = fixture(base);
    const button = storage.update((text) =>
      compileRules(text).setMembership(
        "url",
        parseWebUrl("https://beta.test/path"),
        true
      )
    );
    const editor = storage.edit(
      edit("popup", 1, base, "# keep\nchanged.test\n")
    );
    await Promise.all([button, editor]);
    assert.equal(disk().text, "# keep\nchanged.test\nhttps://beta.test/path");
  });
});

describe("Incognito Auto-Mute defaults on and a queued preference change survives concurrent edits and restart", () => {
  it("should have Incognito Auto-Mute default on and queued preference change survive concurrent edits and restart", async () => {
    const { storage, area, disk, delayNextWrite } = fixture("old.test");
    assert.equal((await storage.read()).incognitoAutoMute, true);
    const saving = Promise.withResolvers();
    const release = Promise.withResolvers();
    delayNextWrite(() => {
      saving.resolve();
      return release.promise;
    });
    const preference = storage.setIncognitoAutoMute(false);
    const rules = storage.edit(edit("popup", 1, "old.test", "new.test"));
    await saving.promise;
    assert.equal(disk().incognitoAutoMute, undefined);
    assert(storage.isCurrentPolicy("old.test", true));
    release.resolve();
    assert.equal((await preference).incognitoAutoMute, false);
    await rules;
    const restarted = createRuleStorage(area, () => {});
    assert.equal((await restarted.read()).text, "new.test");
    assert(restarted.isCurrentPolicy("new.test", false));
  });
});

describe("a failed write yields an error and a later edit retries the full unacknowledged input", () => {
  it("should yield an error on failed write and retry the full unacknowledged input on later edit", async () => {
    const { storage, disk, delayNextWrite } = fixture("# note");
    delayNextWrite(() => {
      throw new Error("quota failure");
    });
    const first = storage.edit(edit("editor", 1, "# note", "# note\nnew"));
    const next = storage.edit(
      edit("editor", 2, "# note\nnew", "# note\nnew.test", "# note")
    );
    await assert.rejects(first, /quota failure/);
    assert.equal((await next).state.text, "# note\nnew.test");
    assert.equal(disk().text, "# note\nnew.test");
  });
});

describe("storage change events handle current external values and ignore old worker echoes", () => {
  it("should handle current external values and ignore old worker echoes in storage change events", async () => {
    const { storage, area, disk, changes } = fixture("old.test");
    await storage.read();
    await storage.update(() => "first.test");
    const old = disk();
    await storage.update(() => "second.test");
    await storage.refresh(old);
    assert.equal((await storage.read()).text, "second.test");
    assert.equal(changes(), 2);
    const external = {
      ...disk(),
      revision: disk().revision + 1,
      text: "external.test",
      incognitoAutoMute: false,
    };
    await area.set({ [RULE_STORAGE_KEY]: external });
    await storage.refresh(external);
    assert.equal((await storage.read()).text, "external.test");
    assert.equal((await storage.read()).incognitoAutoMute, false);
    assert.equal(changes(), 3);
    const reset = { text: "", revision: 0, drafts: [] };
    await area.set({ [RULE_STORAGE_KEY]: reset });
    await storage.refresh(reset);
    assert.equal((await storage.read()).text, "");
    assert.equal((await storage.read()).incognitoAutoMute, true);
    assert.equal((await storage.read()).revision, external.revision + 1);
  });
});

describe("merges adjacent edits, flags overlaps, and preserves mixed line endings", () => {
  it("should merge adjacent edits, flag overlaps, and preserve mixed line endings", () => {
    assert.equal(mergeRuleText("abcd", "Abcd", "abcD"), "AbcD");
    assert.equal(mergeRuleText("abcd", "abd", "abcXd"), "abXd");
    assert.equal(mergeRuleText("abcd", "aXXd", "abYd"), null);
    assert.equal(
      editTextareaText("a\r\nb\rc\n", "a\nnew\nb\nc\n"),
      "a\r\nnew\r\nb\rc\n"
    );
    assert.equal(editTextareaText("a\r\nb\rc\n", "a\nc\n"), "a\r\nc\n");
  });
});
