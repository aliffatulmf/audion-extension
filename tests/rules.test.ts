import assert from "node:assert/strict";

import { MAX_REGEX_URL_LENGTH } from "../extension/core/regex-safety.ts";
import { compileRules, setRuleMembership } from "../extension/core/rule-matcher.ts";
import { parseRules } from "../extension/core/rule-parser.ts";
import {
  DISPLAY_URL_MAX_LENGTH,
  parseHostname,
  parseWebUrl,
  truncateUrlForDisplay,
} from "../extension/core/url-utils.ts";

const matches = (text: string, url: string): boolean => compileRules(text).matches(parseWebUrl(url));

describe("hostname rules", () => {
  it("restores mutes for subdomains but leaves regex-only matches unlocked", () => {
    const rules = compileRules("quiet.test\n/episode/");
    assert.equal(rules.matchesDomainOrUrl(parseWebUrl("https://a.b.quiet.test/")), true);
    const regexOnly = parseWebUrl("https://notquiet.test/episode");
    assert.equal(rules.matches(regexOnly), true);
    assert.equal(rules.matchesDomainOrUrl(regexOnly), false);
  });

  it("normalizes and matches at domain boundaries", () => {
    const rules = compileRules(" EXAMPLE.COM. \napi.example.net\nBÜCHER.example\n127.0.0.1\n[::1]");
    for (const url of [
      "https://example.com",
      "http://www.example.com.",
      "https://a.b.example.com:9020",
      "https://other.api.example.net",
      "https://xn--bcher-kva.example",
      "http://127.1",
      "http://[0:0::1]",
    ]) {
      assert.equal(rules.matches(parseWebUrl(url)), true, url);
    }
    for (const url of [
      "https://fakeexample.com",
      "https://example.com.evil.org",
      "https://example.net",
      "http://a.127.0.0.1",
      "http://[::2]",
      "file:///example.com",
    ]) {
      assert.equal(rules.matches(parseWebUrl(url)), false, url);
    }
    assert.equal(parseHostname("localhost"), "localhost");
    assert.equal(parseHostname("example..com"), null);
    assert.equal(parseHostname("user@example.com"), null);
    assert.equal(parseHostname("example.com:80"), null);
    assert.equal(parseWebUrl("browser://settings"), null);
  });
});

describe("exact URL matching", () => {
  it("matches case, query, fragment, port", () => {
    const absolute = "HTTPS://EXAMPLE.COM:443/a/../Path?q=A#Top";
    assert.ok(matches(absolute, "https://example.com/Path?q=A#Top"));
    for (const url of [
      "http://example.com/Path?q=A#Top",
      "https://example.com/path?q=A#Top",
      "https://example.com/Path?q=a#Top",
      "https://example.com/Path?q=A#top",
      "https://example.com/Path?q=A",
      "https://example.com:444/Path?q=A#Top",
      "https://example.com/Path/?q=A#Top",
    ]) {
      assert.ok(!matches(absolute, url), url);
    }
    assert.ok(matches("bücher.example:80/api", "http://xn--bcher-kva.example/api"));
    assert.ok(matches("bücher.example:80/api", "https://xn--bcher-kva.example:80/api"));
    assert.ok(!matches("bücher.example:80/api", "https://bücher.example/api"));
    assert.ok(matches("example.com?yes#here", "https://example.com/?yes#here"));
    const redirect = "example.com/redirect?next=https://other.test/path";
    assert.ok(matches(redirect, `http://${redirect}`));
    assert.ok(matches(redirect, `https://${redirect}`));
  });
});

describe("invalid rules", () => {
  it("skips blanks and comments, keeps rules", () => {
    const text =
      " \r\n  # work\r\nexample.com\r\nexample.com\r\nhttps://\r\n/[/\r\nftp://example.com\r\nbad host\r\n/[a-z]/z";
    const { lines, issues } = parseRules(text);
    assert.deepEqual(
      lines.map(({ key }) => key),
      ["example.com", "example.com"]
    );
    assert.deepEqual(
      issues.map(({ line }) => line),
      [5, 6, 7, 8, 9]
    );
    assert.ok(matches(text, "https://example.com"));
    assert.ok(!matches("", "https://example.com"));
  });
});

describe("issue list bounds", () => {
  it("caps reported issues", () => {
    const { issues, issueCount } = parseRules(`${"bad host\n".repeat(500)}good.test`);
    assert.equal(issueCount, 500);
    assert.equal(issues.length, 100);
    assert.equal(issues.at(-1)?.line, 100);
  });
});

