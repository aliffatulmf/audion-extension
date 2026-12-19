import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import { MAX_REGEX_RULES } from "../extension/core/regex-safety.ts";
import { compileRules } from "../extension/core/rule-matcher.ts";
import { parseWebUrl } from "../extension/core/url-utils.ts";

const RULE_COUNTS = [100, 1000, 5000];
const MATCH_POSITIONS = ["early", "late-regex", "no-match"];
const SAMPLES = 7;
const MIN_SAMPLE_MS = 10;
const MAX_NORMALIZED_GROWTH = 4;
const REGEX_SHARE = 0.005;

let sink = 0;

const median = (run: () => void): number => {
  let iterations = 1;
  for (;;) {
    const start = performance.now();
    for (let index = 0; index < iterations; index += 1) {
      run();
    }
    if (performance.now() - start >= MIN_SAMPLE_MS) {
      break;
    }
    assert.ok(iterations < 1_000_000, "Timing calibration did not settle");
    iterations *= 2;
  }

  const samples: number[] = [];
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const start = performance.now();
    for (let index = 0; index < iterations; index += 1) {
      run();
    }
    samples.push((performance.now() - start) / iterations);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(SAMPLES / 2)] as number;
};

const fixture = (count: number) => {
  const regexCount = Math.max(1, Math.round(count * REGEX_SHARE));
  assert.ok(regexCount <= MAX_REGEX_RULES, "Fixture exceeds the regex rule cap");
  const urlCount = regexCount;
  const hostnameCount = count - regexCount - urlCount;

  const lines = ["early.example"];
  for (let index = 1; index < hostnameCount; index += 1) {
    lines.push(`site${index}.example`);
  }
  for (let index = 0; index < urlCount; index += 1) {
    lines.push(`https://url${index}.example/page`);
  }
  for (let index = 0; index < regexCount; index += 1) {
    lines.push(`/^https?:\\/\\/late\\.test\\/podcast\\/episode-\\d+-r${index}\\.mp3$/i`);
  }

  const urls: Record<string, URL | null> = {
    early: parseWebUrl("https://early.example/"),
    "late-regex": parseWebUrl(`https://late.test/podcast/episode-42-r${regexCount - 1}.mp3`),
    "no-match": parseWebUrl("https://unmatched.test/clip"),
  };

  return {
    count,
    text: lines.join("\n"),
    urls,
  };
};

describe("performance", function () {
  this.timeout(120_000);

  const fixtures = RULE_COUNTS.map(fixture);

  it("reports parse and compile cost", () => {
    const rows: { count: number; ms: number }[] = [];
    for (const { count, text } of fixtures) {
      assert.equal(compileRules(text).issueCount, 0, "Fixture rules must be valid");
      rows.push({
        count,
        ms: median(() => {
          sink += compileRules(text).issueCount;
        }),
      });
    }

    console.log("\nParse and compile (median ms per compile)");
    for (const { count, ms } of rows) {
      console.log(`${count} rules: ${ms.toFixed(3)} ms`);
    }
  });

  it("keeps matching cost bounded", () => {
    for (const position of MATCH_POSITIONS) {
      const perSize = fixtures.map(({ count, text, urls }) => {
        const rules = compileRules(text);
        const url = urls[position];
        assert.equal(
          rules.matches(url),
          position !== "no-match",
          `Fixture must produce the expected ${position} result`
        );
        return {
          count,
          ms: median(() => {
            sink += rules.matches(url) ? 1 : 0;
          }),
        };
      });

      console.log(`\nMatching ${position} (median ms per match)`);
      for (const { count, ms } of perSize) {
        console.log(`${count} rules: ${ms.toFixed(6)} ms`);
      }

      const smallest = perSize.at(0);
      const largest = perSize.at(-1);
      if (!smallest || !largest) {
        throw new Error("The fixture list is empty.");
      }
      const normalizedGrowth = largest.ms / largest.count / (smallest.ms / smallest.count);
      assert.ok(
        normalizedGrowth <= MAX_NORMALIZED_GROWTH,
        `${position} per-rule cost grew ${normalizedGrowth.toFixed(2)}× from ${
          RULE_COUNTS[0]
        } to ${RULE_COUNTS.at(-1)} rules`
      );
    }

    assert.ok(sink >= 0);
  });
});
