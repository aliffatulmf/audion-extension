import assert from "node:assert/strict";

import { setRuleMembership } from "../extension/core/rule-matcher.ts";
import { parseWebUrl } from "../extension/core/url-utils.ts";
import { editTextareaText, mergeRuleText } from "../extension/storage/rule-edits.ts";
import type {
  PendingEdits,
  RuleDraft,
  StagedEdit,
  StagedEditInput,
  StorageArea,
} from "../extension/storage/rule-storage.ts";
import { createRuleStorage, PENDING_EDITS_KEY, RULE_STORAGE_KEY } from "../extension/storage/rule-storage.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The stored record is partial: preferences only appear once a write persists them.
interface StoredState {
  revision: number;
  text: string;
  drafts: RuleDraft[];
  incognitoAutoMute?: boolean;
  muteAll?: boolean;
}

const decodeDrafts = (value: unknown): RuleDraft[] =>
  Array.isArray(value)
    ? value.filter(
        (draft): draft is RuleDraft =>
          isRecord(draft) && typeof draft.id === "string" && typeof draft.text === "string"
      )
    : [];

const decodeState = (value: unknown): StoredState => {
  const state = isRecord(value) ? value : {};
  const { revision, text, drafts, incognitoAutoMute, muteAll } = state;
  return {
    revision: typeof revision === "number" ? revision : 0,
    text: typeof text === "string" ? text : "",
    drafts: decodeDrafts(drafts),
    ...(typeof incognitoAutoMute === "boolean" ? { incognitoAutoMute } : {}),
    ...(typeof muteAll === "boolean" ? { muteAll } : {}),
  };
};

const decodePending = (value: unknown): PendingEdits => {
  const entries = isRecord(value)
    ? Object.entries(value).filter(
        (entry): entry is [string, StagedEdit] =>
          isRecord(entry[1]) && typeof entry[1].sequence === "number" && typeof entry[1].text === "string"
      )
    : [];
  return Object.fromEntries(entries);
};

const fixture = (initialText = "") => {
  // Preferences are absent until a write persists them, as in a fresh install.
  const initial: StoredState = { revision: 1, text: initialText, drafts: [] };

  let disk: Record<string, unknown> = { [RULE_STORAGE_KEY]: initial };
  let nextWrite: (() => Promise<void>) | undefined;
  let changes = 0;
  const scopes: string[] = [];
  const state = (): StoredState => decodeState(disk[RULE_STORAGE_KEY]);
  const pendingEdits = (): PendingEdits => decodePending(disk[PENDING_EDITS_KEY]);
  // The storage API is generic over the caller's expected value type, so the mock
  // returns whatever the caller asked for rather than one concrete shape.
  const hasValue = <T>(value: unknown): value is T => value !== undefined;
  const read = <T>(key: string): Record<string, T> => {
    const value = structuredClone(disk[key]);
    return hasValue<T>(value) ? { [key]: value } : {};
  };
  const area: StorageArea = {
    async get<T>(key: string): Promise<Record<string, T>> {
      return read<T>(key);
    },
    async set(value) {
      if (nextWrite) {
        const write = nextWrite;
        nextWrite = undefined;
        await write();
      }
      disk = { ...disk, ...structuredClone(value) };
    },
  };
  return {
    area,
    storage: createRuleStorage(area, ({ scope }) => {
      changes += 1;
      scopes.push(scope);
    }),
    delayNextWrite: (write: () => Promise<void>) => {
      nextWrite = write;
    },
    disk: state,
    pending: pendingEdits,
    changes: () => changes,
    scopes: () => scopes,
  };
};

const edit = (
  editorId: string,
  sequence: number,
  base: string,
  text: string,
  fallbackBase = base
): StagedEditInput => ({
  editorId,
  sequence,
  base,
  text,
  fallbackBase,
});

