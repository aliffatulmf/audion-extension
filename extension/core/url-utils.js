export function parseWebUrl(value) {
  if (typeof value !== "string") {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export const DISPLAY_URL_MAX_LENGTH = 50;

export function truncateUrlForDisplay(value, max = DISPLAY_URL_MAX_LENGTH) {
  if (value.length <= max) {
    return value;
  }
  let cut = value.slice(0, max - 1);
  if (/[\uD800-\uDBFF]$/u.test(cut)) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

export function hostnameKey(hostname) {
  return hostname.toLowerCase().replace(/\.$/, "");
}

export function isIpHostname(hostname) {
  return hostname.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
}

export function parseHostname(value) {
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
  return hostname.split(".").every((label) => /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/.test(label))
    ? hostname
    : null;
}
