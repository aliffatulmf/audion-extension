import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createPrivateKey, sign } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Readable, Writable } from "node:stream";

import { parseCrx, readZipEntries, signatureMessage, verifyCrx, versionedKeyPath } from "./compile.ts";

const root = resolve(import.meta.dirname, "..");
const extension = resolve(root, "dist", "unpacked");
const SKIPPED_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const PIPE_MESSAGE_TERMINATOR = "\0";
export const BROWSER_CANDIDATES = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
];

interface PickBrowserOptions {
  explicit?: string;
  candidates?: string[];
  exists?: (path: string) => boolean;
}

export const pickBrowser = ({
  explicit,
  candidates = BROWSER_CANDIDATES,
  exists = existsSync,
}: PickBrowserOptions = {}): string | undefined => {
  if (explicit) {
    if (!exists(explicit)) {
      throw new Error(`No browser at ${explicit}; check --browser`);
    }
    return explicit;
  }
  return candidates.find((path) => exists(path));
};

interface ResolveBrowserOptions {
  browser?: string;
  skipBrowser?: boolean;
}

export const resolveBrowser = ({ browser, skipBrowser = false }: ResolveBrowserOptions = {}):
  | string
  | undefined => {
  if (browser) {
    return browser;
  }
  if (skipBrowser) {
    return;
  }
  throw new Error(
    "No Chromium browser found; install Chrome or Edge, pass --browser <path>, or pass --skip-browser to accept the static checks alone"
  );
};

interface ResolveSigningKeyOptions {
  explicit?: string;
  defaultKey?: string;
  exists?: (path: string) => boolean;
}

export const resolveSigningKey = ({
  explicit,
  defaultKey,
  exists = existsSync,
}: ResolveSigningKeyOptions = {}): string => {
  const keyPath = explicit ?? defaultKey;
  if (!keyPath) {
    throw new Error("No signing key path; pass --key or run npm run build first");
  }
  if (!exists(keyPath)) {
    throw new Error(
      `No signing key at ${
        keyPath
      }${explicit ? "; check --key" : "; run npm run build first or pass --skip-chromium"}`
    );
  }
  return keyPath;
};

export const browserLabel = (browser: string): string => {
  const name = basename(browser).toLowerCase();
  if (name === "chrome.exe" || name === "chromium.exe") {
    return "Chrome";
  }
  if (name === "msedge.exe") {
    return "Edge";
  }
  return basename(browser);
};

const note = (label: string, value: string): void => {
  console.log(label.padEnd(22) + value);
};

const sourceFiles = async (directory: string): Promise<Map<string, Buffer>> => {
  const files = new Map<string, Buffer>();
  const artifacts = resolve(directory, "..", "packed");
  for (const entry of await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || SKIPPED_FILES.has(entry.name)) {
      continue;
    }
    const path = resolve(entry.parentPath, entry.name);
    if (path.startsWith(artifacts + sep)) {
      continue;
    }
    const name = relative(directory, path).split(sep).join("/");
    if (name.endsWith(".pem")) {
      continue;
    }
    files.set(name, await readFile(path));
  }
  return files;
};

const maskSignature = (header: Buffer, signature: Buffer): Buffer => {
  const offset = header.indexOf(signature);
  assert.ok(offset !== -1, "Cannot locate the signature inside the CRX header");
  const masked = Buffer.from(header);
  masked.fill(0, offset, offset + signature.length);
  return masked;
};

const packWithChromium = async (browser: string, keyPath: string, workspace: string): Promise<Buffer> => {
  const source = join(workspace, "chromium-source");
  await mkdir(source, { recursive: true });
  for (const [name, data] of await sourceFiles(extension)) {
    await mkdir(dirname(join(source, name)), { recursive: true });
    await writeFile(join(source, name), data);
  }

  const result = spawnSync(
    browser,
    [
      `--pack-extension=${source}`,
      `--pack-extension-key=${keyPath}`,
      `--user-data-dir=${join(workspace, "packer-profile")}`,
      "--no-first-run",
      "--no-default-browser-check",
    ],
    { stdio: "ignore", timeout: 120_000 }
  );
  if (result.error) {
    throw result.error;
  }

  const archive = `${source}.crx`;
  const deadline = Date.now() + 60_000;
  while (!existsSync(archive) && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 250));
  }
  if (!existsSync(archive)) {
    throw new Error("The browser did not produce a CRX for the cross-check");
  }
  return readFile(archive);
};

