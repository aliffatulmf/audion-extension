import assert from "node:assert/strict";

import { MAX_REGEX_PATTERN_LENGTH, regexSafetyIssue } from "../extension/core/regex-safety.ts";
import { parseRules } from "../extension/core/rule-parser.ts";

const TYPES = "Regex safety checks require the pattern and its flags as strings.";
const LENGTH = `Regex patterns are limited to ${MAX_REGEX_PATTERN_LENGTH} characters.`;
const FLAGS = "This regex uses flags outside the supported safety limits.";
const SYNTAX = "This regex group syntax is outside the supported safety limits.";
const UNCLOSED = "This regex closes a group that was never opened.";
const REPETITION = "This regex contains a repetition with excessive backtracking risk.";
const RANGE = "This regex contains a repetition range that is outside the supported safety limits.";
const ANCHOR = "Start regexes with unbounded repetition at ^, or use the sticky y flag.";
const CHOICES = "This regex combines too many backtracking choices. Simplify or split it.";

// Patterns that must survive the guard, including the shapes the classic ReDoS
// examples are built from when they are anchored and single-quantified.
const ACCEPTED = [
  "",
  "^",
  "^$",
  "/",
  "^a*$",
  "^a+$",
  "^a?$",
  "^a{1,}$",
  "^a{1,64}$",
  "^a{0,63}$",
  "^((a))*$",
  "^(?:a){1,}$",
  "^()*$",
  "^.*a$",
  "^\\p{L}*$",
  "^[\\p{L}]*$",
  "^[[a-z]--[aeiou]]*$",
  "^()*$",
  "a{1,1}{1,1}",
  "(?=a)",
  "(?<=a)",
  "(?<!a)",
  "(?:a)",
  "^https?:\\/\\/[^/]+\\.example\\.com\\/path\\?q=1#top",
  "^a|^b*",
];

// Every entry must be refused, and refused for the named reason.
const REJECTED: [unknown, unknown, string][] = [
  ["a+", "", ANCHOR],
  ["a*$", "", ANCHOR],
  ["a+()*", "", ANCHOR],
  ["a{0,64}$", "", CHOICES],
  ["()*", "", ANCHOR],
  ["^a+", "m", ANCHOR],
  ["a+", "m", ANCHOR],
  ["^a\\nb+", "m", ANCHOR],
  ["\\d*\\d*$", "", ANCHOR],
  ["a{65}", "", REPETITION],
  ["a{2147483647}", "", REPETITION],
  ["^(?:a{0,64}){0,64}$", "", REPETITION],
  ["^(?:a?){2,}$", "", REPETITION],
  ["^(?:a|)*$", "", REPETITION],
  ["^(?:ab|a)*$", "", REPETITION],
  ["^(\\w+\\s?)*$", "", REPETITION],
  ["^(a|aa)*$", "", REPETITION],
  ["^(a|a)*$", "", REPETITION],
  ["^(a|b){0,64}$", "", REPETITION],
  ["^a{0,64}$", "", CHOICES],
  ["^a{1,64}a{1,64}a{1,64}$", "", CHOICES],
  ["a{5,2}", "", RANGE],
  ["a{2,1}", "", RANGE],
  ["^(?>a)$", "", SYNTAX],
  ["^(?#c)$", "", SYNTAX],
  ["^(?i)a", "", SYNTAX],
  ["^(?s)a$", "", SYNTAX],
  ["^(?P<n>a)", "", SYNTAX],
  ["^(?'n'a)", "", SYNTAX],
  ["\\1", "", "Backreferences are unavailable because their execution cost is unpredictable."],
  ["\\k<n>", "", "Backreferences are unavailable because their execution cost is unpredictable."],
  ["[\\q{a|b}]", "v", "Unicode sets containing string alternatives are outside the regex safety limits."],
];

// Hostile input the scanner must survive without throwing: it renders its result
// as rule text, so a throw would surface as an unhandled error in the popup.
const HOSTILE = [
  ")",
  "a)",
  "^)",
  "^(a)$)",
  ")".repeat(140),
  "((",
  "(",
  "a{",
  "a{1",
  "a{1,",
  "a{,}",
  "a{,1}",
  "a{99999999999999999999}",
  "a{1,99999999999999999999}",
  "[",
  "[]",
  "[a",
  "\\",
  "a\\",
  "^\\u{",
  "^\\p{",
  "^[\\p{L]a}*$",
  "^\\u{4]1}$",
  "*",
  "+",
  "?",
  "a**",
  "a*+",
  "a???",
  "{2,3}",
  "|",
  "||",
  "(|)",
  "(?:",
  "(?",
  "(?<",
  "\\k",
  String.raw`[\q{a}]`,
];

describe("regex safety input guards", () => {
  it("requires strings for the pattern and the flags", () => {
    for (const value of [undefined, null, 1, {}, [], /a/, Symbol("a")]) {
      assert.equal(regexSafetyIssue(value, ""), TYPES, String(value));
      assert.equal(regexSafetyIssue("a", value), TYPES, String(value));
    }
    assert.equal(regexSafetyIssue("", ""), null);
    assert.equal(regexSafetyIssue("", "gimsuy"), null);
  });

  it("caps the pattern length at the limit and one past it", () => {
    assert.equal(regexSafetyIssue(`^a{${"0".repeat(MAX_REGEX_PATTERN_LENGTH - 8)}}$`, ""), null);
    assert.equal(regexSafetyIssue("a".repeat(MAX_REGEX_PATTERN_LENGTH), ""), null);
    assert.equal(regexSafetyIssue("a".repeat(MAX_REGEX_PATTERN_LENGTH + 1), ""), LENGTH);
  });

  it("refuses flags outside the supported set", () => {
    assert.equal(regexSafetyIssue("^a$", "di"), null);
    // The guard checks the flag charset only; `new RegExp` rejects duplicates.
    assert.equal(regexSafetyIssue("^a$", "gg"), null);
    for (const flags of ["x", "l", "e", "Y", " ", "-", "G"]) {
      assert.equal(regexSafetyIssue("^a$", flags), FLAGS, flags);
    }
  });

  it("closes groups that were never opened", () => {
    assert.equal(regexSafetyIssue(")", ""), UNCLOSED);
    assert.equal(regexSafetyIssue("a)", ""), UNCLOSED);
    assert.equal(regexSafetyIssue("^(a)$)", ""), UNCLOSED);
    assert.equal(regexSafetyIssue(")".repeat(140), ""), UNCLOSED);
    assert.equal(regexSafetyIssue("^(a)$", ""), null);
  });
});

