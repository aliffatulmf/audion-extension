import assert from "node:assert/strict";
import { compileRules } from "../extension/core/rule-matcher.js";
import { MAX_REGEX_URL_LENGTH } from "../extension/core/regex-safety.js";
import { parseRules } from "../extension/core/rule-parser.js";
import { parseHostname, parseWebUrl } from "../extension/core/url-utils.js";

const matches = (text, url) => compileRules(text).matches(parseWebUrl(url));

describe("normalizes hostname rules and only matches at domain boundaries", () => {
  it("should normalize hostname rules and only match at domain boundaries", () => {
    const rules = compileRules(
      " EXAMPLE.COM. \napi.example.net\nBÜCHER.example\n127.0.0.1\n[::1]"
    );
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

describe("matches normalized URLs exactly, including case, query, fragment, and ports", () => {
  it("should match normalized URLs exactly", () => {
    const absolute = "HTTPS://EXAMPLE.COM:443/a/../Path?q=A#Top";
    assert(matches(absolute, "https://example.com/Path?q=A#Top"));
    for (const url of [
      "http://example.com/Path?q=A#Top",
      "https://example.com/path?q=A#Top",
      "https://example.com/Path?q=a#Top",
      "https://example.com/Path?q=A#top",
      "https://example.com/Path?q=A",
      "https://example.com:444/Path?q=A#Top",
      "https://example.com/Path/?q=A#Top",
    ]) {
      assert(!matches(absolute, url), url);
    }
    assert(
      matches("bücher.example:80/api", "http://xn--bcher-kva.example/api")
    );
    assert(
      matches("bücher.example:80/api", "https://xn--bcher-kva.example:80/api")
    );
    assert(!matches("bücher.example:80/api", "https://bücher.example/api"));
    assert(matches("example.com?yes#here", "https://example.com/?yes#here"));
    const redirect = "example.com/redirect?next=https://other.test/path";
    assert(matches(redirect, "http://" + redirect));
    assert(matches(redirect, "https://" + redirect));
  });
});

describe("ignores empty and comment lines and reports invalid rules without blocking valid ones", () => {
  it("should ignore empty and comment lines and report invalid rules without blocking valid ones", () => {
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
    assert(matches(text, "https://example.com"));
    assert(!matches("", "https://example.com"));
  });
});

describe("bounds the reported issue list for large pasted rule sets", () => {
  it("should bound the reported issue list for large pasted rule sets", () => {
    const { issues, issueCount } = parseRules(
      "bad host\n".repeat(500) + "good.test"
    );
    assert.equal(issueCount, 500);
    assert.equal(issues.length, 100);
    assert.equal(issues.at(-1).line, 100);
  });
});

describe("uses the complete URL and resets global and sticky regex state on every evaluation", () => {
  it("should use the complete URL and reset global and sticky regex state on every evaluation", () => {
    for (const flag of ["g", "y", "gi", "gy"]) {
      const rules = compileRules(
        "/^https?:\\/\\/.*\\.example\\.com\\/Path\\?q=1#top/" + flag
      );
      const url = parseWebUrl("https://sub.example.com/Path?q=1#top");
      assert.equal(rules.issues.length, 0);
      for (let i = 0; i < 3; i += 1) assert(rules.matches(url));
      assert(!rules.matches(parseWebUrl("https://sub.example.com/Path?q=1")));
    }
    assert(
      matches(
        "/^https?:\\/\\/example\\.com\\/(?=Path)/",
        "https://example.com/Path"
      )
    );
    assert(!matches("/^example\\.com/", "https://example.com/"));
  });
});

describe("limits high-risk regex structures while leaving domain and URL rules active", () => {
  it("should limit high-risk regex structures while leaving domain and URL rules active", () => {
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
    assert(rules.matches(parseWebUrl("http://example.com")));
    assert(rules.matches(parseWebUrl("http://other.test/Path")));
    const long = parseWebUrl(
      "http://other.test/path/" + "a".repeat(MAX_REGEX_URL_LENGTH)
    );
    assert(!rules.matches(long));
    assert(matches(long.href, long.href));
    const limit = compileRules(
      Array.from({ length: 33 }, (_, index) => "/rule" + index + "/").join("\n")
    );
    assert.deepEqual(
      limit.issues.map(({ line }) => line),
      [33]
    );
  });
});

describe("membership stays distinct from rule matches and toggles remove equivalent lines", () => {
  it("should have membership stay distinct from rule matches and toggles remove equivalent lines", () => {
    const url = parseWebUrl("https://shop.example.com/a?x=1#hi");
    const text =
      " # Keep  \r\nexample.com\r\n shop.example.com/a?x=1#hi \r\nHTTPS://SHOP.EXAMPLE.COM:443/a?x=1#hi\r\n";
    const rules = compileRules(text);
    assert.deepEqual(rules.membership(url), {
      hostname: false,
      url: true,
      canToggleHostname: true,
    });
    const removed = rules.setMembership("url", url, false);
    assert.equal(removed, " # Keep  \r\nexample.com\r\n");
    assert(compileRules(removed).matches(url));
    assert(
      !compileRules(removed).membership(
        parseWebUrl("http://shop.example.com/a?x=1#hi")
      ).url
    );
    assert.equal(rules.setMembership("url", url, true), text);
    const added = rules.setMembership("hostname", url, true);
    assert(added.endsWith("\r\nshop.example.com"));
    assert.equal(
      compileRules(added).setMembership("hostname", url, false),
      text
    );
  });
});
