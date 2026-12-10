import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { compileRules } from "../extension/core/rule-matcher.js";
import { MAX_REGEX_RULES } from "../extension/core/regex-safety.js";
import { parseWebUrl } from "../extension/core/url-utils.js";

// opt-in benchmark: run with `npm run test:performance` on a quiet machine.
const RULE_COUNTS = [100, 1_000, 5_000];
const MATCH_POSITIONS = ["early", "late-regex", "no-match"];
const SAMPLES = 7;
const MIN_SAMPLE_MS = 10;
const MAX_NORMALIZED_GROWTH = 4;
const REGEX_SHARE = 0.005;

let sink = 0;

function median(run) {
  let iterations = 1;
  for (;;) {
    const start = performance.now();
    for (let index = 0; index < iterations; index += 1) run();
    if (performance.now() - start >= MIN_SAMPLE_MS) break;
    assert(iterations < 1_000_000, "Timing calibration did not settle");
    iterations *= 2;
  }

  const samples = [];
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const start = performance.now();
    for (let index = 0; index < iterations; index += 1) run();
    samples.push((performance.now() - start) / iterations);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(SAMPLES / 2)];
}

// Keep the rule mix proportional so per-rule cost stays comparable across sizes.
function fixture(count) {
  const regexCount = Math.max(1, Math.round(count * REGEX_SHARE));
  assert(regexCount <= MAX_REGEX_RULES, "Fixture exceeds the regex rule cap");
  const urlCount = regexCount;
  const hostnameCount = count - regexCount - urlCount;

  const lines = ["early.example"];
  for (let index = 1; index < hostnameCount; index += 1)
    lines.push("site" + index + ".example");
  for (let index = 0; index < urlCount; index += 1)
    lines.push("https://url" + index + ".example/page");
  for (let index = 0; index < regexCount; index += 1)
    lines.push(
      "/^https?:\\/\\/late\\.test\\/podcast\\/episode-\\d+-r" +
        index +
        "\\.mp3$/i"
    );

  return {
    count,
    text: lines.join("\n"),
    urls: {
      early: parseWebUrl("https://early.example/"),
      "late-regex": parseWebUrl(
        "https://late.test/podcast/episode-42-r" + (regexCount - 1) + ".mp3"
      ),
      "no-match": parseWebUrl("https://unmatched.test/clip"),
    },
  };
}

describe("rule engine performance", function () {
  this.timeout(120_000);

  const fixtures = RULE_COUNTS.map(fixture);

  it("reports parse and compile cost for proportional rule sets", function () {
    const rows = [];
    for (const { count, text } of fixtures) {
      assert.equal(
        compileRules(text).issueCount,
        0,
        "Fixture rules must be valid"
      );
      rows.push({
        count,
        ms: median(() => {
          sink += compileRules(text).issueCount;
        }),
      });
    }

    // Reported only: parsing cost is informational, not a guardrail.
    console.log("\nParse and compile (median ms per compile)");
    for (const { count, ms } of rows)
      console.log(count + " rules: " + ms.toFixed(3) + " ms");
  });

  it("keeps normalized matching cost bounded across rule-set sizes", function () {
    for (const position of MATCH_POSITIONS) {
      const perSize = fixtures.map(({ count, text, urls }) => {
        const rules = compileRules(text);
        const url = urls[position];
        assert.equal(
          rules.matches(url),
          position !== "no-match",
          "Fixture must produce the expected " + position + " result"
        );
        return {
          count,
          ms: median(() => {
            sink += rules.matches(url) ? 1 : 0;
          }),
        };
      });

      console.log("\nMatching " + position + " (median ms per match)");
      for (const { count, ms } of perSize)
        console.log(count + " rules: " + ms.toFixed(6) + " ms");

      const normalizedGrowth =
        perSize.at(-1).ms /
        perSize.at(-1).count /
        (perSize[0].ms / perSize[0].count);
      assert(
        normalizedGrowth <= MAX_NORMALIZED_GROWTH,
        position +
          " per-rule cost grew " +
          normalizedGrowth.toFixed(2) +
          "× from " +
          RULE_COUNTS[0] +
          " to " +
          RULE_COUNTS.at(-1) +
          " rules"
      );
    }

    assert(sink >= 0);
  });
});