const crossCheckChromium = async (browser: string, archive: Buffer, keyPath: string): Promise<number> => {
  const workspace = await mkdtemp(join(tmpdir(), "audion-crosscheck-"));
  try {
    const reference = await packWithChromium(browser, keyPath, workspace);
    const ours = parseCrx(archive);
    const theirs = parseCrx(reference);

    assert.equal(theirs.headerLength, ours.headerLength, "CRX header length differs from the browser's");
    assert.deepEqual(theirs.publicKey, ours.publicKey, "CRX public key differs from the browser's");
    assert.deepEqual(theirs.crxId, ours.crxId, "CRX id differs from the browser's");
    assert.deepEqual(
      maskSignature(reference.subarray(12, 12 + theirs.headerLength), theirs.signature!),
      maskSignature(archive.subarray(12, 12 + ours.headerLength), ours.signature!),
      "CRX header differs from the browser's outside the signature field"
    );

    const privateKey = createPrivateKey(await readFile(keyPath));
    const expected = sign("sha256", signatureMessage(theirs.signedHeaderData, theirs.payload), privateKey);
    assert.deepEqual(expected, theirs.signature, "Signed message layout differs from Chromium's");
    return theirs.payload.length;
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
};

const unpackPayload = async (archive: Buffer, workspace: string): Promise<string> => {
  const unpacked = join(workspace, "unpacked");
  for (const entry of readZipEntries(parseCrx(archive).payload)) {
    if (entry.name.endsWith("/")) {
      continue;
    }
    const path = join(unpacked, entry.name);
    assert.ok(!relative(unpacked, path).startsWith(".."), "Packaged entry escapes the extension root");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, entry.data);
  }
  return unpacked;
};

const cdpEvaluate = (url: string, expression: string, timeout = 20_000): Promise<unknown> =>
  new Promise((settle, fail) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      fail(new Error("Timed out evaluating inside the service worker"));
    }, timeout);
    const finish = (): void => {
      clearTimeout(timer);
      socket.close();
    };
    socket.addEventListener("open", () => {
      // Runtime.enable answers only once the worker's execution context exists,
      // and the extension APIs (chrome.*) are not installed before that. Evaluating
      // on socket open alone races the bindings and can hang on a pending promise.
      socket.send(JSON.stringify({ id: 1, method: "Runtime.enable" }));
    });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id === 1) {
        socket.send(
          JSON.stringify({
            id: 2,
            method: "Runtime.evaluate",
            params: { expression, awaitPromise: true, returnByValue: true },
          })
        );
        return;
      }
      if (message.id !== 2) {
        return;
      }
      if (message.error) {
        finish();
        fail(new Error(`CDP rejected the evaluation: ${message.error.message}`));
        return;
      }
      if (message.result.exceptionDetails) {
        const detail = message.result.exceptionDetails;
        finish();
        fail(new Error(`The extension threw: ${detail.exception?.description ?? detail.text}`));
        return;
      }
      finish();
      settle(message.result.result.value);
    });
    socket.addEventListener("error", () => {
      finish();
      fail(new Error("Cannot reach the browser over CDP"));
    });
  });

export type PipeSender = (method: string, params?: unknown) => Promise<unknown>;

export const createPipeClient = ({
  readable,
  writable,
}: {
  readable: Readable;
  writable: Writable;
}): PipeSender => {
  const pending = new Map<number, { done: (value: unknown) => void; fail: (error: Error) => void }>();
  let buffer = "";
  let nextId = 1;

  readable.setEncoding("utf-8");
  readable.on("data", (chunk: string) => {
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf(PIPE_MESSAGE_TERMINATOR)) >= 0) {
      const text = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!text) {
        continue;
      }
      const message = JSON.parse(text);
      const handler = pending.get(message.id);
      if (!handler) {
        continue;
      }
      pending.delete(message.id);
      if (message.error) {
        handler.fail(new Error(message.error.message));
      } else {
        handler.done(message.result);
      }
    }
  });

  return (method, params = {}) =>
    new Promise((done, fail) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, { done, fail });
      writable.write(JSON.stringify({ id, method, params }) + PIPE_MESSAGE_TERMINATOR);
    });
};

interface ChildProcessWithPipes {
  stdio: [unknown, unknown, unknown, Writable, Readable];
  exitCode: number | null;
}

const loadUnpackedExtension = async (child: ChildProcessWithPipes, unpacked: string): Promise<string> => {
  const send = createPipeClient({
    readable: child.stdio[4],
    writable: child.stdio[3],
  });
  const loaded = (await withDeadline(
    send("Extensions.loadUnpacked", { path: unpacked }),
    20_000,
    "The browser did not answer Extensions.loadUnpacked"
  ).catch((error: Error) => {
    throw new Error(
      `Cannot load the payload over CDP (${
        error.message
      }); loading an unpacked extension this way needs Chrome or Edge 137 or newer`
    );
  })) as { id: string };
  assert.match(loaded.id, /^[a-p]{32}$/u, "The browser reported an unusable extension id");
  return loaded.id;
};

