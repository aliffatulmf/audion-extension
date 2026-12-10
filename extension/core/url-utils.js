/** Return a parsed URL only for the schemes Audio Muter supports. */
export function parseWebUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function hostnameKey(hostname) {
  return hostname.toLowerCase().replace(/\.$/, "");
}

export function isIpHostname(hostname) {
  // Native URL parsing canonicalizes IPv4 to dotted decimal and brackets IPv6.
  return hostname.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
}

export function parseHostname(value) {
  if (/[\s/%\\?#@]/u.test(value)) return null;
  const url = parseWebUrl(`http://${value}`);
  if (!url || (value.includes(":") && !value.endsWith("]"))) return null;

  const hostname = hostnameKey(url.hostname);
  if (isIpHostname(hostname)) return hostname;
  return hostname
    .split(".")
    .every((label) => /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/.test(label))
    ? hostname
    : null;
}
