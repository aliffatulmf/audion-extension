import { MAX_REGEX_URL_LENGTH } from "./regex-safety.js";
import { parseRules } from "./rule-parser.js";
import { hostnameKey, isIpHostname, parseHostname } from "./url-utils.js";

export function compileRules(text) {
  const { lines, issues, issueCount } = parseRules(text);
  const hostnames = new Set();
  const urls = new Set();
  const regexes = new Map();

  for (const rule of lines) {
    if (rule.kind === "hostname") {
      hostnames.add(rule.hostname);
    }
    if (rule.kind === "url") {
      for (const url of rule.urls) {
        urls.add(url);
      }
    }
    if (rule.kind === "regex") {
      regexes.set(rule.key, rule.expression);
    }
  }

  function matchesDomainOrUrl(url) {
    if (!url) {
      return false;
    }
    if (urls.has(url.href)) {
      return true;
    }

    let host = hostnameKey(url.hostname);
    while (host) {
      if (hostnames.has(host)) {
        return true;
      }
      const dot = host.indexOf(".");
      if (dot === -1 || isIpHostname(host)) {
        break;
      }
      host = host.slice(dot + 1);
    }

    return false;
  }

  function matches(url) {
    if (matchesDomainOrUrl(url)) {
      return true;
    }
    if (!url || url.href.length > MAX_REGEX_URL_LENGTH) {
      return false;
    }
    for (const expression of regexes.values()) {
      expression.lastIndex = 0;
      if (expression.test(url.href)) {
        return true;
      }
    }
    return false;
  }

  function membership(url) {
    return {
      hostname: Boolean(url && hostnames.has(hostnameKey(url.hostname))),
      url: Boolean(url && urls.has(url.href)),
      canToggleHostname: Boolean(url && parseHostname(url.hostname)),
    };
  }

  return { issues, issueCount, matches, matchesDomainOrUrl, membership };
}

export function setRuleMembership(text, kind, url, enabled) {
  if (!url) {
    return text;
  }
  const target = kind === "hostname" ? parseHostname(url.hostname) : url.href;
  if (!target) {
    return text;
  }
  const matchingLines = new Set(
    parseRules(text)
      .lines.filter(
        (rule) =>
          rule.kind === kind && (kind === "hostname" ? rule.hostname === target : rule.urls.includes(target))
      )
      .map(({ index }) => index)
  );

  if (enabled && matchingLines.size === 0) {
    const separator = text.match(/\r\n|\n|\r/u)?.[0] ?? "\n";
    return text + (text && !/[\r\n]$/u.test(text) ? separator : "") + target;
  }
  if (enabled || matchingLines.size === 0) {
    return text;
  }

  const segments = text.split(/(\r\n|\n|\r)/u);
  let result = "";
  for (let index = 0; index < segments.length; index += 2) {
    if (!matchingLines.has(index / 2)) {
      result += segments[index] + (segments[index + 1] ?? "");
    }
  }
  return result;
}
