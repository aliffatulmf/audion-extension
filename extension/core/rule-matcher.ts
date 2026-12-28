import { MAX_REGEX_URL_LENGTH } from "./regex-safety.ts";
import { parseRules } from "./rule-parser.ts";
import type { RuleIssue } from "./rule-parser.ts";
import { hostnameKey, isIpHostname, parseHostname } from "./url-utils.ts";

export type MembershipKind = "hostname" | "url" | "exclude-hostname" | "exclude-url";

export interface RuleMembership {
  hostname: boolean;
  url: boolean;
  canToggleHostname: boolean;
  excludeHostname: boolean;
  excludeUrl: boolean;
  excluded: boolean;
}

export interface CompiledRules {
  issues: RuleIssue[];
  issueCount: number;
  matches: (url: URL | null | undefined) => boolean;
  matchesDomainOrUrl: (url: URL | null | undefined) => boolean;
  excluded: (url: URL | null | undefined) => boolean;
  membership: (url: URL | null | undefined) => RuleMembership;
}

const hostnameMatches = (url: URL, candidates: Set<string>): boolean => {
  let host = hostnameKey(url.hostname);
  while (host) {
    if (candidates.has(host)) {
      return true;
    }
    const dot = host.indexOf(".");
    if (dot === -1 || isIpHostname(host)) {
      break;
    }
    host = host.slice(dot + 1);
  }
  return false;
};

export const compileRules = (text: string): CompiledRules => {
  const { lines, issues, issueCount } = parseRules(text);
  const hostnames = new Set<string>();
  const urls = new Set<string>();
  const regexes = new Map<string, RegExp>();
  const excludedHostnames = new Set<string>();
  const excludedUrls = new Set<string>();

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
    if (rule.kind === "exclude-hostname") {
      excludedHostnames.add(rule.hostname);
    }
    if (rule.kind === "exclude-url") {
      for (const url of rule.urls) {
        excludedUrls.add(url);
      }
    }
  }

  const excluded = (url: URL | null | undefined): boolean => {
    if (!url) {
      return false;
    }
    return excludedUrls.has(url.href) || hostnameMatches(url, excludedHostnames);
  };

  const matchesDomainOrUrl = (url: URL | null | undefined): boolean => {
    if (!url || excluded(url)) {
      return false;
    }
    if (urls.has(url.href)) {
      return true;
    }
    return hostnameMatches(url, hostnames);
  };

  const matches = (url: URL | null | undefined): boolean => {
    if (excluded(url)) {
      return false;
    }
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
  };

  const membership = (url: URL | null | undefined): RuleMembership => ({
    hostname: Boolean(url && hostnames.has(hostnameKey(url.hostname))),
    url: Boolean(url && urls.has(url.href)),
    canToggleHostname: Boolean(url && parseHostname(url.hostname)),
    excludeHostname: Boolean(url && excludedHostnames.has(hostnameKey(url.hostname))),
    excludeUrl: Boolean(url && excludedUrls.has(url.href)),
    excluded: excluded(url),
  });

  return { issues, issueCount, matches, matchesDomainOrUrl, excluded, membership };
};

export const setRuleMembership = (
  text: string,
  kind: MembershipKind,
  url: URL | null | undefined,
  enabled: boolean
): string => {
  if (!url) {
    return text;
  }
  const isHostnameKind = kind === "hostname" || kind === "exclude-hostname";
  const target = isHostnameKind ? parseHostname(url.hostname) : url.href;
  if (!target) {
    return text;
  }
  const matchingLines = new Set(
    parseRules(text)
      .lines.filter((rule) => {
        if (rule.kind !== kind) {
          return false;
        }
        if (rule.kind === "hostname" || rule.kind === "exclude-hostname") {
          return rule.hostname === target;
        }
        return rule.urls.includes(target);
      })
      .map(({ index }) => index)
  );

  if (enabled && matchingLines.size === 0) {
    const separator = text.match(/\r\n|\n|\r/u)?.[0] ?? "\n";
    const prefix = kind === "exclude-hostname" || kind === "exclude-url" ? "!" : "";
    return text + (text && !/[\r\n]$/u.test(text) ? separator : "") + prefix + target;
  }
  if (enabled || matchingLines.size === 0) {
    return text;
  }

  const segments = text.split(/(?<lineBreak>\r\n|\n|\r)/u);
  let result = "";
  for (let index = 0; index < segments.length; index += 2) {
    if (!matchingLines.has(index / 2)) {
      result += segments[index] + (segments[index + 1] ?? "");
    }
  }
  return result;
};