describe("rapid writes", () => {
  it("applies durable writes in order", async () => {
    const { storage, disk, delayNextWrite, changes } = fixture();
    const gate = Promise.withResolvers<void>();
    delayNextWrite(() => gate.promise);
    const first = storage.update(() => "a");
    const second = storage.update(() => "ab");
    const third = storage.update(() => "abc");
    assert.equal(disk().text, "");
    gate.resolve();
    await Promise.all([first, second, third]);
    assert.equal(disk().text, "abc");
    assert.equal(changes(), 3);
  });
});

describe("normal and private edits", () => {
  it("rebases edits, keeps conflicting drafts", async () => {
    const base = "alpha.test\nbeta.test";
    const { storage, area, disk } = fixture(base);
    await storage.stageEdit(edit("normal", 1, base, "one.test\nbeta.test"));
    await storage.stageEdit(edit("private", 1, base, "alpha.test\ntwo.test"));
    await Promise.all([storage.applyStagedEdit("normal"), storage.applyStagedEdit("private")]);
    assert.equal(disk().text, "one.test\ntwo.test");

    await storage.stageEdit(edit("private", 2, base, "three.test\nbeta.test"));
    const conflict = await storage.applyStagedEdit("private");
    assert.ok(conflict.conflict);
    await storage.stageEdit(edit("private", 3, "three.test\nbeta.test", "four.test\nbeta.test"));
    await storage.applyStagedEdit("private");
    const restarted = createRuleStorage(area, () => {});
    assert.deepEqual((await restarted.read()).drafts, [{ id: "private", text: "four.test\nbeta.test" }]);
    assert.equal((await restarted.read()).text, "one.test\ntwo.test");
    const draft = {
      draftId: "private",
      draftText: "four.test\nbeta.test",
      apply: true,
    };
    assert.ok((await restarted.resolveDraft({ ...draft, expectedText: base })).stale);
    assert.equal(
      (await restarted.resolveDraft({ ...draft, expectedText: disk().text })).state.text,
      "four.test\nbeta.test"
    );
    assert.deepEqual(disk().drafts, []);
  });
});

describe("membership toggle", () => {
  it("uses latest rules, rebases edits", async () => {
    const base = "# keep\nalpha.test\n";
    const { storage, disk } = fixture(base);
    const button = storage.update((text) =>
      setRuleMembership(text, "url", parseWebUrl("https://beta.test/path"), true)
    );
    await storage.stageEdit(edit("popup", 1, base, "# keep\nchanged.test\n"));
    await Promise.all([button, storage.applyStagedEdit("popup")]);
    assert.equal(disk().text, "# keep\nchanged.test\nhttps://beta.test/path");
  });
});

describe("incognito auto-mute", () => {
  it("defaults on, survives restart", async () => {
    const { storage, area, disk, delayNextWrite } = fixture("old.test");
    assert.equal((await storage.read()).incognitoAutoMute, true);
    const saving = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    delayNextWrite(() => {
      saving.resolve();
      return release.promise;
    });
    const preference = storage.setIncognitoAutoMute(false);
    const rules = storage.update(() => "new.test");
    await saving.promise;
    assert.equal(disk().incognitoAutoMute, undefined);
    assert.ok(storage.isCurrentPolicy("old.test", true, false));
    release.resolve();
    assert.equal((await preference).incognitoAutoMute, false);
    await rules;
    const restarted = createRuleStorage(area, () => {});
    assert.equal((await restarted.read()).text, "new.test");
    assert.ok(restarted.isCurrentPolicy("new.test", false, false));
  });
});

describe("mute all tabs", () => {
  it("defaults off, persists, reconciles", async () => {
    const { storage, area, disk, scopes } = fixture("old.test");
    assert.equal((await storage.read()).muteAll, false);
    assert.equal((await storage.setMuteAll(true)).muteAll, true);
    assert.equal(disk().muteAll, true);
    assert.deepEqual(scopes(), ["all"]);
    const restarted = createRuleStorage(area, () => {});
    assert.equal((await restarted.read()).muteAll, true);
    await storage.setIncognitoAutoMute(false);
    assert.deepEqual(scopes(), ["all", "incognito"]);
    assert.equal(disk().muteAll, true, "Changing one preference keeps the other");
    assert.equal((await storage.read()).muteAll, true);
    await storage.setMuteAll(true);
    assert.equal((await storage.read()).incognitoAutoMute, false);
    assert.ok(storage.isCurrentPolicy("old.test", false, true));
  });
});

