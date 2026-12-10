import { readFile } from "node:fs/promises";
import process from "node:process";

const maxSubjectLength = 72;
const allowedPrefixes = ["Merge ", "Revert ", "fixup! ", "squash! "];

function fail(reason) {
  console.error("Commit message rejected: " + reason);
  process.exit(1);
}

const [path] = process.argv.slice(2);
if (!path) fail("no commit message file was provided.");

const content = await readFile(path, "utf8");
const subject =
  content
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#")) ?? "";

if (!subject) fail("the subject line is empty.");
if (allowedPrefixes.some((prefix) => subject.startsWith(prefix)))
  process.exit(0);
if (subject.length > maxSubjectLength)
  fail(
    "the subject is " +
      subject.length +
      " characters; keep it within " +
      maxSubjectLength +
      "."
  );
if (/\.$/u.test(subject)) fail("the subject must not end with a period.");