const withDeadline = <T>(work: Promise<T>, milliseconds: number, message: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<T>((settle, fail) => {
    timer = setTimeout(() => fail(new Error(message)), milliseconds);
  });
  return Promise.race([work, expiry]).finally(() => clearTimeout(timer));
};

interface DebugTarget {
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

const waitForWorker = async (
  port: number,
  extensionId: string,
  workerPath: string,
  deadline: number
): Promise<DebugTarget> => {
  while (Date.now() < deadline) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as DebugTarget[];
      const worker = targets.find((target) => {
        if (target.type !== "service_worker" || !target.webSocketDebuggerUrl) {
          return false;
        }
        try {
          const url = new URL(target.url);
          return url.host === extensionId && url.pathname === `/${workerPath}`;
        } catch {
          return false;
        }
      });
      if (worker) {
        return worker;
      }
    } catch {
      // the browser may not be listening on the port yet
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error("The service worker did not start; the packaged extension may not load");
};

const stopBrowser = (pid: number, token: string): void => {
  spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${token}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    ],
    { stdio: "ignore" }
  );
};

interface BrowserProbe {
  name: string;
  version: string;
  manifestVersion: number;
  incognito: string | undefined;
  permissions: string[];
  id: string;
  storageRoundTrip: string;
  tabCount: number;
  listeners: boolean[];
}

