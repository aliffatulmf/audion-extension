import assert from "node:assert/strict";
import { PassThrough } from "node:stream";

import {
  BROWSER_CANDIDATES,
  browserLabel,
  createPipeClient,
  pickBrowser,
  resolveBrowser,
  resolveSigningKey,
} from "../scripts/verify.ts";

const CHROME_64 = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const CHROME_32 = "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe";
const EDGE_32 = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const EDGE_64 = "C:/Program Files/Microsoft/Edge/Application/msedge.exe";

describe("browser selection", () => {
  it("falls back to Edge without Chrome", () => {
    const browser = pickBrowser({
      exists: (path) => String(path).endsWith("msedge.exe"),
    });
    assert.equal(browser, EDGE_32);
  });

  it("prefers 64-bit Chrome over Edge", () => {
    assert.equal(pickBrowser({ exists: () => true }), CHROME_64);
  });

  it("returns an explicit browser as given", () => {
    assert.equal(
      pickBrowser({ explicit: "C:/custom/chrome.exe", exists: () => true } as never),
      "C:/custom/chrome.exe"
    );
  });

  it("rejects a missing explicit browser", () => {
    const missing = "C:/missing/chrome.exe";
    assert.throws(
      () => pickBrowser({ explicit: missing, exists: (path) => path !== missing } as never),
      /No browser at C:\/missing\/chrome\.exe/u
    );
  });

  it("orders four candidates, Chrome first", () => {
    assert.equal(BROWSER_CANDIDATES.length, 4);
    assert.ok(BROWSER_CANDIDATES.includes(CHROME_64));
    assert.ok(BROWSER_CANDIDATES.includes(CHROME_32));
    assert.ok(BROWSER_CANDIDATES.includes(EDGE_64));
    assert.ok(BROWSER_CANDIDATES.includes(EDGE_32));

    const lastChrome = Math.max(BROWSER_CANDIDATES.indexOf(CHROME_64), BROWSER_CANDIDATES.indexOf(CHROME_32));
    const firstEdge = Math.min(BROWSER_CANDIDATES.indexOf(EDGE_32), BROWSER_CANDIDATES.indexOf(EDGE_64));
    assert.ok(lastChrome < firstEdge);
  });
});

describe("browser label", () => {
  it("names Chrome in both path styles", () => {
    assert.equal(browserLabel("C:/Program Files/Google/Chrome/Application/chrome.exe"), "Chrome");
    assert.equal(browserLabel("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"), "Chrome");
  });

  it("names Edge in both path styles", () => {
    assert.equal(browserLabel("C:/Program Files/Microsoft/Edge/Application/msedge.exe"), "Edge");
    assert.equal(browserLabel("C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"), "Edge");
  });

  it("labels an unknown binary by file name", () => {
    assert.equal(browserLabel("D:/browsers/chromium.exe"), "Chrome");
    assert.equal(browserLabel("D:/browsers/brave.exe"), "brave.exe");
  });
});

describe("browser resolution", () => {
  it("fails closed when no browser was found and no opt-out was given", () => {
    assert.throws(() => resolveBrowser({} as never), /No Chromium browser found/u);
  });

  it("returns undefined only for the explicit opt-out", () => {
    assert.equal(resolveBrowser({ skipBrowser: true }), undefined);
  });

  it("returns a discovered browser unchanged", () => {
    const found = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    assert.equal(resolveBrowser({ browser: found } as never), found);
  });

  it("lets a discovered browser win over the opt-out", () => {
    const found = "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe";
    assert.equal(resolveBrowser({ browser: found, skipBrowser: true } as never), found);
  });

  it("reports the actionable message when called with no arguments", () => {
    assert.throws(() => resolveBrowser(), /No Chromium browser found/u);
  });
});

describe("signing key resolution", () => {
  it("uses the explicit key or the default key when present", () => {
    assert.equal(
      resolveSigningKey({
        explicit: "C:/keys/audion.pem",
        exists: (path) => path === "C:/keys/audion.pem",
      } as never),
      "C:/keys/audion.pem"
    );
    assert.equal(
      resolveSigningKey({
        defaultKey: "C:/dist/packed/audion-0.2.2.pem",
        exists: (path) => path === "C:/dist/packed/audion-0.2.2.pem",
      } as never),
      "C:/dist/packed/audion-0.2.2.pem"
    );
  });

  it("fails closed when the explicit key is missing", () => {
    assert.throws(
      () =>
        resolveSigningKey({
          explicit: "C:/missing/key.pem",
          exists: () => false,
        } as never),
      /No signing key at C:\/missing\/key\.pem; check --key/u
    );
  });

  it("fails closed when the default key is missing", () => {
    assert.throws(
      () =>
        resolveSigningKey({
          defaultKey: "C:/missing/audion.pem",
          exists: () => false,
        } as never),
      /No signing key at C:\/missing\/audion\.pem; run npm run build first or pass --skip-chromium/u
    );
  });
});

describe("debugging pipe", () => {
  const connect = () => {
    const fromBrowser = new PassThrough();
    const toBrowser = new PassThrough();
    const requests: { id: number; method: string; params?: unknown }[] = [];
    toBrowser.setEncoding("utf-8");
    toBrowser.on("data", (chunk: string) => {
      for (const frame of chunk.split("\0")) {
        if (frame) {
          requests.push(JSON.parse(frame));
        }
      }
    });
    return {
      fromBrowser,
      requests,
      send: createPipeClient({ readable: fromBrowser, writable: toBrowser }) as (
        method: string,
        params?: unknown
      ) => Promise<unknown>,
    };
  };

  it("numbers requests and answers them by id, across split chunks", async () => {
    const { fromBrowser, requests, send } = connect();
    const load = send("Extensions.loadUnpacked", { path: "C:/unpacked" });
    const targets = send("Target.getTargets");

    assert.deepEqual(
      requests.map((request) => [request.id, request.method]),
      [
        [1, "Extensions.loadUnpacked"],
        [2, "Target.getTargets"],
      ]
    );
    assert.deepEqual(requests[0].params, { path: "C:/unpacked" });

    fromBrowser.write('{"id":2,"result":{"targetInfos":[]}}\0{"id":1,');
    fromBrowser.write('"result":{"id":"abcdefghijklmnopabcdefghijklmnop"}}\0');

    assert.deepEqual(await targets, { targetInfos: [] });
    assert.deepEqual(await load, { id: "abcdefghijklmnopabcdefghijklmnop" });
  });

  it("rejects with the browser's own error", async () => {
    const { fromBrowser, send } = connect();
    const failed = send("Extensions.loadUnpacked", { path: "C:/missing" });
    fromBrowser.write('{"id":1,"error":{"code":-32601,"message":"method not found"}}\0');
    await assert.rejects(failed, /method not found/u);
  });

  it("ignores a reply it never asked for", async () => {
    const { fromBrowser, send } = connect();
    const targets = send("Target.getTargets");
    fromBrowser.write('{"id":9,"result":{"targetInfos":["stray"]}}\0{"id":1,"result":{"targetInfos":[]}}\0');
    assert.deepEqual(await targets, { targetInfos: [] });
  });
});
