import assert from "node:assert/strict";
import { BROWSER_CANDIDATES, browserLabel, pickBrowser } from "../scripts/verify-crx.js";

const CHROME_64 = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const CHROME_32 = "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe";
const EDGE_32 = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const EDGE_64 = "C:/Program Files/Microsoft/Edge/Application/msedge.exe";

describe("browser selection", () => {
  it("falls back to Edge without Chrome", () => {
    const browser = pickBrowser({ exists: (path) => path.endsWith("msedge.exe") });
    assert.equal(browser, EDGE_32);
  });

  it("prefers 64-bit Chrome over Edge", () => {
    assert.equal(pickBrowser({ exists: () => true }), CHROME_64);
  });

  it("returns an explicit browser as given", () => {
    assert.equal(
      pickBrowser({ explicit: "C:/custom/chrome.exe", exists: () => true }),
      "C:/custom/chrome.exe"
    );
  });

  it("rejects a missing explicit browser", () => {
    const missing = "C:/missing/chrome.exe";
    assert.throws(
      () => pickBrowser({ explicit: missing, exists: (path) => path !== missing }),
      /No browser at C:\/missing\/chrome\.exe/u
    );
  });

  it("orders four candidates, Chrome first", () => {
    assert.equal(BROWSER_CANDIDATES.length, 4);
    assert(BROWSER_CANDIDATES.includes(CHROME_64));
    assert(BROWSER_CANDIDATES.includes(CHROME_32));
    assert(BROWSER_CANDIDATES.includes(EDGE_64));
    assert(BROWSER_CANDIDATES.includes(EDGE_32));

    const lastChrome = Math.max(BROWSER_CANDIDATES.indexOf(CHROME_64), BROWSER_CANDIDATES.indexOf(CHROME_32));
    const firstEdge = Math.min(BROWSER_CANDIDATES.indexOf(EDGE_32), BROWSER_CANDIDATES.indexOf(EDGE_64));
    assert(lastChrome < firstEdge);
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