const probeBrowser = async (
  browser: string,
  archive: Buffer,
  manifestPath: string
): Promise<BrowserProbe> => {
  const workspace = await mkdtemp(join(tmpdir(), "audion-probe-"));
  const token = `audion-probe-${Date.now()}`;
  const profile = join(workspace, token);
  const port = 9300 + Math.floor(Math.random() * 500);
  const manifest = JSON.parse(await readFile(manifestPath, "utf-8"));
  let child: ReturnType<typeof spawn> | undefined;
  let spawnError: Error | undefined;
  try {
    const unpacked = await unpackPayload(archive, workspace);
    // Chrome 137 dropped --load-extension, so the payload goes in through the CDP Extensions domain
    // instead, which the browser only exposes on the remote debugging pipe (fds 3 and 4).
    child = spawn(
      browser,
      [
        `--user-data-dir=${profile}`,
        "--remote-debugging-pipe",
        `--remote-debugging-port=${port}`,
        "--enable-unsafe-extension-debugging",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
    );
    child.on("error", (error) => {
      spawnError = error;
    });

    const extensionId = await loadUnpackedExtension(child as never, unpacked).catch((error: Error) => {
      if (spawnError) {
        throw spawnError;
      }
      if (child?.exitCode !== null) {
        throw new Error(`The browser exited with code ${child?.exitCode} before the probe finished`);
      }
      throw error;
    });
    const worker = await waitForWorker(
      port,
      extensionId,
      manifest.background.service_worker,
      Date.now() + 40_000
    ).catch((error: Error) => {
      throw spawnError ?? error;
    });
    const probe = (await cdpEvaluate(
      worker.webSocketDebuggerUrl!,
      `(async () => {
        // The worker target can be attached before the extension APIs are
        // installed, so wait for the bindings the probe actually uses.
        const deadline = Date.now() + 10_000;
        while (!(globalThis.chrome?.runtime?.id && chrome.tabs?.onUpdated && chrome.storage?.local)) {
          if (Date.now() > deadline) {
            throw new Error("The extension APIs never became available");
          }
          await new Promise((wait) => setTimeout(wait, 100));
        }
        const manifest = chrome.runtime.getManifest();
        const marker = "__verify-crx-" + Date.now();
        await chrome.storage.local.set({ [marker]: "ok" });
        const stored = await chrome.storage.local.get(marker);
        await chrome.storage.local.remove(marker);
        return {
          name: manifest.name,
          version: manifest.version,
          manifestVersion: manifest.manifest_version,
          incognito: manifest.incognito,
          permissions: manifest.permissions,
          id: chrome.runtime.id,
          storageRoundTrip: stored[marker],
          tabCount: (await chrome.tabs.query({})).length,
          listeners: [
            chrome.tabs.onUpdated.hasListeners(),
            chrome.tabs.onRemoved.hasListeners(),
          ],
        };
      })()`
    )) as BrowserProbe;

    assert.equal(probe.name, manifest.name, "The loaded extension reported a different name");
    assert.equal(probe.version, manifest.version, "The loaded extension reported a different version");
    assert.equal(probe.manifestVersion, 3, "The loaded extension is not Manifest V3");
    assert.equal(probe.incognito, "spanning", "The loaded extension is not spanning incognito");
    assert.deepEqual(
      [...probe.permissions].sort(),
      ["storage", "tabs"],
      "The loaded extension has other permissions"
    );
    assert.match(probe.id, /^[a-p]{32}$/u, "The loaded extension reported an invalid id");
    assert.equal(probe.storageRoundTrip, "ok", "The loaded extension cannot round-trip storage");
    assert.ok(probe.listeners.every(Boolean), "The loaded extension did not register its tab listeners");

    return probe;
  } finally {
    if (child?.pid) {
      stopBrowser(child.pid, token);
    }
    await new Promise((done) => setTimeout(done, 500));
    await rm(workspace, { recursive: true, force: true, maxRetries: 5 }).catch(() => {
      // the workspace may already be gone
    });
  }
};

interface CliOptions {
  crx?: string;
  keyPath?: string;
  browser?: string;
  skipBrowser?: boolean;
  skipChromium?: boolean;
  help?: boolean;
}

const parseArguments = (argv: string[]): CliOptions => {
  const options: CliOptions = {};
  const value = (index: number, flag: string): string => {
    const argument = argv[index];
    if (argument === undefined || argument.startsWith("--")) {
      throw new Error(`${flag} needs a value`);
    }
    return argument;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--crx") {
      options.crx = resolve(value((index += 1), argument));
    } else if (argument === "--key") {
      options.keyPath = resolve(value((index += 1), argument));
    } else if (argument === "--browser") {
      options.browser = value((index += 1), argument);
    } else if (argument === "--skip-browser") {
      options.skipBrowser = true;
    } else if (argument === "--skip-chromium") {
      options.skipChromium = true;
    } else if (argument === "--help" || argument === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument ${argument}`);
    }
  }
  return options;
};

const main = async (): Promise<void> => {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      [
        "Usage: node scripts/verify.ts [--crx <file>] [--key <pem>] [--browser <path>]",
        "                              [--skip-chromium] [--skip-browser]",
        "",
        "Verifies a packaged CRX against extension/ sources, cross-checks the container against a",
        "Chromium browser's own packer, and loads the packaged payload to probe the service worker.",
        "Fails when no Chromium browser is found; --skip-browser accepts the static checks alone.",
        "See docs/adr/0009-package-crx-with-node.md.",
      ].join("\n")
    );
    return;
  }

  const manifest = JSON.parse(await readFile(join(extension, "manifest.json"), "utf-8"));
  const crxPath = options.crx ?? resolve(root, "dist", "packed", `audion-${manifest.version}.crx`);
  const archive = await readFile(crxPath).catch(() => {
    throw new Error(`Cannot read ${crxPath}; run npm run build first`);
  });

  const parsed = parseCrx(archive);
  note("CRX", crxPath);
  note("Extension ID", verifyCrx(archive));
  note("Signature", "valid");

  const packed = readZipEntries(parsed.payload);
  note("Payload", `${packed.length} entries, ${parsed.payload.length} bytes`);

  const sources = await sourceFiles(extension);
  assert.deepEqual(
    packed.map((entry) => entry.name).sort(),
    [...sources.keys()].sort(),
    "The packaged entries do not match the extension sources"
  );
  for (const entry of packed) {
    assert.deepEqual(entry.data, sources.get(entry.name), `Packaged copy of ${entry.name} is stale`);
  }
  note("Contents", `all ${packed.length} entries match ${basename(extension)}/`);

  const browser = resolveBrowser({
    browser: pickBrowser({ explicit: options.browser }),
    skipBrowser: options.skipBrowser,
  });
  if (!browser) {
    note("Chromium cross-check", "skipped, --skip-browser");
    note("Browser probe", "skipped, --skip-browser");
    console.log("\nStatic checks passed. Browser checks did not run.");
    return;
  }

  const label = browserLabel(browser);
  if (options.skipChromium) {
    note("Chromium cross-check", "skipped");
  } else {
    const keyPath = resolveSigningKey({
      explicit: options.keyPath,
      defaultKey: versionedKeyPath(resolve(root, "dist", "packed"), manifest.version),
    });
    const bytes = await crossCheckChromium(browser, archive, keyPath);
    note("Chromium cross-check", `header and signature match ${label} (${bytes} byte payload)`);
  }

  if (options.skipBrowser) {
    note("Browser probe", "skipped");
    console.log("\nAll executed checks passed.");
    return;
  }

  const probe = await probeBrowser(browser, archive, join(extension, "manifest.json"));
  note("Browser probe", `${label} loaded ${probe.name} ${probe.version} (id ${probe.id})`);
  note("Runtime", `MV3, ${probe.incognito}, permissions ${probe.permissions.join(", ")}, storage ok`);
  note("Tabs", `${probe.tabCount} visible, listeners registered`);
  console.log("\nAll executed checks passed.");
};

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    await main();
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
