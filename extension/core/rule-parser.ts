import { MAX_REGEX_PATTERN_LENGTH, MAX_REGEX_RULES, regexSafetyIssue } from "./regex-safety.ts";
import { parseHostname, parseWebUrl } from "./url-utils.ts";

const MAX_REPORTED_ISSUES = 100;

export interface HostnameRule {
  kind: "hostname";
  hostname: string;
  key: string;
}

export interface UrlRule {
  kind: "url";
  urls: string[];
  key: string;
}

export interface RegexRule {
  kind: "regex";
  expression: RegExp;
  key: string;
}

export interface ExcludeHostnameRule {
  kind: "exclude-hostname";
  hostname: string;
  key: string;
}

export interface ExcludeUrlRule {
  kind: "exclude-url";
  urls: string[];
  key: string;
}

export type Rule = HostnameRule | UrlRule | RegexRule | ExcludeHostnameRule | ExcludeUrlRule;

export type ParsedRule = Rule & { index: number };

export interface RuleIssue {
  line: number;
  message: string;
}

export interface ParsedRules {
  lines: ParsedRule[];
  issues: RuleIssue[];
  issueCount: number;
}

const parseExclusion = (value: string): ExcludeHostnameRule | ExcludeUrlRule => {
  const target = value.slice(1).trim();
  if (target.startsWith("/")) {
    throw new Error("Regex exclusions are not supported. Use !example.com or !https://example.com/path.");
  }
  if (!target || target.startsWith("!")) {
    throw new Error("Enter a valid exclusion: !example.com or !https://example.com/path.");
  }
  let rule: Rule;
  try {
    rule = parseRule(target);
  } catch {
    throw new Error("Enter a valid exclusion: !example.com or !https://example.com/path.");
  }
  if (rule.kind === "hostname") {
    return { kind: "exclude-hostname", hostname: rule.hostname, key: rule.hostname };
  }
  if (rule.kind === "url") {
    return { kind: "exclude-url", urls: rule.urls, key: rule.key };
  }
  throw new Error("Enter a valid exclusion: !example.com or !https://example.com/path.");
};

const parseRegexRule = (value: string): RegexRule => {
  const end = value.lastIndexOf("/");
  if (end === 0) {
    throw new Error("Close the regex with a slash, as in /pattern/i.");
  }
  const pattern = value.slice(1, end);
  const flags = value.slice(end + 1);
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    throw new Error(`Regex patterns are limited to ${MAX_REGEX_PATTERN_LENGTH} characters.`);
  }
  if (flags.length > 8) {
    throw new Error("Invalid JavaScript regex flags.");
  }
  let expression: RegExp;
  try {
    expression = new RegExp(pattern, flags);
  } catch {
    throw new Error("Invalid JavaScript regex pattern or flags.");
  }
  const issue = regexSafetyIssue(pattern, expression.flags);
  if (issue) {
    throw new Error(issue);
  }
  return { kind: "regex", expression, key: expression.toString() };
};

const parseRule = (value: string): Rule => {
  if (value.startsWith("!")) {
    return parseExclusion(value);
  }
  if (value.startsWith("/")) {
    return parseRegexRule(value);
  }

  const lower = value.toLowerCase();
  if (lower.startsWith("http://") || lower.startsWith("https://")) {
    const authority = value.slice(value.indexOf("://") + 3);
    const url = parseWebUrl(value);
    if (!url || /^[\s/\\?#]/u.test(authority)) {
      throw new Error("Enter a valid HTTP or HTTPS URL.");
    }
    return { kind: "url", urls: [url.href], key: url.href };
  }

  const schemeEnd = value.indexOf("://");
  if (schemeEnd > 0 && /^[a-z][a-z0-9+.-]*$/iu.test(value.slice(0, schemeEnd))) {
    throw new Error("Use an HTTP or HTTPS address.");
  }
  if (/[/?#\\]/u.test(value) || (value.includes(":") && !value.endsWith("]"))) {
    const http = parseWebUrl(`http://${value}`);
    const https = parseWebUrl(`https://${value}`);
    if (!http || !https || /^[\s\\?#]/u.test(value)) {
      throw new Error("Enter a valid scheme-less URL.");
    }
    return {
      kind: "url",
      urls: [http.href, https.href],
      key: `${http.href}\n${https.href}`,
    };
  }

  const hostname = parseHostname(value);
  if (!hostname) {
    throw new Error("Enter a valid hostname, URL, or /regex/flags.");
  }
  return { kind: "hostname", hostname, key: hostname };
};

export const parseRules = (text: string): ParsedRules => {
  const lines: ParsedRule[] = [];
  const issues: RuleIssue[] = [];
  const regexKeys = new Set<string>();
  let issueCount = 0;

  for (const [index, raw] of text.split(/\r\n|\n|\r/u).entries()) {
    const value = raw.trim();
    if (!value || value.startsWith("#")) {
      continue;
    }
    try {
      const rule = parseRule(value);
      if (rule.kind === "regex" && !regexKeys.has(rule.key)) {
        if (regexKeys.size >= MAX_REGEX_RULES) {
          throw new Error(`Only the first ${MAX_REGEX_RULES} distinct regex rules are active.`);
        }
        regexKeys.add(rule.key);
      }
      lines.push({ index, ...rule });
    } catch (error) {
      issueCount += 1;
      if (issues.length < MAX_REPORTED_ISSUES) {
        issues.push({ line: index + 1, message: (error as Error).message });
      }
    }
  }

  return { lines, issues, issueCount };
};