describe("failed write", () => {
  it("errors, retries unacknowledged input", async () => {
    const { storage, disk, delayNextWrite } = fixture("# note");
    delayNextWrite(() => {
      throw new Error("quota failure");
    });
    const first = storage.stageEdit(edit("editor", 1, "# note", "# note\nnew"));
    const next = storage.stageEdit(edit("editor", 2, "# note\nnew", "# note\nnew.test", "# note"));
    await assert.rejects(first, /quota failure/u);
    await next;
    const applied = await storage.applyStagedEdit("editor");
    assert.equal(applied.state.text, "# note\nnew.test");
    assert.equal(disk().text, "# note\nnew.test");
  });
});

describe("storage change events", () => {
  it("uses external values, drops old echoes", async () => {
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

  it("ignores an echo missing a default", async () => {
    const { storage, changes } = fixture("old.test");
    await storage.read();
    await storage.setIncognitoAutoMute(false);
    await storage.setMuteAll(true);
    await storage.refresh({
      revision: (await storage.read()).revision,
      text: "old.test",
      incognitoAutoMute: false,
    });
    assert.equal(changes(), 2);
    assert.equal((await storage.read()).muteAll, true);
  });

  it("keeps the revision on a no-op write", async () => {
    const { storage, changes } = fixture("old.test");
    const before = (await storage.read()).revision;
    await storage.update(() => "old.test");
    await storage.stageEdit(edit("popup", 1, "old.test", "old.test"));
    await storage.applyStagedEdit("popup");
    assert.equal((await storage.read()).revision, before);
    assert.equal(changes(), 0);
  });
});

describe("staged edits", () => {
  it("persists without touching active rules", async () => {
    const base = "alpha.test";
    const { storage, area, disk, pending } = fixture(base);
    const staged = await storage.stageEdit(edit("popup", 1, base, `${base}\nbeta.test`));
    assert.deepEqual(staged, { staged: true });
    assert.equal(disk().text, base);
    assert.deepEqual(pending(), {
      popup: {
        sequence: 1,
        base,
        fallbackBase: base,
        contiguous: true,
        text: `${base}\nbeta.test`,
      },
    });

    const applied = await storage.applyStagedEdit("popup");
    assert.equal(applied.applied, true);
    assert.equal(applied.conflict, false);
    assert.equal(disk().text, `${base}\nbeta.test`);
    assert.deepEqual(pending(), {});

    const restarted = createRuleStorage(area, () => {});
    assert.equal((await restarted.read()).text, `${base}\nbeta.test`);
  });
});

describe("replaced staged edit", () => {
  it("saves only the newest text", async () => {
    const base = "alpha.test";
    const { storage, disk, pending } = fixture(base);
    await storage.stageEdit(edit("popup", 1, base, `${base}\nb`));
    await storage.stageEdit(edit("popup", 2, `${base}\nb`, `${base}\nbc`));
    assert.equal(pending().popup.sequence, 2);
    assert.equal(pending().popup.text, `${base}\nbc`);
    await storage.applyStagedEdit("popup");
    assert.equal(disk().text, `${base}\nbc`);
    assert.deepEqual(pending(), {});
  });
});

describe("out-of-order staged edit", () => {
  it("is ignored", async () => {
    const base = "alpha.test";
    const { storage, pending } = fixture(base);
    await storage.stageEdit(edit("popup", 2, base, `${base}\nb`));
    assert.deepEqual(await storage.stageEdit(edit("popup", 1, base, "x")), {
      staged: false,
    });
    assert.equal(pending().popup.sequence, 2);
    assert.deepEqual(await storage.applyStagedEdit("popup"), {
      applied: true,
      state: await storage.read(),
      conflict: false,
    });
  });
});

describe("staged edit continuity", () => {
  it("marks a skipped sequence noncontiguous", async () => {
    const base = "alpha.test";
    const { storage, pending } = fixture(base);
    await storage.stageEdit(edit("popup", 1, base, `${base}\nb`));
    assert.equal(pending().popup.contiguous, true, "Consecutive stages stay contiguous");
    await storage.stageEdit(edit("popup", 3, `${base}\nb`, `${base}\nbc`));
    assert.equal(pending().popup.contiguous, false, "Sequence 2 never landed, so its keystroke is lost");
  });

  it("stays noncontiguous for the burst", async () => {
    const base = "alpha.test";
    const { storage, pending } = fixture(base);
    await storage.stageEdit(edit("popup", 2, base, `${base}\nb`));
    assert.equal(pending().popup.contiguous, false, "A first stage that skips sequence 1 is not contiguous");
    await storage.stageEdit(edit("popup", 3, `${base}\nb`, `${base}\nbc`));
    assert.equal(pending().popup.contiguous, false, "A later consecutive stage cannot restore continuity");
  });

  it("keeps the durable fallback base", async () => {
    const base = "alpha.test";
    const { storage, pending } = fixture(base);
    await storage.stageEdit(edit("popup", 1, base, `${base}\nb`));
    await storage.stageEdit(edit("popup", 3, `${base}\nb`, `${base}\nbc`, "stale.test"));
    assert.equal(pending().popup.base, base, "The merge base stays the text the editor first saw");
    assert.equal(pending().popup.fallbackBase, base, "The fallback stays the durably stored text");
  });
});

describe("staged edit recovery", () => {
  it("applies after restart, no editor open", async () => {
    const base = "alpha.test";
    const { area, storage, disk, pending } = fixture(base);
    await storage.stageEdit(edit("popup", 1, base, `${base}\nbeta.test`));
    const restarted = createRuleStorage(area, () => {});
    assert.deepEqual(await restarted.recoverStagedEdits(), ["popup"]);
    const applied = await restarted.applyStagedEdit("popup");
    assert.equal(applied.applied, true);
    assert.equal(disk().text, `${base}\nbeta.test`);
    assert.deepEqual(pending(), {});
  });
});
describe("conflicting draft", () => {
  it("is kept for review", async () => {
    const base = "alpha.test";
    const { storage, area, disk, pending } = fixture(base);
    await storage.update(() => "changed.test");
    await storage.stageEdit(edit("popup", 1, base, "other.test"));
    const applied = await storage.applyStagedEdit("popup");
    assert.equal(applied.conflict, true);
    assert.equal(disk().text, "changed.test");
    assert.deepEqual(disk().drafts, [{ id: "popup", text: "other.test" }]);
    assert.deepEqual(pending(), {});
    const restarted = createRuleStorage(area, () => {});
    assert.deepEqual((await restarted.read()).drafts, [{ id: "popup", text: "other.test" }]);
  });
});

describe("edit merging", () => {
  it("merges adjacent edits, flags overlaps", () => {
    assert.equal(mergeRuleText("abcd", "Abcd", "abcD"), "AbcD");
    assert.equal(mergeRuleText("abcd", "abd", "abcXd"), "abXd");
    assert.equal(mergeRuleText("abcd", "aXXd", "abYd"), null);
    assert.equal(editTextareaText("a\r\nb\rc\n", "a\nnew\nb\nc\n"), "a\r\nnew\r\nb\rc\n");
    assert.equal(editTextareaText("a\r\nb\rc\n", "a\nc\n"), "a\r\nc\n");
    assert.equal(editTextareaText("a\rb\nc\r\n", "a\n\n\nc\n"), "a\r\r\n\nc\r\n");
  });
});