describe("regex safety accept set", () => {
  it("accepts the patterns the safety model relies on", () => {
    for (const pattern of ACCEPTED) {
      assert.equal(regexSafetyIssue(pattern, ""), null, pattern);
    }
  });

  it("accepts unanchored unbounded repetition when the sticky flag pins the start", () => {
    assert.equal(regexSafetyIssue("a+", "y"), null);
    assert.equal(regexSafetyIssue("a*", "y"), null);
    assert.equal(regexSafetyIssue("a", "y"), null);
    assert.equal(regexSafetyIssue("^a|^b*", ""), null);
  });
});

describe("regex safety reject set", () => {
  it("reports the documented reason for each unsafe pattern", () => {
    for (const [pattern, flags, message] of REJECTED) {
      assert.equal(regexSafetyIssue(pattern, flags), message, `${pattern} with /${flags}`);
    }
  });
});

describe("regex safety repetition arithmetic", () => {
  it("treats the choice ceiling as exact at the boundary", () => {
    assert.equal(regexSafetyIssue("^a{0,63}$", ""), null);
    assert.equal(regexSafetyIssue("^a{0,64}$", ""), CHOICES);
    assert.equal(regexSafetyIssue("^a{1,64}$", ""), null);
    assert.equal(regexSafetyIssue("^a{1,1}$", ""), null);
  });

  it("keeps a saturated accumulator above every ceiling", () => {
    const siblings = (count: number): string => new Array(count).fill("a{1,64}").join("");
    assert.equal(regexSafetyIssue(`^${siblings(1)}$`, ""), null);
    assert.equal(regexSafetyIssue(`^${siblings(2)}$`, ""), CHOICES);
    assert.equal(regexSafetyIssue(`^${siblings(3)}$`, ""), CHOICES);
    assert.equal(regexSafetyIssue(`^${siblings(20)}$`, ""), CHOICES);
    assert.equal(regexSafetyIssue(`^${"()".repeat(120)}$`, ""), null);
  });

  it("refuses a reversed range instead of letting it deflate the count", () => {
    assert.equal(regexSafetyIssue("^(?:a{5,2}){1,}$", ""), RANGE);
    assert.equal(regexSafetyIssue("^a{5,2}a{5,2}$", ""), RANGE);
  });

  it("keeps the anchor verdict ahead of the choice verdict", () => {
    assert.equal(regexSafetyIssue("a+()*", ""), ANCHOR);
    assert.equal(regexSafetyIssue("^a+()*$", ""), CHOICES);
  });
});

describe("regex safety verdict stability", () => {
  it("returns the same verdict for repeated and interleaved calls", () => {
    const corpus: [unknown, unknown][] = [
      ...ACCEPTED.map((pattern): [unknown, unknown] => [pattern, ""]),
      ...REJECTED.map(([pattern, flags]): [unknown, unknown] => [pattern, flags]),
    ];
    const baseline = corpus.map(([pattern, flags]) => regexSafetyIssue(pattern, flags));
    for (let round = 0; round < 3; round += 1) {
      assert.deepEqual(
        corpus.map(([pattern, flags]) => regexSafetyIssue(pattern, flags)),
        baseline
      );
    }
  });

  it("never throws and always answers with a string or null", () => {
    for (const entry of HOSTILE) {
      const verdict = regexSafetyIssue(entry, "");
      assert.ok(verdict === null || typeof verdict === "string", String(entry));
    }
  });
});

describe("regex safety in the rule parser", () => {
  it("drops the unsafe lines and reports each against its own line", () => {
    const text = ["example.com", "/a{5,2}/", "/^(?:a|)*$/", "/a+/"].join("\n");
    const { lines, issues, issueCount } = parseRules(text);
    assert.deepEqual(
      lines.map((line) => line.kind),
      ["hostname"]
    );
    assert.equal(issueCount, 3);
    assert.deepEqual(
      issues.map((issue) => issue.line),
      [2, 3, 4]
    );
    // The parser compiles first, so the reversed range never reaches the guard.
    assert.equal(issues[0]?.message, "Invalid JavaScript regex pattern or flags.");
    assert.equal(issues[1]?.message, REPETITION);
    assert.equal(issues[2]?.message, ANCHOR);
  });

  it("keeps a safe regex rule and caps it at the pattern limit", () => {
    const safe = "/^https?:\\/\\/[^/]+\\.example\\.com\\/path\\?q=1#top/";
    const { lines, issueCount } = parseRules(safe);
    assert.equal(issueCount, 0);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.kind, "regex");

    const long = `/${"a".repeat(MAX_REGEX_PATTERN_LENGTH + 1)}/`;
    assert.equal(parseRules(long).issues[0]?.message, LENGTH);
  });
});
