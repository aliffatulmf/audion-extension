import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const PACKAGE = resolve(import.meta.dirname, "..", "package.json");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readPackageJson = async (): Promise<Record<string, unknown>> => {
  const value: unknown = JSON.parse(await readFile(PACKAGE, "utf-8"));
  if (!isRecord(value)) {
    throw new Error(`package.json must contain a JSON object: ${PACKAGE}`);
  }
  return value;
};

export interface ExtensionManifest {
  manifest_version: number;
  name: string;
  version: string;
  description: string;
  permissions: string[];
  incognito: string;
  background: { service_worker: string; type: string };
  action: { default_title: string; default_popup: string; default_icon: Record<string, string> };
  icons: Record<string, string>;
  [field: string]: unknown;
}

const template = (version: string): ExtensionManifest => ({
  manifest_version: 3,
  name: "Audion",
  version,
  description: "Automatically mute tabs with local domain, URL, and regular expression rules.",
  permissions: ["tabs", "storage"],
  incognito: "spanning",
  background: {
    service_worker: "background/service-worker.ts",
    type: "module",
  },
  action: {
    default_title: "Audion",
    default_popup: "popup/popup.html",
    default_icon: {
      "16": "assets/icons/audio-16.png",
      "24": "assets/icons/audio-24.png",
      "32": "assets/icons/audio-32.png",
    },
  },
  icons: {
    "16": "assets/icons/audio-16.png",
    "24": "assets/icons/audio-24.png",
    "32": "assets/icons/audio-32.png",
    "48": "assets/icons/audio-48.png",
    "128": "assets/icons/audio-128.png",
  },
});

export const generateManifest = async (): Promise<ExtensionManifest> => {
  const { version } = await readPackageJson();
  if (typeof version !== "string") {
    throw new TypeError(`package.json needs a string version: ${PACKAGE}`);
  }
  return template(version);
};
