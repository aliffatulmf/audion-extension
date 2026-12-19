export const parseWebUrl = (value: unknown): URL | null => {
  if (typeof value !== "string") {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
};

export const DISPLAY_URL_MAX_LENGTH = 50;

export const truncateUrlForDisplay = (value: string, max = DISPLAY_URL_MAX_LENGTH): string => {
  if (value.length <= max) {
    return value;
  }
  let cut = value.slice(0, max - 1);
  if (/[\uD800-\uDBFF]$/u.test(cut)) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
};

export const hostnameKey = (hostname: string): string => hostname.toLowerCase().replace(/\.$/u, "");

export const isIpHostname = (hostname: string): boolean =>
  hostname.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/u.test(hostname);

export const parseHostname = (value: string): string | null => {
  if (/[\s/%\\?#@]/u.test(value)) {
    return null;
  }
  const url = parseWebUrl(`http://${value}`);
  if (!url || (value.includes(":") && !value.endsWith("]"))) {
    return null;
  }

  const hostname = hostnameKey(url.hostname);
  if (isIpHostname(hostname)) {
    return hostname;
  }
  return hostname.split(".").every((label) => /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/u.test(label))
    ? hostname
    : null;
};