describe("regex state", () => {
  it("matches the whole URL, resets g and y", () => {
    for (const flag of ["g", "y", "gi", "gy"]) {
      const rules = compileRules(`/^https?:\\/\\/.*\\.example\\.com\\/Path\\?q=1#top/${flag}`);
      const url = parseWebUrl("https://sub.example.com/Path?q=1#top");
      assert.equal(rules.issues.length, 0);
      for (let i = 0; i < 3; i += 1) {
        assert.ok(rules.matches(url));
      }
      assert.ok(!rules.matches(parseWebUrl("https://sub.example.com/Path?q=1")));
    }
    assert.ok(matches("/^https?:\\/\\/example\\.com\\/(?=Path)/", "https://example.com/Path"));
    assert.ok(!matches("/^example\\.com/", "https://example.com/"));
  });
});

describe("high-risk regex", () => {
  it("limits risky regex, keeps other rules", () => {
    const text = [
      "/(a+)+$/",
      "/(a|aa)*$/",
      "/a*a*a*$/",
      "/(a)\\1/",
      "/(?:(?:a{64})){64}/",
      "/[\\q{a|aa}]*z/v",
      "/a+a?a?a?b/",
      "/^\\p{(a+)+}$/",
      "example.com",
      "/path/i",
    ].join("\n");
    const rules = compileRules(text);
    assert.deepEqual(
      rules.issues.map(({ line }) => line),
      [1, 2, 3, 4, 5, 6, 7, 8]
    );
    assert.ok(rules.matches(parseWebUrl("http://example.com")));
    assert.ok(rules.matches(parseWebUrl("http://other.test/Path")));
    const long = parseWebUrl(`http://other.test/path/${"a".repeat(MAX_REGEX_URL_LENGTH)}`);
    assert.ok(!rules.matches(long));
    assert.ok(matches(long.href, long.href));
    const limit = compileRules(Array.from({ length: 33 }, (_, index) => `/rule${index}/`).join("\n"));
    assert.deepEqual(
      limit.issues.map(({ line }) => line),
      [33]
    );
  });
});

describe("displayed URL", () => {
  it("bounds the text to 50 characters", () => {
    const short = "https://example.com/a?x=1";
    assert.equal(truncateUrlForDisplay(short), short);
    assert.equal(truncateUrlForDisplay("x".repeat(50)).length, 50);

    const long = `https://example.com/${"a".repeat(400)}?q=${"b".repeat(100)}`;
    const shown = truncateUrlForDisplay(long);
    assert.equal(shown.length, DISPLAY_URL_MAX_LENGTH);
    assert.ok(shown.endsWith("…"));
    assert.ok(long.startsWith(shown.slice(0, -1)));
    assert.equal(truncateUrlForDisplay(long, 10).length, 10);
  });

  it("never splits a surrogate pair", () => {
    const shown = truncateUrlForDisplay(`https://example.com/${"😀".repeat(80)}`, 40);
    assert.equal(shown.length, 39);
    assert.equal(shown.at(-1), "…");
    assert.ok(!/[\uD800-\uDBFF]$/u.test(shown.slice(0, -1)));
  });
});

describe("membership", () => {
  it("is distinct from matching", () => {
    const url = parseWebUrl("https://shop.example.com/a?x=1#hi");
    const text =
      " # Keep  \r\nexample.com\r\n shop.example.com/a?x=1#hi \r\nHTTPS://SHOP.EXAMPLE.COM:443/a?x=1#hi\r\n";
    assert.deepEqual(compileRules(text).membership(url), {
      hostname: false,
      url: true,
      canToggleHostname: true,
    });
    const removed = setRuleMembership(text, "url", url, false);
    assert.equal(removed, " # Keep  \r\nexample.com\r\n");
    assert.ok(compileRules(removed).matches(url));
    assert.ok(!compileRules(removed).membership(parseWebUrl("http://shop.example.com/a?x=1#hi")).url);
    assert.equal(setRuleMembership(text, "url", url, true), text);
    const added = setRuleMembership(text, "hostname", url, true);
    assert.ok(added.endsWith("\r\nshop.example.com"));
    assert.equal(setRuleMembership(added, "hostname", url, false), text);
  });

  it("edits the given text, not a stale compile", () => {
    const url = parseWebUrl("https://alpha.test/path");
    const base = "alpha.test\nbeta.test";
    assert.equal(setRuleMembership(`${base}\ngamma.test`, "hostname", url, false), "beta.test\ngamma.test");
    assert.equal(setRuleMembership("", "url", url, true), "https://alpha.test/path");
    assert.equal(setRuleMembership(base, "hostname", null, true), base);
    assert.equal(setRuleMembership(base, "url", undefined, false), base);
  });
});
